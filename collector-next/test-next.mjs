import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {SiriusCollectorSource} from '../collector/source.mjs';
import {collectCycle} from '../collector/collector.mjs';
import {TESTNET2} from '../collector/decoder.mjs';
import {readWindow} from './window.mjs';
import {planBudget} from './budget.mjs';
import {buildSnapshot} from '../market-data.mjs';
import {fixture} from '../market-fixture.mjs';
import worker,{encodePublicKey,makeStageEnvelope,stageCommit,stageRead} from './staging.mjs';
const read=p=>JSON.parse(readFileSync(new URL('../docs/testnet2-reference/testnet2-fixtures/'+p,import.meta.url),'utf8'));
const empty=read('blocks/block_9730367_empty.json'),height=9730367;
const H=n=>n.toString(16).toUpperCase().padStart(64,'0');
function source(flag,alter=()=>{},pages={data:[],pagination:{pageNumber:1,pageSize:100,totalEntries:0,totalPages:0}}){
 let requests=0;const trace=[];
 const s=new SiriusCollectorSource({url:'https://test.invalid',network:'testnet2',experimentalEmptyHeaderOnly:flag,fetchFn:async(url,opt)=>{
  assert.equal(opt.method,'GET');const p=new URL(url).pathname;trace.push(p);requests++;
  const v=structuredClone(p==='/block/'+height?empty:pages);alter(v,p,requests);return new Response(JSON.stringify(v));
 }});
 return {s,trace};
}
test('empty optimization is opt-in and exact result agrees with full scan',async()=>{
 const a=source(false),b=source(true);assert.deepEqual(await a.s.block(height),await b.s.block(height));
 assert.equal(a.trace.length,3);assert.equal(b.trace.length,2);
});
test('ambiguous empty header never skips confirmed search',async()=>{
 for(const key of ['blockTransactionsHash','transactionPayloadSize']){
  const a=source(true,(v,p)=>{if(p.startsWith('/block/'))delete v.block[key]});await a.s.block(height);assert.equal(a.trace.length,3);
 }
});
test('changed empty header proof refuses',async()=>{
 const a=source(true,(v,p,n)=>{if(n===2)v.block.blockTransactionsHash=H(1)});await assert.rejects(a.s.block(height),/Empty header changed/);
});
test('empty optimization refuses nonliteral boolean',()=>assert.throws(()=>source('false'),/boolean/));
test('resource estimates include both sources and fixed proof overhead',()=>{
 const opts={quotaPerDay:30000,emptyBasisPoints:7500};const a=planBudget(opts),b=planBudget({...opts,experimentalEmptyHeaderOnly:true});
 assert.equal(a.blocks,5760);assert.equal(a.emptyHeaderSavingsPerProvider,0);assert.equal(a.estimatedRequestsPerProvider-b.estimatedRequestsPerProvider,4320);
 assert.equal(b.estimatedCombinedRequests,2*b.estimatedRequestsPerProvider);assert.throws(()=>planBudget({...opts,cycleSeconds:0}));assert.throws(()=>planBudget({...opts,experimentalEmptyHeaderOnly:'true'}));
});
const T=1800000000000;
const config={network:'testnet2',anchorHeight:100,anchorParentHash:H(99),confirmations:2,maxBlocks:10,maxRollback:5,maxTipAgeMs:120000,maxTipLag:0};
const origins=['https://a.invalid','https://b.invalid'];
const mk=(h,fork=false)=>{
 const timestampMs=h===100?T-86410000:h===101?T-86400000:T-(104-h)*1000;
 const root=H(h+1000+(fork&&h>=102?10000:0)),b={height:h,hash:H(h+(fork&&h>=102?10000:0)),parentHash:H(h-1+(fork&&h>=103?10000:0)),timestampMs,rootCount:1};
 let leg=h===100?[]:[{id:root+':-1:0',rootHash:root,height:h,transactionIndex:0,innerIndex:-1,offerIndex:0,pair:'XPX_USDT',baseAtomic:'1000000',quoteAtomic:h===103?(fork?'5000000':'3000000'):'2000000',side:'BUY'}];
 let route=null;
 if(h===103){leg[0].id=root+':0:0';leg[0].innerIndex=0;
  leg.push({id:root+':1:0',rootHash:root,height:h,transactionIndex:0,innerIndex:1,offerIndex:0,pair:'XPX_BNB',baseAtomic:'900000',quoteAtomic:'10000',side:'SELL'});
  route={id:root+':route',height:h,pair:'BNB_USDT',side:'BUY',baseAtomic:'10000',quoteAtomic:leg[0].quoteAtomic,hop1XpxAtomic:'1000000',hop2XpxAtomic:'900000',dustXpxAtomic:'100000'};
 }
 return {...b,rootHashes:[root],contentHash:H(h+2000+(fork&&h>=102?10000:0)),decoded:[{rootHash:root,height:h,rootIndex:0,legs:leg,route}]};
};
const sources=(fork=false)=>origins.map((url,i)=>({url,pins:TESTNET2,async tip(){return {...await this.header(105),nodeKey:H(i+1)}},async header(h){const {height,hash,parentHash,timestampMs,rootCount}=mk(h,fork);return {height,hash,parentHash,timestampMs,rootCount}},async block(h){return mk(h,fork)},async validateAssets(){}}));
// Override observed now beyond tip timestamp; full rolling window ends at block 104.
const now=T+2000, readConfig={config,sourceOrigins:origins,now};
async function using(fn){const dir=mkdtempSync(join(tmpdir(),'cmc082-'));try{await fn(dir)}finally{rmSync(dir,{recursive:true,force:true})}}
test('persisted exact rolling window, excludes boundary and withholds routed volume',()=>using(async dir=>{
 const r=await collectCycle({dir,config,sources:sources(),now});assert.equal(r.status,'DIAGNOSTIC_WINDOW_READY',JSON.stringify(r));
 const w=readWindow({dir,...readConfig});assert.equal(w.status,'LOCAL_WINDOW_READY',JSON.stringify(w));
 assert.deepEqual([w.markets.XPX_USDT.base_volume,w.markets.XPX_USDT.quote_volume,w.markets.XPX_USDT.high,w.markets.XPX_USDT.low,w.markets.XPX_USDT.trade_count],['3','7','3','2',3]);
 assert.equal(w.markets.XPX_BNB.trade_count,1);assert.equal(w.markets.XPX_BNB.base_volume,'0.9');
 assert.equal(w.routeDiagnostics.candidateCount,1);assert.equal(w.routeDiagnostics.candidateBaseVolume,'0.01');assert.equal(w.routeDiagnostics.candidateQuoteVolume,'3');assert.equal(w.routeDiagnostics.candidateXpxDust,'0.1');assert.equal(w.markets.BNB_USDT,undefined);assert.equal(w.publicationAllowed,false);
}));
test('rollback recomputes volume without duplicates; read-only reopening sees new durable state',()=>using(async dir=>{
 await collectCycle({dir,config,sources:sources(),now});const r=await collectCycle({dir,config,sources:sources(true),now});
 assert.equal(r.status,'DIAGNOSTIC_WINDOW_READY',JSON.stringify(r));assert.equal(r.rolledBack,3);
 const w=readWindow({dir,...readConfig});assert.equal(w.markets.XPX_USDT.quote_volume,'9');
}));
test('dashboard read refuses stale, wrong identity, budget, degraded or gaps',()=>using(async dir=>{
 await collectCycle({dir,config,sources:sources(),now});
 for(const change of [{now:now+120000},{sourceOrigins:['https://c.invalid','https://d.invalid']},{maxRows:1}])assert.equal(readWindow({dir,...readConfig,...change}).status,'WINDOW_UNAVAILABLE');
 const db=new DatabaseSync(join(dir,'collector.sqlite'));db.exec("UPDATE meta SET value='DEGRADED' WHERE key='status'");db.close();
 assert.equal(readWindow({dir,...readConfig}).status,'WINDOW_UNAVAILABLE');
}));
test('gap in stored history cannot masquerade as complete coverage',()=>using(async dir=>{
 await collectCycle({dir,config,sources:sources(),now});const db=new DatabaseSync(join(dir,'collector.sqlite'));db.exec('PRAGMA foreign_keys=ON; DELETE FROM blocks WHERE height=102');db.close();
 assert.equal(readWindow({dir,...readConfig}).status,'WINDOW_UNAVAILABLE');
}));
test('corrupt route candidate amounts are withheld',()=>using(async dir=>{
 await collectCycle({dir,config,sources:sources(),now});const db=new DatabaseSync(join(dir,'collector.sqlite'));const row=db.prepare('SELECT id,payload FROM routes').get();const r=JSON.parse(row.payload);r.quoteAtomic='42';db.prepare('UPDATE routes SET payload=? WHERE id=?').run(JSON.stringify(r),row.id);db.close();
 assert.equal(readWindow({dir,...readConfig}).status,'WINDOW_UNAVAILABLE');
}));
const N=1800000000000;
const snap=()=>({...buildSnapshot(fixture(N),{allowFixture:true,now:N}),indexer:{sourceCount:2,blockHash:H(42),verifiedHeight:100}});
async function keys(id='key1'){const k=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);return {k,env:{STAGING_ENABLED:'true',STAGING_KEY_ID:id,STAGING_PUBLIC_KEY:encodePublicKey(new Uint8Array(await crypto.subtle.exportKey('raw',k.publicKey)))}}}
function storage(){
 let record,tail=Promise.resolve();
 return {async get(){return structuredClone(record)},async transaction(fn){
  const next=tail.then(async()=>{let staged=structuredClone(record);const ans=await fn({get:async()=>structuredClone(staged),put:async(k,v)=>{staged=structuredClone(v)}});record=staged;return ans});
  tail=next.catch(()=>{});return next;
 }};
}
const req=(p,method='GET')=>new Request('https://reader.invalid'+p,{method});
const envelope=(s,k,sequence=1,now=N)=>makeStageEnvelope(s,{sequence,key:k.k.privateKey,signingKeyId:k.env.STAGING_KEY_ID,now});
test('signed staging serves CMC shaped direct markets only, no network',async()=>{
 const k=await keys(),st=storage();await stageCommit(st,await envelope(snap(),k),k.env,N);
 const r=await stageRead(req('/summary'),st,k.env,N);assert.equal(r.status,200);assert.equal(r.headers.get('x-sirius-data-mode'),'TESTNET2-FIXTURE');
 const rows=await r.json();assert.equal(rows.length,2);assert.equal(rows[0].type,'spot');assert.equal(rows[0].base_volume,'300');
 for(const p of ['/pairs','/ticker','/trades?ticker_id=XPX_USDT','/orderbook?ticker_id=XPX_BNB','/health'])assert.equal((await stageRead(req(p),st,k.env,N)).status,200);
 for(const p of ['/trades?ticker_id=BNB_USDT','/orderbook?ticker_id=BNB_USDT'])assert.equal((await stageRead(req(p),st,k.env,N)).status,503);
 assert.equal((await stageRead(req('/summary?foo=1'),st,k.env,N)).status,400);
 assert.equal((await stageRead(req('/trades?ticker_id=XPX_USDT&ticker_id=XPX_BNB'),st,k.env,N)).status,400);
 assert.equal((await stageRead(req('/summary','POST'),st,k.env,N)).status,405);
});
test('signature tamper, invalid key, Mainnet data and stale fixture fail closed',async()=>{
 const k=await keys(),st=storage(),s=snap(),raw=await envelope(s,k);
 const obj=JSON.parse(raw);obj.payload=obj.payload.replace('300','301');
 await assert.rejects(stageCommit(st,JSON.stringify(obj),k.env,N),/signature/);
 await assert.rejects(envelope({...s,network:'mainnet'},k),/fixtures/);
 await stageCommit(st,raw,k.env,N);
 assert.equal((await stageRead(req('/summary'),st,k.env,N+120000)).status,503);
 const other=await keys();assert.equal((await stageRead(req('/summary'),st,other.env,N)).status,503);
 assert.equal((await stageRead(req('/summary'),st,{...k.env,STAGING_ENABLED:'false'},N)).status,503);
});
test('transactional sequence, concurrent writes, revocation and key rotation',async()=>{
 const a=await keys('a'),b=await keys('b'),st=storage(),s=snap();
 await stageCommit(st,await envelope(s,a,1),a.env,N);
 await assert.rejects(stageCommit(st,await envelope(s,a,1),a.env,N),/replay/);
 const raw2=await envelope(s,a,2);
 const results=await Promise.allSettled([stageCommit(st,raw2,a.env,N),stageCommit(st,raw2,a.env,N)]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 assert.equal((await stageRead(req('/summary'),st,b.env,N)).status,503);
 await assert.rejects(stageCommit(st,await envelope(s,b,1),b.env,N),/replay/);
 await stageCommit(st,await envelope(s,b,3),b.env,N);
 assert.equal((await stageRead(req('/summary'),st,b.env,N)).status,200);
});
test('write failure leaves previous valid record; worker disabled by default',async()=>{
 const k=await keys(),st=storage(),raw=await envelope(snap(),k);await stageCommit(st,raw,k.env,N);
 const bad={get:st.get,transaction:async()=>{throw Error('storage offline')}};
 await assert.rejects(stageCommit(bad,await envelope(snap(),k,2),k.env,N),/storage offline/);
 assert.equal((await stageRead(req('/summary'),st,k.env,N)).status,200);
 assert.equal((await worker.fetch(req('/summary'),{})).status,503);
 assert.equal((await worker.fetch(req('/write','POST'),{})).status,405);
});
test('persisted window maps to local CMC response shapes, no publishing or route double counting',()=>using(async dir=>{
 const {buildLocalCmcPreview}=await import('./preview.mjs');
 await collectCycle({dir,config,sources:sources(),now});
 const w=readWindow({dir,...readConfig});
 const book={status:'CORROBORATED_LATEST_BOOK_DIAGNOSTIC',network:'testnet2',bookHeight:w.checkpoint.height,bookBlockHash:w.checkpoint.hash,bookTipTimestampMs:w.checkpoint.timestamp,observedAtMs:now,publicationAllowed:false,pairs:{XPX_USDT:{bids:[['2','1']],asks:[],bid:'2',ask:null},XPX_BNB:{bids:[],asks:[],bid:null,ask:null}}};
 const p=buildLocalCmcPreview({window:w,book,now});
 assert.equal(p.status,'LOCAL_CMC_SHAPE_PREVIEW',JSON.stringify(p));assert.equal(p.summary.length,2);
 assert.equal(p.summary[0].quote_volume,'7');assert.equal(p.summary[0].bid,'2');assert.equal(p.orderbooks.XPX_BNB.bids.length,0);
 assert.equal(p.withheld[0].ticker_id,'BNB_USDT');assert.equal(p.routeDiagnostics.candidateQuoteVolume,'3');assert.equal(p.publicationAllowed,false);
 const k=await keys();await assert.rejects(envelope(p,k),/fixtures/);
 assert.equal(buildLocalCmcPreview({window:w,book:{...book,bookBlockHash:H(99)},now}).status,'PREVIEW_UNAVAILABLE');
}));
