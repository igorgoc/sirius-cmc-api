/** Offline-only incremental SQLite indexer. Requires Node >=22.13.
 * Separate from the audited DEX. No fetch, private keys or deployment.
 * Keeps full block history on disk; only current windows are loaded for snapshots.
 */
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {closeSync,mkdirSync,openSync,unlinkSync,writeFileSync,fsyncSync} from 'node:fs';
import {join} from 'node:path';
import {validateConfig,normalizeBlock,extractFills} from './indexer.mjs';
import {buildSnapshot} from './market-data.mjs';
import {validateFixtureSnapshot} from './snapshot-envelope.mjs';
const DAY=86400000;
const check=(v,m)=>{if(!v)throw new Error(m)};
const int=(v,min=0)=>Number.isSafeInteger(v)&&v>=min;
const hash=v=>{check(typeof v==='string'&&/^[0-9a-f]{64}$/i.test(v),'Invalid hash');return v.toUpperCase()};
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function host(s){const u=new URL(s.url);check(u.protocol==='https:'&&!u.username&&!u.password,'Invalid source identity');return u.hostname.toLowerCase().replace(/\.$/,'')}
function dbOpen(dir){
 const db=new DatabaseSync(join(dir,'market.sqlite'));try{
 db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1000;
 CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS blocks (height INTEGER PRIMARY KEY, hash TEXT NOT NULL UNIQUE, parent_hash TEXT NOT NULL, timestamp_ms INTEGER NOT NULL, digest TEXT NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS roots (hash TEXT PRIMARY KEY,height INTEGER NOT NULL REFERENCES blocks(height) ON DELETE CASCADE) STRICT;
 CREATE TABLE IF NOT EXISTS fills (id TEXT PRIMARY KEY,height INTEGER NOT NULL REFERENCES blocks(height) ON DELETE CASCADE, pair TEXT NOT NULL, timestamp_ms INTEGER NOT NULL, tx_index INTEGER NOT NULL, fill_index INTEGER NOT NULL, payload TEXT NOT NULL) STRICT;
 CREATE INDEX IF NOT EXISTS fills_window ON fills(timestamp_ms);
 CREATE INDEX IF NOT EXISTS fills_pair_recent ON fills(pair,height DESC,tx_index DESC,fill_index DESC);
 CREATE INDEX IF NOT EXISTS roots_block ON roots(height);
 CREATE INDEX IF NOT EXISTS fills_block ON fills(height);
 CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL, checksum TEXT NOT NULL) STRICT;`);
 return db;}catch(e){db.close();throw e;}
}
function last(db){return db.prepare('SELECT * FROM blocks ORDER BY height DESC LIMIT 1').get()}
function first(db){return db.prepare('SELECT * FROM blocks ORDER BY height LIMIT 1').get()}
function putMeta(db,key,value){db.prepare('INSERT INTO metadata VALUES (?,?)').run(key,value)}
function getMeta(db,key){return db.prepare('SELECT value FROM metadata WHERE key=?').get(key)?.value}
async function agreed(sources,height,c){const bs=(await Promise.all(sources.map(s=>s.block(height)))).map(b=>normalizeBlock(b,c));check(bs.every(b=>b.height===height),'Wrong requested block height');check(digest(bs[0])===digest(bs[1]),'Independent block disagreement');return bs[0]}
function insertBlock(db,b,c){
 db.prepare('INSERT INTO blocks VALUES (?,?,?,?,?)').run(b.height,b.hash,b.parentHash,b.timestampMs,digest(b));
 const rootInsert=db.prepare('INSERT INTO roots VALUES (?,?)');for(const root of new Set(b.transactions.map(t=>t.rootHash)))rootInsert.run(root,b.height);
 const ins=db.prepare('INSERT INTO fills VALUES (?,?,?,?,?,?,?)');for(const f of extractFills(b,c))ins.run(f.executionId,b.height,f.pair,f.timestampMs,f.transactionIndex,f.fillIndex,JSON.stringify(f));
}
function snapshotFills(db,t){
 // Query the exact half-open rolling window. Reject rather than truncate volume.
 const rows=db.prepare('SELECT payload FROM fills WHERE timestamp_ms>? AND timestamp_ms<=? LIMIT 100001').all(t-DAY,t);
 check(rows.length<=99600,'Prototype rolling trade bound exceeded');
 // Include up to 200 most recent fills per pair even outside the window, so
 // last price and trade history remain available for quiet markets.
 const recent=db.prepare('SELECT payload FROM fills WHERE pair=? ORDER BY height DESC,tx_index DESC,fill_index DESC LIMIT 200');
 const map=new Map();for(const row of [...rows,...recent.all('XPX_USDT'),...recent.all('XPX_BNB')]){const f=JSON.parse(row.payload);map.set(f.executionId,f)}return [...map.values()];
}
function verifyHeader(c,db){
 const saved=getMeta(db,'config_digest');
 if(saved===undefined){check(!first(db),'Missing database identity');putMeta(db,'config_digest',digest(c));putMeta(db,'schema','offline-v1');}
 else check(saved===digest(c)&&getMeta(db,'schema')==='offline-v1','Database config/schema mismatch');
 const f=first(db);if(f)check(f.height===c.anchorHeight&&f.parent_hash===c.anchorParentHash,'Invalid stored anchor');
}
export async function runSqliteCycle({dir,config,sources,now=Date.now()}){
 const c=validateConfig(config);check(int(now)&&Array.isArray(sources)&&sources.length===2&&host(sources[0])!==host(sources[1]),'Two distinct source hostnames required');
 mkdirSync(dir,{recursive:true,mode:0o700});
 const lock=join(dir,'sqlite-writer.lock');const fd=openSync(lock,'wx',0o600);let db,tx=false;
 try{
  writeFileSync(fd,String(process.pid));fsyncSync(fd);db=dbOpen(dir);
  // Invalidate prior publication in its own committed write. If the cycle
  // fails, durable verified blocks remain but no fresh snapshot is exposed.
  db.exec('DELETE FROM snapshot');
  db.exec('BEGIN IMMEDIATE');tx=true;verifyHeader(c,db);
  const tips=await Promise.all(sources.map(s=>s.tip()));
  for(const t of tips){check(t.networkType===c.networkType&&hash(t.generationHash)===c.generationHash,'Wrong chain identity');check(int(t.height,1)&&int(t.timestampMs)&&t.timestampMs<=now&&now-t.timestampMs<=c.maxTipAgeMs,'Stale or future chain tip')}
  check(Math.abs(tips[0].height-tips[1].height)<=c.maxTipDivergence,'Tip disagreement');
  const target=Math.min(...tips.map(t=>t.height))-c.minConfirmations+1;check(target>=c.anchorHeight,'Not enough confirmations');
  let rolledBack=0,progressed=0,head=last(db);
  while(head){check(head.height<=target,'Verified checkpoint ahead of finalized target');const b=await agreed(sources,head.height,c);if(digest(b)===head.digest&&b.hash===head.hash&&b.parentHash===head.parent_hash&&b.timestampMs===head.timestamp_ms)break;check(rolledBack<c.maxReorgDepth,'Reorg exceeds rollback bound');db.prepare('DELETE FROM blocks WHERE height=?').run(head.height);head=last(db);rolledBack++;}
  while(progressed<c.maxBlocksPerCycle){const height=head?head.height+1:c.anchorHeight;if(height>target)break;const b=await agreed(sources,height,c);check(b.parentHash===(head?head.hash:c.anchorParentHash),'Parent discontinuity');check(b.timestampMs<=now&&(!head||b.timestampMs>=head.timestamp_ms),'Invalid chain timestamp order');insertBlock(db,b,c);head=last(db);progressed++}
  const result={target,verifiedHeight:head?.height??c.anchorHeight-1,progressed,rolledBack,status:'CATCHING_UP',snapshot:null};
  if(head?.height===target){
   if(now-head.timestamp_ms>c.maxTipAgeMs||now-head.timestamp_ms>=c.maxSnapshotAgeMs)result.status='FINALIZED_TIP_STALE';
   else if(first(db).timestamp_ms>head.timestamp_ms-DAY)result.status='INSUFFICIENT_HISTORY';
   else{
    const books=await Promise.all(sources.map(s=>s.orderbooks(target)));
    check(books.every(b=>b&&b.height===target&&hash(b.blockHash)===head.hash&&b.confirmedOnly===true),'Book not pinned to finalized checkpoint');
    check(digest(books[0].pairs)===digest(books[1].pairs),'Independent book disagreement');
    result.snapshot=buildSnapshot({schemaVersion:1,network:'testnet2',fixture:true,asOfMs:head.timestamp_ms,coverageStartMs:first(db).timestamp_ms,coverageEndMs:head.timestamp_ms,complete:true,trades:snapshotFills(db,head.timestamp_ms),books:books[0].pairs},{now,maxAgeMs:c.maxSnapshotAgeMs,allowFixture:true});
    result.snapshot.indexer={verifiedHeight:target,blockHash:head.hash,sourceCount:2,routePolicy:'direct-executed-legs-only; routed BNB_USDT not published'};
    db.prepare('INSERT INTO snapshot VALUES (1,?,?)').run(JSON.stringify(result.snapshot),digest(result.snapshot));result.status='READY_FIXTURE';
   }
  }
  db.exec('COMMIT');tx=false;return result;
 }catch(e){if(tx)db.exec('ROLLBACK');throw e}
 finally{if(db)db.close();closeSync(fd);unlinkSync(lock)}
}
export function readSqliteSnapshot(dir,now=Date.now()){
 let db;try{db=new DatabaseSync(join(dir,'market.sqlite'),{readOnly:true});const row=db.prepare('SELECT * FROM snapshot WHERE id=1').get();if(!row)return null;const p=JSON.parse(row.payload);check(digest(p)===row.checksum,'Snapshot checksum mismatch');return validateFixtureSnapshot(p,now)?p:null}catch{return null}finally{db?.close()}
}
export function inspectSqlite(dir){const db=new DatabaseSync(join(dir,'market.sqlite'),{readOnly:true});try{return {blocks:db.prepare('SELECT COUNT(*) AS n FROM blocks').get().n,fills:db.prepare('SELECT COUNT(*) AS n FROM fills').get().n,roots:db.prepare('SELECT COUNT(*) AS n FROM roots').get().n,height:last(db)?.height??null,integrity:db.prepare('PRAGMA quick_check').get().quick_check}}finally{db.close()}}
