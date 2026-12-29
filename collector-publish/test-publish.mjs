import test from 'node:test';
import assert from 'node:assert/strict';
import {TESTNET2,MAINNET_METADATA} from '../collector/decoder.mjs';
import {deriveMarket,configPolicy,MAX_BYTES} from './market.mjs';
import worker,{encodeKey,makeEnvelope,verifyEnvelope,commitSnapshot,readMarket,sha256,cacheName} from './publish.mjs';
import {ingest} from './ingress.mjs';
import {assessHealth} from './health.mjs';
import {submitEnvelope} from './producer.mjs';
const T=1800000000000,DAY=86400000,H=n=>n.toString(16).toUpperCase().padStart(64,'0'),REV='a'.repeat(40);
const cp={height:100,hash:H(100),timestampMs:T-1000};
const fill=(i,base,quote,opts={})=>({id:H(i)+':-1:0',height:99,txIndex:i,innerIndex:-1,offerIndex:0,timestampMs:T-2000-i,baseAtomic:base,quoteAtomic:quote,side:'BUY',...opts});
function snapshot(mode='rehearsal'){
 const prod=mode==='production';
 return {schemaVersion:1,kind:'APPROVED_MARKET_SNAPSHOT',mode,network:prod?'mainnet':'testnet2',fixture:!prod,collectorRevision:REV,approvalHash:H(1),evidenceHash:H(2),assets:{...(prod?MAINNET_METADATA:TESTNET2).assets},sourceIdentities:[{hostname:prod?'node-one.example':'a.invalid',nodeKey:H(5)},{hostname:prod?'node-two.example':'b.invalid',nodeKey:H(6)}],generatedAtMs:T,expiresAtMs:T+30000,coverageStartMs:T-DAY-2000,checkpoint:{...cp},previousCheckpoint:null,bookCheckpoint:{height:101,hash:H(101),timestampMs:T-500},bookLinkedTradeHash:cp.hash,markets:{XPX_USDT:{fills:[fill(2,'2000000','6000000',{timestampMs:T-2000}),fill(1,'1000000','2000000',{timestampMs:T-3000})],lastBeforeWindow:null,bids:[['2','10']],asks:[['3','1']]},XPX_BNB:{fills:[],lastBeforeWindow:null,bids:[],asks:[]}}};
}
async function key(mode='rehearsal',id='key1'){
 const k=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);
 const env={CMC_ENABLED:'true',CMC_MODE:mode,CMC_PRODUCTION_APPROVED:mode==='production'?'true':'false',CMC_KEY_ID:id,CMC_PUBLIC_KEY:encodeKey(new Uint8Array(await crypto.subtle.exportKey('raw',k.publicKey))),CMC_APPROVAL_SHA256:H(1),CMC_COLLECTOR_REVISION:REV,CMC_MIN_SEQUENCE:'1'};
 return {k,env};
}
const sign=(s,k,seq=1,now=T)=>makeEnvelope(s,{env:k.env,sequence:seq,key:k.k.privateKey,now});
function storage(){
 let record,tail=Promise.resolve();
 return {async get(){return structuredClone(record)},async transaction(fn){
  const next=tail.then(async()=>{let staged=structuredClone(record);const ans=await fn({get:async()=>structuredClone(staged),put:async(k,v)=>{staged=structuredClone(v)}});record=staged;return ans});
  tail=next.catch(()=>{});return next;
 },corrupt(fn){fn(record)}};
}
const req=(p,method='GET')=>new Request('https://reader.invalid'+p,{method});
const read=(path,st,k,now=T)=>readMarket(req(path),st,k.env,now);
test('publisher uses exact complete 24h fills and zero complete-market volume',async()=>{
 const k=await key(),s=snapshot(),m=deriveMarket(s,configPolicy(k.env),T);
 assert.deepEqual([m.summary[0].base_volume,m.summary[0].quote_volume,m.summary[0].high,m.summary[0].low,m.summary[0].last_price,m.summary[0].trade_count],['3','8','3','2','3',2]);
 assert.equal(m.summary[1].base_volume,'0');assert.equal(m.summary[1].last_price,null);
 assert.equal(m.orderbooks.XPX_BNB.asks.length,0);
});
test('all filled rows counted, only 200 recent trades returned, exact uint64 arithmetic',async()=>{
 const k=await key(),s=snapshot();s.markets.XPX_USDT.fills=Array.from({length:201},(_,i)=>fill(201-i,'18446744073709551615','1',{timestampMs:T-2000-i}));
 const m=deriveMarket(s,configPolicy(k.env),T);assert.equal(m.trades.XPX_USDT.length,200);assert.equal(m.summary[0].trade_count,201);assert.equal(m.summary[0].quote_volume,'0.000201');assert.equal(m.summary[0].base_volume,'3707795558815619.874615');
});
test('strict rolling boundary and previous historical last trade',async()=>{
 const k=await key(),s=snapshot();s.markets.XPX_USDT.fills=[];s.markets.XPX_USDT.lastBeforeWindow=fill(1,'1000000','2000000',{timestampMs:cp.timestampMs-DAY});
 const m=deriveMarket(s,configPolicy(k.env),T);assert.equal(m.summary[0].last_price,'2');assert.equal(m.summary[0].quote_volume,'0');assert.equal(m.summary[0].high,null);
 s.markets.XPX_USDT.fills=[s.markets.XPX_USDT.lastBeforeWindow];s.markets.XPX_USDT.lastBeforeWindow=null;assert.throws(()=>deriveMarket(s,configPolicy(k.env),T),/outside/);
});
test('rejects duplicate IDs, wrong amounts, broken order, malformed depth and coverage',async()=>{
 const k=await key(),mutations=[
  s=>s.markets.XPX_USDT.fills.push(s.markets.XPX_USDT.fills[0]),
  s=>s.markets.XPX_USDT.fills[0].baseAtomic='18446744073709551616',
  s=>s.markets.XPX_USDT.fills.reverse(),
  s=>s.markets.XPX_USDT.bids=[['2','0']],
  s=>s.markets.XPX_USDT.bids=[['2','1'],['2','2']],
  s=>s.coverageStartMs=T,
  s=>s.markets.BNB_USDT={fills:[]},
  s=>s.assets.USDT='0000000000000000',
  s=>s.sourceIdentities[1].nodeKey=s.sourceIdentities[0].nodeKey,
  s=>s.bookLinkedTradeHash=H(999),
 ];
 for(const mutate of mutations){const s=snapshot();mutate(s);assert.throws(()=>deriveMarket(s,configPolicy(k.env),T))}
});
test('production mode requires explicit independent approval and distinct network/fixture contract',async()=>{
 const k=await key('production'),s=snapshot('production');
 await assert.rejects(sign(snapshot(),k),/Mode/);
 await assert.rejects(sign(s,{...k,env:{...k.env,CMC_PRODUCTION_APPROVED:'false'}}),/acceptance/);
 const m=deriveMarket(s,configPolicy(k.env),T);
 assert.equal(m.summary[0].ticker_id,'XPX_wUSDT');assert.equal(m.summary[0].quote_currency,'wUSDT');
 // Synthetic simulation of production schema only; no real data, no network.
 const raw=await sign(s,k);assert.equal((await verifyEnvelope(raw,k.env,T)).snapshot.network,'mainnet');
});
test('local diagnostic preview cannot be silently promoted to production',async()=>{
 const k=await key('production');await assert.rejects(sign({status:'LOCAL_CMC_SHAPE_PREVIEW',network:'mainnet',publicationAllowed:false},k),/contract/);
});
test('signatures, approval hash, key pin and mode guard',async()=>{
 const k=await key(),raw=await sign(snapshot(),k),e=JSON.parse(raw);
 e.payload=e.payload.replace('6000000','7000000');await assert.rejects(verifyEnvelope(JSON.stringify(e),k.env,T),/Signature/);
 await assert.rejects(verifyEnvelope(raw,{...k.env,CMC_APPROVAL_SHA256:H(9)},T),/provenance/);
 const other=await key();await assert.rejects(verifyEnvelope(raw,other.env,T),/Signature/);
 await assert.rejects(verifyEnvelope(raw,{...k.env,CMC_MODE:'production',CMC_PRODUCTION_APPROVED:'true'},T),/scope/);
});
test('stale/future snapshot and chain observation expiry refuse',async()=>{
 const k=await key(),s=snapshot();await assert.rejects(sign(s,k,1,T+30000),/Stale/);
 const x=snapshot();x.generatedAtMs=T+1;await assert.rejects(sign(x,k),/Stale/);
 x.generatedAtMs=T;x.expiresAtMs=T+120000;await assert.rejects(sign(x,k),/observation/);
});
test('cache serves GET only, valid pairs and health, never routed or unknown data',async()=>{
 const k=await key(),st=storage();assert.equal((await read('/summary',st,k)).status,503);
 await commitSnapshot(st,await sign(snapshot(),k),k.env,T);
 for(const p of ['/summary','/ticker','/pairs','/trades?ticker_id=XPX_USDT','/orderbook?ticker_id=XPX_BNB','/health'])assert.equal((await read(p,st,k)).status,200);
 assert.equal((await read('/orderbook?ticker_id=BNB_USDT',st,k)).status,503);
 assert.equal((await read('/orderbook?ticker_id=UNKNOWN',st,k)).status,404);
 assert.equal((await read('/summary?extra=1',st,k)).status,400);
 assert.equal((await read('/trades?ticker_id=XPX_USDT&limit=201',st,k)).status,400);
 assert.equal((await read('/trades?ticker_id=XPX_USDT&ticker_id=XPX_BNB',st,k)).status,400);
 assert.equal((await readMarket(req('/publish','POST'),st,k.env,T)).status,405);
 const r=await read('/summary',st,k);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(r.headers.get('x-sirius-data-mode'),'TESTNET2-SYNTHETIC');
});
test('cache expiry, disable, key revocation and corrupted model withhold all data',async()=>{
 const k=await key(),st=storage();await commitSnapshot(st,await sign(snapshot(),k),k.env,T);
 assert.equal((await read('/summary',st,k,T+30000)).status,503);
 assert.equal((await readMarket(req('/summary'),st,{...k.env,CMC_ENABLED:'false'},T)).status,503);
 const other=await key('rehearsal','key2');assert.equal((await read('/summary',st,other)).status,503);
 st.corrupt(r=>r.model.summary[0].base_volume='999');
 assert.equal((await read('/summary',st,k)).status,503);
});
test('idempotent exact replay, sequence collision and bootstrap floor',async()=>{
 const k=await key(),st=storage(),raw=await sign(snapshot(),k);
 assert.equal((await commitSnapshot(st,raw,k.env,T)).status,'COMMITTED');assert.equal((await commitSnapshot(st,raw,k.env,T)).status,'ALREADY_COMMITTED');
 const s=snapshot();s.evidenceHash=H(7);await assert.rejects(commitSnapshot(st,await sign(s,k),k.env,T),/Replayed/);
 await assert.rejects(commitSnapshot(storage(),await sign(snapshot(),k,2),k.env,T),/bootstrap/);
});
test('previous checkpoint binding, no same-height economic rewrites or book rollback',async()=>{
 const k=await key(),st=storage();await commitSnapshot(st,await sign(snapshot(),k),k.env,T);
 let s=snapshot();await assert.rejects(commitSnapshot(st,await sign(s,k,2),k.env,T),/Previous/);
 s.previousCheckpoint={...cp};s.markets.XPX_USDT.fills[0].quoteAtomic='7000000';await assert.rejects(commitSnapshot(st,await sign(s,k,2),k.env,T),/history changed/);
 s=snapshot();s.previousCheckpoint={...cp};s.bookCheckpoint={...cp};await assert.rejects(commitSnapshot(st,await sign(s,k,2),k.env,T),/Book rollback/);
});
test('concurrent commits serialize; key rotation requires next sequence and re-publish',async()=>{
 const a=await key(),b=await key('rehearsal','key2'),st=storage();await commitSnapshot(st,await sign(snapshot(),a),a.env,T);
 const s=snapshot();s.previousCheckpoint={...cp};const raw=await sign(s,b,2);
 const rs=await Promise.all([commitSnapshot(st,raw,b.env,T),commitSnapshot(st,raw,b.env,T)]);
 assert.deepEqual(rs.map(x=>x.status).sort(),['ALREADY_COMMITTED','COMMITTED']);
 assert.equal((await read('/summary',st,a)).status,503);assert.equal((await read('/summary',st,b)).status,200);
});
test('cache storage failure never reports success',async()=>{
 const k=await key(),st=storage();await commitSnapshot(st,await sign(snapshot(),k),k.env,T);
 const s=snapshot();s.previousCheckpoint={...cp};const bad={transaction:async()=>{throw Error('storage offline')}};
 await assert.rejects(commitSnapshot(bad,await sign(s,k,2),k.env,T),/storage offline/);
 assert.equal((await read('/summary',st,k)).status,200);
});
const TOKEN='a'.repeat(43);
async function ingressEnv(k,st){return {CMC_INGRESS_ENABLED:'true',CMC_INGRESS_MODE:k.env.CMC_MODE,CMC_INGRESS_TOKEN_SHA256:await sha256(TOKEN),MARKET_CACHE:{idFromName:n=>n,get:n=>{assert.equal(n,cacheName(k.env.CMC_MODE));return {commit:raw=>commitSnapshot(st,raw,k.env,T)}}}}}
const upload=(raw,token=TOKEN,type='application/json')=>new Request('https://ingress.invalid/publish',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':type},body:raw});
test('private ingress checks auth, size, content type before durable commit',async()=>{
 const k=await key(),st=storage(),env=await ingressEnv(k,st),raw=await sign(snapshot(),k);
 assert.equal((await ingest(upload(raw,'b'.repeat(43)),env)).status,401);
 assert.equal((await ingest(upload(raw,TOKEN,'text/plain'),env)).status,415);
 assert.equal((await ingest(upload('x'.repeat(MAX_BYTES+1)),env)).status,413);
 assert.equal((await ingest(upload(raw),{...env,CMC_INGRESS_ENABLED:'false'})).status,503);
 assert.equal((await read('/summary',st,k)).status,503);
 const r=await ingest(upload(raw),env);assert.equal(r.status,200);assert.equal((await r.json()).envelopeHash,await sha256(raw));
 assert.equal((await read('/summary',st,k)).status,200);
});
test('producer persists before send; network drop and mismatched ack remain UNKNOWN',async()=>{
 const k=await key(),st=storage(),env=await ingressEnv(k,st),raw=await sign(snapshot(),k);let saved=0,sends=0;
 const opt={env:k.env,now:T,saveSigned:async x=>{assert.equal(x.raw,raw);saved++},send:async x=>{assert.ok(saved>sends);sends++;await ingest(upload(x),env);throw Error('simulated lost reply')}};
 let r=await submitEnvelope(raw,opt);assert.equal(r.status,'UNKNOWN');
 r=await submitEnvelope(raw,{...opt,send:async x=>ingest(upload(x),env)});assert.equal(r.status,'ALREADY_COMMITTED');
 r=await submitEnvelope(raw,{...opt,send:async()=>new Response(JSON.stringify({status:'COMMITTED',sequence:1,mode:'rehearsal',envelopeHash:H(999)}))});assert.equal(r.status,'UNKNOWN');
 await assert.rejects(submitEnvelope(raw,{...opt,saveSigned:async()=>{throw Error('disk')}}),/disk/);
});
test('health monitor distinguishes cache availability, mode and stale response',async()=>{
 const k=await key(),st=storage();assert.equal((await assessHealth(await read('/health',st,k),{mode:'rehearsal',now:T})).status,'DOWN');
 await commitSnapshot(st,await sign(snapshot(),k),k.env,T);
 assert.equal((await assessHealth(await read('/health',st,k),{mode:'rehearsal',now:T})).status,'UP');
 assert.equal((await assessHealth(await read('/health',st,k),{mode:'production',now:T})).status,'DOWN');
 assert.equal((await assessHealth(await read('/health',st,k),{mode:'rehearsal',now:T+30000})).status,'DOWN');
});
test('public worker disabled by default; no submission endpoint or RPC fetch',async()=>{
 assert.equal((await worker.fetch(req('/summary'),{})).status,503);
 assert.equal((await worker.fetch(req('/publish','POST'),{})).status,405);
 const k=await key(),st=storage();await commitSnapshot(st,await sign(snapshot(),k),k.env,T);
 const env={...k.env,MARKET_CACHE:{idFromName:n=>n,get:n=>{assert.equal(n,cacheName('rehearsal'));return {fetch:r=>readMarket(r,st,k.env,T)}}}};
 assert.equal((await worker.fetch(req('/summary'),env)).status,200);
});
test('collector SQLite exports every in-window fill to unsigned diagnostic draft only',async()=>{
 const {mkdtempSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
 const {collectCycle}=await import('../collector/collector.mjs'),{exportDiagnosticDraft}=await import('./draft.mjs');
 const dir=mkdtempSync(join(tmpdir(),'cmc084-'));
 try{
  const config={network:'testnet2',anchorHeight:100,anchorParentHash:H(99),confirmations:2,maxBlocks:10,maxRollback:5,maxTipAgeMs:120000,maxTipLag:0};
  const sourceOrigins=['https://a.invalid','https://b.invalid'];
  const mk=h=>{
   const timestampMs=h===100?T-DAY-5000:h===101?T-DAY-1000:T-(104-h)*1000,root=H(h+1000);
   const legs=h===100?[]:[{id:root+':-1:0',rootHash:root,height:h,transactionIndex:0,innerIndex:-1,offerIndex:0,pair:'XPX_USDT',baseAtomic:'1000000',quoteAtomic:'2000000',side:'BUY'}];
   return {height:h,hash:H(h),parentHash:H(h-1),timestampMs,rootCount:1,rootHashes:[root],contentHash:H(h+2000),decoded:[{rootHash:root,height:h,rootIndex:0,legs,route:null}]};
  };
  const sources=sourceOrigins.map((url,i)=>({url,pins:TESTNET2,async tip(){return {...await this.header(105),nodeKey:H(i+1)}},async header(h){const {height,hash,parentHash,timestampMs,rootCount}=mk(h);return {height,hash,parentHash,timestampMs,rootCount}},async block(h){return mk(h)},async validateAssets(){}}));
  const now=T+2000,r=await collectCycle({dir,config,sources,now});assert.equal(r.status,'DIAGNOSTIC_WINDOW_READY',JSON.stringify(r));
  const book={status:'CORROBORATED_LATEST_BOOK_DIAGNOSTIC',network:'testnet2',bookHeight:r.verifiedHeight,bookBlockHash:r.verifiedBlockHash,bookTipTimestampMs:r.verifiedTimeMs,observedAtMs:now,publicationAllowed:false,pairs:{XPX_USDT:{bids:[['2','1']],asks:[],bid:'2',ask:null},XPX_BNB:{bids:[],asks:[],bid:null,ask:null}}};
  const d=exportDiagnosticDraft({dir,config,sourceOrigins,book,now});assert.equal(d.kind,'LOCAL_DIAGNOSTIC_DRAFT',JSON.stringify(d));assert.equal(d.markets.XPX_USDT.fills.length,3);assert.equal(d.markets.XPX_USDT.lastBeforeWindow.height,101);
  assert.equal(d.publicationAllowed,false);const k=await key();await assert.rejects(sign(d,k),/contract/);
  assert.equal(exportDiagnosticDraft({dir,config,sourceOrigins,book,now,maxRows:1}).kind,'DRAFT_UNAVAILABLE');
 }finally{rmSync(dir,{recursive:true,force:true})}
});
