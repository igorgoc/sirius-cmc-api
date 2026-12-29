import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,mkdirSync,unlinkSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {initializeControl,OfflineControl,budgetedFixtureTransport} from './control.mjs';
import {rehearseCycle} from './run-rehearsal.mjs';
import {auditCaptureChunk} from './capture-audit.mjs';
import {TESTNET2,captureHeader} from '../collector/decoder.mjs';
const DAY=86400000,T=1800000000000;
const A='https://a.invalid',B='https://b.invalid';
const policy={mode:'OFFLINE_REHEARSAL',providers:[{url:A,maxPerDay:2,minSpacingMs:0},{url:B,maxPerDay:3,minSpacingMs:0}],maxCombinedPerDay:3,normalIntervalMs:1000,failureBaseMs:2000,failureMaxMs:8000};
async function using(fn){const dir=mkdtempSync(join(tmpdir(),'cmc083-'));try{await fn(dir)}finally{rmSync(dir,{recursive:true,force:true})}}
function setup(dir,p=policy,now=T){const path=join(dir,'ops.sqlite');initializeControl(path,p,now);return {path,c:new OfflineControl(path,p)}}
const res=(c,id,url,now=T)=>c.reserve({runId:id,url,now});
test('rolling per-provider and combined quota survives reopen; exact 24h boundary',()=>using(async dir=>{
 const {path,c}=setup(dir),id=c.begin(T).runId;
 assert.equal(res(c,id,A).allowed,true);assert.equal(res(c,id,A,T+1).allowed,true);
 assert.equal(res(c,id,A,T+2).reason,'ROLLING_QUOTA_EXHAUSTED');
 const reopened=new OfflineControl(path,policy);assert.equal(res(reopened,id,B,T+2).allowed,true);
 assert.equal(res(reopened,id,B,T+3).reason,'ROLLING_QUOTA_EXHAUSTED');
 assert.equal(reopened.inspect(T+3).combined,3);
 assert.equal(res(reopened,id,A,T+DAY).allowed,true);assert.equal(reopened.inspect(T+DAY).combined,3);
}));
test('minimum spacing and clock rollback refuse before transport',()=>using(async dir=>{
 const p=structuredClone(policy);p.providers[0].minSpacingMs=100;
 const {c}=setup(dir,p),id=c.begin(T).runId;
 assert.equal(res(c,id,A).allowed,true);assert.equal(res(c,id,A,T+99).reason,'MIN_SPACING');
 assert.throws(()=>res(c,id,A,T+98),/Clock rollback/);assert.equal(res(c,id,A,T+100).allowed,true);
}));
test('failed fixture transport remains charged, refused request never invokes it',()=>using(async dir=>{
 const {c}=setup(dir),id=c.begin(T).runId;let calls=0;
 const fn=budgetedFixtureTransport({control:c,runId:id,sourceOrigin:A,clock:()=>T,transport:async()=>{calls++;throw Error('fixture timeout')}});
 for(let i=0;i<2;i++)await assert.rejects(fn(A+'/block/1',{method:'GET',redirect:'error'}),/timeout/);
 await assert.rejects(fn(A+'/block/1',{method:'GET',redirect:'error'}),/ROLLING_QUOTA/);
 await assert.rejects(fn(A+'/block/1',{method:'POST',redirect:'error'}),/refused/);
 assert.equal(calls,2);assert.equal(c.inspect(T).combined,2);
}));
test('restart refuses overlapping run; explicit stopped confirmation and fencing recovery',()=>using(async dir=>{
 const {path,c}=setup(dir),id=c.begin(T).runId;
 const reopened=new OfflineControl(path,policy);
 assert.equal(reopened.begin(T+1).status,'INTERRUPTED_OR_ACTIVE');
 assert.throws(()=>reopened.recover({runId:id,now:T+1,confirmedStopped:'true'}),/Confirm/);
 const rec=reopened.recover({runId:id,now:T+1,confirmedStopped:true});assert.equal(rec.nextEligibleMs,T+2001);
 assert.equal(reopened.begin(T+2000).status,'COOLDOWN');
 const next=reopened.begin(T+2001).runId;assert.notEqual(next,id);
 assert.throws(()=>res(c,id,A,T+2001),/matching run/);
 assert.throws(()=>c.finish({runId:id,now:T+2001,status:'DEGRADED'}),/matching run/);
}));
test('capped failure backoff and success reset persist',()=>using(async dir=>{
 const {c}=setup(dir);let now=T;
 for(const d of [2000,4000,8000,8000]){
  const id=c.begin(now).runId;const r=c.finish({runId:id,now,status:'DEGRADED'});assert.equal(r.nextEligibleMs-now,d);now=r.nextEligibleMs;
 }
 const id=c.begin(now).runId;now=c.finish({runId:id,now,status:'CATCHING_UP'}).nextEligibleMs;
 assert.equal(c.finish({runId:c.begin(now).runId,now,status:'BUDGET_DEFERRED'}).nextEligibleMs-now,2000);
}));
test('missing ledger and policy change fail closed; no automatic reset',()=>using(async dir=>{
 const {c,path}=setup(dir);
 assert.throws(()=>initializeControl(path,policy,T),/EEXIST/);
 assert.throws(()=>new OfflineControl(path,{...policy,maxCombinedPerDay:10}).begin(T),/policy mismatch/);
 unlinkSync(path);assert.throws(()=>c.begin(T),/missing/);
}));
test('live origin refused by offline policy and transport',()=>using(async dir=>{
 const p=structuredClone(policy);p.providers[0].url='https://arcturus.xpxsirius.io';
 assert.throws(()=>setup(dir,p),/synthetic/);
 assert.throws(()=>budgetedFixtureTransport({sourceOrigin:p.providers[0].url,clock:()=>T,transport:async()=>{}}),/offline/);
}));
const base=9730365;
const folder=new URL('../docs/testnet2-reference/testnet2-fixtures/',import.meta.url);
const read=p=>JSON.parse(readFileSync(new URL(p,folder),'utf8'));
const headers=new Map([[1,read('blocks/block_1_genesis.json')],[base,read('blocks/block_9730365_standalone_and_two_hop.json')],[base+1,read('blocks/block_9730366_two_hop_trade.json')],[base+2,read('blocks/block_9730367_empty.json')]]);
const now=captureHeader(headers.get(base+2)).timestampMs+100;
const rootBuy=read('two-hop/bnb_usdt_buy_bnb_aggregate_full.json'),rootSell=read('two-hop/bnb_usdt_sell_bnb_aggregate_full.json'),standalone=read('trades/xpx_usdt_taker_sell_xpx_standalone.json');
const flat=r=>{const x=structuredClone(r);delete x.transaction.transactions;return [x,...r.transaction.transactions]};
const rows=new Map([[base,[standalone,...flat(rootBuy)]],[base+1,flat(rootSell)],[base+2,[]]]);
const config={network:'testnet2',anchorHeight:base,anchorParentHash:captureHeader(headers.get(base)).parentHash,confirmations:2,maxBlocks:1,maxRollback:2,maxTipAgeMs:120000,maxTipLag:5};
function replyMap(which){
 const map=new Map([['/node/info',{publicKey:(which==='a'?'A':'B').repeat(64)}],['/chain/height',{height:[base+2,0]}]]);
 for(const [h,b] of headers)map.set('/block/'+h,b);
 for(const [asset,id] of Object.entries(TESTNET2.assets))map.set('/mosaic/'+id,read('metadata/testnet2_mosaic_'+asset.toLowerCase()+'_'+id+'.json'));
 for(const [h,entries] of rows)map.set('/transactions/confirmed?height='+h+'&embedded=true&pageSize=100&pageNumber=1&order=asc',{data:entries,pagination:{pageNumber:1,pageSize:100,totalPages:Math.ceil(entries.length/100),totalEntries:entries.length}});
 for(const r of [rootBuy,rootSell])map.set('/transactions/confirmed/'+r.meta.hash,r);
 return map;
}
const generous={...policy,providers:policy.providers.map(p=>({...p,maxPerDay:200})),maxCombinedPerDay:400};
function makeProviders(){return [A,B].map((url,i)=>{const map=replyMap(i?'b':'a');return {url,transport:async req=>{const u=new URL(req),v=map.get(u.pathname+u.search);assert.ok(v,'Missing fixture');return new Response(JSON.stringify(v))}}})}
test('real capture replay through operational quota and collector commits then reopens',()=>using(async dir=>{
 const {path,c}=setup(dir,generous,now),dbdir=join(dir,'collector');
 let next=now;
 const args={control:c,dir:dbdir,config,providers:makeProviders(),clock:()=>next};
 const r=await rehearseCycle(args);assert.equal(r.status,'CATCHING_UP',JSON.stringify(r));assert.equal(r.collector.verifiedHeight,base);
 const n=c.inspect(now).combined;assert.ok(n>0);
 assert.equal((await rehearseCycle(args)).status,'COOLDOWN');
 next=r.nextEligibleMs;
 const r2=await rehearseCycle({...args,control:new OfflineControl(path,generous)});assert.equal(r2.status,'INSUFFICIENT_24H_HISTORY',JSON.stringify(r2));assert.equal(r2.collector.verifiedHeight,base+1);
 assert.ok(c.inspect(next).combined>n);assert.equal(r2.publicationAllowed,false);
}));
test('quota stops collection before checkpoint and returns controlled backoff',()=>using(async dir=>{
 const {c}=setup(dir,policy,now);
 const r=await rehearseCycle({control:c,dir:join(dir,'collector'),config,providers:makeProviders(),clock:()=>now});
 assert.equal(r.status,'BUDGET_DEFERRED',JSON.stringify(r));assert.equal(r.collector.metrics,null);assert.equal(c.inspect(now).combined,3);
}));
const hash=b=>createHash('sha256').update(b).digest('hex');
function archive(dir,transform=(map,which)=>map){
 const sources=['a','b'].map(which=>{
  const map=transform(replyMap(which),which),entries=[];mkdirSync(join(dir,which));
  for(const [path,obj] of map){
   const b=Buffer.from(JSON.stringify(obj)),file=which+'/'+entries.length+'.json';writeFileSync(join(dir,file),b);entries.push({path,file,sha256:hash(b)});
  }
  return {origin:'https://'+which+'.invalid',entries};
 });
 const m={schemaVersion:1,mode:'OFFLINE_CAPTURE_CHUNK',network:'testnet2',startHeight:base,endHeight:base+2,anchorParentHash:config.anchorParentHash,pageSize:100,sources};save(dir,m);return m;
}
function save(dir,m){writeFileSync(join(dir,'manifest.json'),JSON.stringify(m))}
test('archive reconciles three authentic headers and economics, but synthetic empty page is not provenance',()=>using(async dir=>{
 archive(dir);const r=await auditCaptureChunk({dir});assert.equal(r.status,'OFFLINE_CHUNK_RECONCILED',JSON.stringify(r));
 assert.deepEqual([r.blocks,r.roots,r.fills,r.routeCandidates,r.emptyBlocks],[3,3,11,2,1]);assert.equal(r.spans24Hours,false);assert.equal(r.finalityVerified,false);assert.equal(r.liveBracketingVerified,false);assert.equal(r.provenanceVerified,false);
}));
test('archive missing full aggregate or empty page is unavailable',()=>using(async dir=>{
 archive(dir,(m,which)=>{if(which==='b')m.delete('/transactions/confirmed/'+rootBuy.meta.hash);return m});
 assert.match((await auditCaptureChunk({dir})).reason,/Missing capture/);
}));
test('archive captures disagreement and rejects duplicate source identity',()=>using(async dir=>{
 archive(dir,(m,which)=>{if(which==='b')m.set('/node/info',{publicKey:'A'.repeat(64)});return m});
 assert.match((await auditCaptureChunk({dir})).reason,/identity/);
}));
test('archive tamper, path traversal, symlink, invalid hash and oversized file fail closed',()=>using(async dir=>{
 const m=archive(dir),e=m.sources[0].entries[0],file=join(dir,e.file);
 const original=readFileSync(file);writeFileSync(file,'{}');assert.match((await auditCaptureChunk({dir})).reason,/checksum/);
 writeFileSync(file,original);
 e.file='../outside.json';save(dir,m);assert.match((await auditCaptureChunk({dir})).reason,/Unsafe/);
 e.file='alias.json';symlinkSync(file,join(dir,e.file));save(dir,m);assert.match((await auditCaptureChunk({dir})).reason,/escapes/);
 e.file='a/0.json';e.sha256='not-hash';save(dir,m);assert.match((await auditCaptureChunk({dir})).reason,/Invalid\/duplicate/);
 e.sha256=hash(original);save(dir,m);assert.match((await auditCaptureChunk({dir,maxBytes:1024})).reason,/budget/);
}));
test('archive requires anchored contiguous full range and refuses repeated manifest path',()=>using(async dir=>{
 const m=archive(dir);m.anchorParentHash='0'.repeat(64);save(dir,m);assert.match((await auditCaptureChunk({dir})).reason,/chain gap/);
 m.anchorParentHash=config.anchorParentHash;m.sources[0].entries.push(m.sources[0].entries[0]);save(dir,m);assert.match((await auditCaptureChunk({dir})).reason,/duplicate/);
}));
test('archive sequence joins exact boundaries, refuses gaps, overlap and reversed order',()=>using(async dir=>{
 const {auditCaptureSequence}=await import('./capture-audit.mjs');
 const a=join(dir,'a1'),b=join(dir,'b1');mkdirSync(a);mkdirSync(b);
 const m1=archive(a),m2=archive(b);m1.endHeight=base;save(a,m1);
 m2.startHeight=base+1;m2.anchorParentHash=captureHeader(headers.get(base)).hash;save(b,m2);
 const r=await auditCaptureSequence({dirs:[a,b]});assert.equal(r.status,'OFFLINE_SEQUENCE_RECONCILED',JSON.stringify(r));assert.equal(r.blocks,3);assert.equal(r.fills,11);assert.equal(r.spans24Hours,false);
 assert.equal((await auditCaptureSequence({dirs:[b,a]})).status,'OFFLINE_SEQUENCE_UNAVAILABLE');
 m2.startHeight=base+2;m2.anchorParentHash=captureHeader(headers.get(base+1)).hash;save(b,m2);
 assert.match((await auditCaptureSequence({dirs:[a,b]})).reason,/boundary/);
}));
test('archive explicitly refuses missing empty confirmed-search capture',()=>using(async dir=>{
 archive(dir,(m,which)=>{if(which==='b')m.delete('/transactions/confirmed?height='+(base+2)+'&embedded=true&pageSize=100&pageNumber=1&order=asc');return m});
 assert.match((await auditCaptureChunk({dir})).reason,/Missing capture/);
}));
function bookArchive(dir){
 const bookFiles={USDT:{sell:'exchange_sell_usdt_bids.json',buy:'exchange_buy_usdt_asks.json'},BNB:{sell:'exchange_sell_bnb_bids_empty.json',buy:'exchange_buy_bnb_asks.json'}};
 const sources=['a','b'].map(which=>{
  mkdirSync(join(dir,which));let i=0;
  const ref=obj=>{const b=Buffer.from(JSON.stringify(obj)),file=which+'/'+i+++'.json';writeFileSync(join(dir,file),b);return {file,sha256:hash(b)}};
  const m=replyMap(which),height=m.get('/chain/height'),node=m.get('/node/info'),header=m.get('/block/'+(base+2));
  const genesis=ref(headers.get(1)),assets={};for(const [name,id] of Object.entries(TESTNET2.assets))assets[name]=ref(m.get('/mosaic/'+id));
  const tip=atMs=>({atMs,header:ref(header),nodeInfo:ref(node),height:ref(height)});
  const books={};for(const asset of ['USDT','BNB']){books[asset]={};for(const side of ['sell','buy'])books[asset][side]={...ref(read('orderbook/'+bookFiles[asset][side])),atMs:now+5}}
  return {origin:'https://'+which+'.invalid',genesis,assets,before:tip(now),after:tip(now+10),books};
 });
 const m={schemaVersion:1,mode:'OFFLINE_BOOK_BRACKET',network:'testnet2',sources};writeFileSync(join(dir,'book-manifest.json'),JSON.stringify(m));return m;
}
test('book archive matches real supplied side payloads through synthetic bracket, no live claim',()=>using(async dir=>{
 const {auditBookCapture}=await import('./capture-audit.mjs');
 bookArchive(dir);const r=await auditBookCapture({dir});assert.equal(r.status,'OFFLINE_BOOK_BRACKET_RECONCILED',JSON.stringify(r));assert.equal(r.pairs.XPX_BNB.bid,null);assert.equal(r.pairs.XPX_USDT.asks[0][1],'319.62908');assert.equal(r.liveBracketingVerified,false);assert.equal(r.publicationAllowed,false);
}));
test('book archive refuses outside-bracket, missing side and inconsistent node data',()=>using(async dir=>{
 const {auditBookCapture}=await import('./capture-audit.mjs');
 const m=bookArchive(dir),save=()=>writeFileSync(join(dir,'book-manifest.json'),JSON.stringify(m)),s=m.sources[1];
 s.books.BNB.sell.atMs=now+11;save();assert.match((await auditBookCapture({dir})).reason,/inside/);
 s.books.BNB.sell.atMs=now+5;const old=s.books.BNB.sell;delete s.books.BNB.sell;save();assert.equal((await auditBookCapture({dir})).status,'OFFLINE_BOOK_UNAVAILABLE');s.books.BNB.sell=old;
 s.after.nodeInfo=m.sources[0].after.nodeInfo;save();assert.match((await auditBookCapture({dir})).reason,/changed/);
}));
