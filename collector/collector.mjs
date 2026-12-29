/** Durable, two-source, read-only collector candidate. No public publication. */
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {assert,isInt,isHash,digest,hostname,pinsFor} from './source.mjs';
const DAY=86400000;
function config(c){
 assert(c&&['testnet2','mainnet'].includes(c.network)&&isInt(c.anchorHeight,1)&&isHash(c.anchorParentHash),'Explicit network and trusted anchor required');
 assert(isInt(c.confirmations,2,64)&&isInt(c.maxBlocks,1,500)&&isInt(c.maxRollback,1,10000)&&isInt(c.maxTipAgeMs,1,600000)&&isInt(c.maxTipLag,0,16),'Explicit bounded collector parameters required');
 return {network:c.network,anchorHeight:c.anchorHeight,anchorParentHash:c.anchorParentHash.toUpperCase(),confirmations:c.confirmations,maxBlocks:c.maxBlocks,maxRollback:c.maxRollback,maxTipAgeMs:c.maxTipAgeMs,maxTipLag:c.maxTipLag};
}
function open(dir){
 mkdirSync(dir,{recursive:true,mode:0o700});
 const db=new DatabaseSync(join(dir,'collector.sqlite'));
 try{db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1000;
 CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS blocks(height INTEGER PRIMARY KEY,hash TEXT NOT NULL UNIQUE,parent TEXT NOT NULL,time_ms INTEGER NOT NULL,digest TEXT NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS roots(hash TEXT PRIMARY KEY,height INTEGER NOT NULL REFERENCES blocks(height) ON DELETE CASCADE) STRICT;
 CREATE TABLE IF NOT EXISTS fills(id TEXT PRIMARY KEY,height INTEGER NOT NULL REFERENCES blocks(height) ON DELETE CASCADE,pair TEXT NOT NULL,tx_index INTEGER NOT NULL,inner_index INTEGER NOT NULL,offer_index INTEGER NOT NULL,time_ms INTEGER NOT NULL,base TEXT NOT NULL,quote TEXT NOT NULL,side TEXT NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS routes(id TEXT PRIMARY KEY,height INTEGER NOT NULL REFERENCES blocks(height) ON DELETE CASCADE,payload TEXT NOT NULL) STRICT;
 CREATE INDEX IF NOT EXISTS fill_time ON fills(time_ms);
 CREATE INDEX IF NOT EXISTS fill_pair ON fills(pair,height DESC,tx_index DESC,inner_index DESC,offer_index DESC);`);return db}catch(e){db.close();throw e}
}
const get=(db,k)=>db.prepare('SELECT value FROM meta WHERE key=?').get(k)?.value;
const set=(db,k,v)=>db.prepare('INSERT INTO meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k,String(v));
const head=db=>db.prepare('SELECT * FROM blocks ORDER BY height DESC LIMIT 1').get();
const first=db=>db.prepare('SELECT * FROM blocks ORDER BY height ASC LIMIT 1').get();
const count=(db,t)=>db.prepare('SELECT COUNT(*) AS n FROM '+t).get().n;
function agreedBlock(b,h){
 assert(b?.height===h&&isHash(b.hash)&&isHash(b.parentHash)&&isInt(b.timestampMs)&&isHash(b.contentHash)&&Array.isArray(b.rootHashes)&&Array.isArray(b.decoded)&&b.rootHashes.length===b.rootCount&&b.decoded.length===b.rootCount,'Invalid normalized block');
 assert(new Set(b.rootHashes).size===b.rootHashes.length,'Duplicate roots');
 for(let i=0;i<b.decoded.length;i++)assert(b.decoded[i].rootHash===b.rootHashes[i]&&b.decoded[i].height===h&&b.decoded[i].rootIndex===i,'Noncanonical root ordering');
 return b;
}
async function agreed(s,h){
 const result=await Promise.all(s.map(x=>x.block(h)));result.forEach(b=>agreedBlock(b,h));assert(digest(result[0])===digest(result[1]),'Independent block disagreement');return result[0];
}
function insert(db,b){
 db.prepare('INSERT INTO blocks VALUES(?,?,?,?,?)').run(b.height,b.hash,b.parentHash,b.timestampMs,digest(b));
 for(const r of b.rootHashes)db.prepare('INSERT INTO roots VALUES(?,?)').run(r,b.height);
 const write=db.prepare('INSERT INTO fills VALUES(?,?,?,?,?,?,?,?,?,?)');
 for(const d of b.decoded){
  for(const l of d.legs){
   // Track direct native-market legs. BNB/USDT candidates are stored separately and never added to volume.
   if(!l.pair)continue;
   assert(l.rootHash===d.rootHash&&l.height===b.height&&l.transactionIndex===d.rootIndex&&['XPX_USDT','XPX_BNB'].includes(l.pair)&&/^[1-9][0-9]{0,19}$/.test(l.baseAtomic)&&/^[1-9][0-9]{0,19}$/.test(l.quoteAtomic)&&['BUY','SELL'].includes(l.side),'Invalid normalized fill');
   write.run(l.id,b.height,l.pair,l.transactionIndex,l.innerIndex,l.offerIndex,b.timestampMs,l.baseAtomic,l.quoteAtomic,l.side);
  }
  if(d.route)db.prepare('INSERT INTO routes VALUES(?,?,?)').run(d.route.id,b.height,JSON.stringify(d.route));
 }
}
const format=(n,d=6)=>{const s=10n**BigInt(d),f=(n%s).toString().padStart(d,'0').replace(/0+$/,'');return (n/s).toString()+(f?'.'+f:'')};
const ratio=(q,b)=>format(q*10n**24n/b,24);
function stats(db,h){
 const out={};
 for(const pair of ['XPX_USDT','XPX_BNB']){
  let b=0n,q=0n,n=0;const rows=db.prepare('SELECT base,quote FROM fills WHERE pair=? AND time_ms>? AND time_ms<=?').iterate(pair,h.time_ms-DAY,h.time_ms);
  for(const r of rows){assert(n<1000000,'Diagnostic window exceeds fill budget');b+=BigInt(r.base);q+=BigInt(r.quote);n++}
  const last=db.prepare('SELECT base,quote,time_ms FROM fills WHERE pair=? ORDER BY height DESC,tx_index DESC,inner_index DESC,offer_index DESC LIMIT 1').get(pair);
  out[pair]={baseVolume:format(b),quoteVolume:format(q),tradeCount:n,lastPrice:last?ratio(BigInt(last.quote),BigInt(last.base)):null,lastTradeTimestampMs:last?.time_ms??null};
 }
 return out;
}
/** Any failure rolls back the cycle, persists degraded state, withholds stats.
 * The write transaction also serializes concurrent writers across processes.
 */
export async function collectCycle({dir,config:raw,sources,now=Date.now()}){
 const c=config(raw);assert(isInt(now,1)&&Array.isArray(sources)&&sources.length===2&&hostname(sources[0].url)!==hostname(sources[1].url),'Two distinct source hostnames required');
 const pins=pinsFor(c.network);for(const s of sources)assert(s.pins?.genesis===pins.genesis&&s.pins.network===pins.network,'Source network mismatch');
 const experimental=sources.map(s=>s.experimentalEmptyHeaderOnly===true);
 assert(experimental[0]===experimental[1],'Source empty-block policies differ');
 const identity=digest({...(experimental[0]?{experimentalEmptyHeaderOnly:true}:{}),network:c.network,anchorHeight:c.anchorHeight,anchorParentHash:c.anchorParentHash,confirmations:c.confirmations,sourceHosts:sources.map(s=>hostname(s.url)).sort()});
 const db=open(dir);let tx=false,locked=false,initialized=false,rolledBack=0,added=0;
 try{
  db.exec('BEGIN IMMEDIATE');locked=true;tx=true;
  const old=get(db,'identity');assert(old===undefined?!head(db):old===identity,'Database identity mismatch');initialized=true;
  if(old===undefined)set(db,'identity',identity);
  set(db,'status','COLLECTING');
  const tips=await Promise.all(sources.map(s=>s.tip()));
  for(const t of tips)assert(isInt(t.height,1)&&isHash(t.hash)&&isHash(t.nodeKey)&&isInt(t.timestampMs,1)&&t.timestampMs<=now&&now-t.timestampMs<=c.maxTipAgeMs,'Stale or future tip');
  assert(tips[0].nodeKey!==tips[1].nodeKey,'Same node identity');
  const high=Math.max(...tips.map(t=>t.height)),low=Math.min(...tips.map(t=>t.height));
  assert(high-low<=c.maxTipLag,'Tip lag disagreement');
  const previousHigh=Number(get(db,'high_water')??'0');assert(isInt(previousHigh)&&low>=previousHigh-c.maxTipLag,'Below durable high-water');
  const target=low-c.confirmations+1;assert(target>=c.anchorHeight,'Not enough confirmations');
  await Promise.all(sources.map(s=>s.validateAssets()));
  const common=await Promise.all(sources.map(s=>s.header(target)));
  assert(digest(common[0])===digest(common[1])&&common[0].height===target&&common[0].timestampMs<=now,'Common checkpoint disagreement');
  // Prove the observed depth has a contiguous header path, not merely two heights.
  const paths=await Promise.all(sources.map(async(s,i)=>{
   let prev=common[i];const path=[];
   for(let height=target+1;height<=tips[i].height;height++){
    const b=await s.header(height);
    assert(b.height===height&&b.parentHash===prev.hash&&b.timestampMs>=prev.timestampMs&&b.timestampMs<=now,'Confirmation header discontinuity');
    path.push(b);prev=b;
   }
   assert(prev.hash===tips[i].hash&&prev.timestampMs===tips[i].timestampMs,'Tip changed during confirmation proof');return path;
  }));
  for(let i=0;i<Math.min(paths[0].length,paths[1].length);i++)assert(digest(paths[0][i])===digest(paths[1][i]),'Confirmation header disagreement');
  let h=head(db);assert(!h||h.height<=target,'Checkpoint ahead of target');
  while(h){
   const b=await agreed(sources,h.height);
   if(digest(b)===h.digest)break;
   assert(rolledBack<c.maxRollback,'Reorg exceeds rollback bound');
   db.prepare('DELETE FROM blocks WHERE height=?').run(h.height);rolledBack++;h=head(db);
  }
  while(added<c.maxBlocks&&(h?h.height+1:c.anchorHeight)<=target){
   const b=await agreed(sources,h?h.height+1:c.anchorHeight);
   assert(b.parentHash===(h?h.hash:c.anchorParentHash)&&b.timestampMs<=now&&(!h||b.timestampMs>=h.time_ms),'Parent or timestamp discontinuity');
   if(b.height===target)assert(b.hash===common[0].hash&&b.timestampMs===common[0].timestampMs,'Target changed during scan');
   insert(db,b);added++;h=head(db);
  }
  // Recheck target on each source after scan, including when catching up.
  const tail=await Promise.all(sources.map(s=>s.header(target)));
  assert(tail.every(t=>digest(t)===digest(common[0])),'Common checkpoint changed during scan');
  set(db,'high_water',Math.max(high,previousHigh));
  let status='CATCHING_UP',metrics=null;
  if(h?.height===target){
   if(h.hash!==common[0].hash)throw Error('Stored checkpoint mismatch');
   if(now-h.time_ms>c.maxTipAgeMs)status='FINALIZED_CHECKPOINT_STALE';
   else if(first(db).time_ms>h.time_ms-DAY)status='INSUFFICIENT_24H_HISTORY';
   else {status='DIAGNOSTIC_WINDOW_READY';metrics=stats(db,h)}
  }
  set(db,'status',status);set(db,'last_cycle_ms',now);db.exec('COMMIT');tx=false;
  return {status,network:c.network,target,verifiedHeight:h?.height??null,verifiedBlockHash:h?.hash??null,verifiedTimeMs:h?.time_ms??null,coverageStartMs:first(db)?.time_ms??null,observedAtMs:now,added,rolledBack,metrics,routePolicy:'DIRECT_NATIVE_LEGS_ONLY; ROUTE_CANDIDATES_NOT_PUBLISHED',publicationAllowed:false,confirmationModel:'TWO_SOURCE_CONFIRMED_DEPTH_NOT_CRYPTOGRAPHIC_FINALITY'};
 }catch(e){
  if(tx){db.exec('ROLLBACK');tx=false}
  // A metadata/config mismatch must not modify a database belonging to another collector.
  if(locked&&initialized){db.exec('BEGIN IMMEDIATE');try{const old=get(db,'identity');if(old===identity){set(db,'status','DEGRADED');set(db,'last_cycle_ms',now)}db.exec('COMMIT')}catch{db.exec('ROLLBACK')}}
  return {status:'DEGRADED',reason:String(e.message||e),verifiedHeight:head(db)?.height??null,metrics:null,publicationAllowed:false};
 }finally{db.close()}
}
export function inspectCollector(dir){
 const db=new DatabaseSync(join(dir,'collector.sqlite'),{readOnly:true});
 try{return {status:get(db,'status')??'EMPTY',height:head(db)?.height??null,blocks:count(db,'blocks'),roots:count(db,'roots'),fills:count(db,'fills'),routeCandidates:count(db,'routes'),highWater:get(db,'high_water')??null,integrity:db.prepare('PRAGMA quick_check').get().quick_check,publicationAllowed:false}}finally{db.close()}
}
