import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SiriusRestSource} from './rest-source.mjs';
import {fixtures,sourcesOf} from './fixtures.mjs';
import {runCycle,emptyState,validateConfig} from './indexer.mjs';
import {workerFetch} from './worker.mjs';
import {makeEnvelope} from './snapshot-envelope.mjs';
const now=1800000000000;
const version=(168<<24);
const fakeHash=c=>c.repeat(64);
const id=i=>i.toString(16).padStart(24,'0');
function rawArchive(a){
 const blocks=new Map();
 for(const b of a.blocks){
  const groups=new Map();
  for(const t of b.transactions){if(!groups.has(t.transactionIndex))groups.set(t.transactionIndex,[]);groups.get(t.transactionIndex).push(t)}
  const roots=[];let total=0;
  for(const [index,list] of groups){
   const t=list[0],rootId=id(index+1);
   const meta={id:rootId,index,hash:t.rootHash,height:String(b.height)};
   if(t.innerIndex===null){roots.push({meta,transaction:{type:t.type,version,offers:t.offers}});total++;}
   else{
    roots.push({meta,transaction:{type:16705,version,transactions:list.map(t=>({meta:{index:t.innerIndex,aggregateHash:t.rootHash,aggregateId:rootId,height:String(b.height)},transaction:{type:t.type,version,offers:t.offers}}))}});
    total+=1+list.length;
   }
  }
  blocks.set(b.height,{header:{meta:{hash:b.hash,numTransactions:total},block:{height:String(b.height),version,timestamp:String(b.timestampMs),previousBlockHash:b.parentHash}},roots});
 }
 blocks.set(1,{header:{meta:{hash:fakeHash('1'),generationHash:a.tip.generationHash,numTransactions:0},block:{height:'1',version,timestamp:'0',previousBlockHash:fakeHash('0')}},roots:[]});
 return blocks;
}
function makeSource(a,opts={}){
 const blocks=rawArchive(a), calls=[];
 const handler=async(url,init)=>{
  const u=new URL(url);calls.push({url,method:init.method,redirect:init.redirect});
  assert.equal(init.method,'GET');assert.equal(init.redirect,'error');
  let body;
  if(u.pathname==='/chain/height')body={height:String(a.tip.height)};
  else{
   const match=/^\/block\/(\d+)(\/transactions)?$/.exec(u.pathname);
   if(!match)return new Response('not found',{status:404});
   const b=blocks.get(Number(match[1]));if(!b)return new Response('not found',{status:404});
   if(!match[2])body=b.header;
   else body=b.roots.filter(r=>!u.searchParams.get('id')||r.meta.id>u.searchParams.get('id')).slice(0,Number(u.searchParams.get('pageSize')));
  }
  return new Response(JSON.stringify(body),{headers:{'content-type':'application/json'}});
 };
 const source=new SiriusRestSource({url:a.sourceUrl,networkType:a.tip.networkType,generationHash:a.tip.generationHash,epochMs:0,countMode:'roots_plus_inner',fetchFn:handler,
 bookReader:async()=>structuredClone(a.books),...opts});
 return {source,blocks,calls};
}
test('REST adapter decodes headers, paginated roots and aggregate children',async()=>{
 const x=fixtures(now),{source,calls}=makeSource(x.archives[0]);
 assert.equal((await source.tip()).height,106);
 const b=await source.block(104);assert.equal(b.complete,true);assert.equal(b.transactions.length,2);assert.equal(b.transactions[1].innerIndex,1);
 assert(calls.some(c=>c.url.includes('&id=')));assert(calls.every(c=>c.method==='GET'&&c.redirect==='error'));
});
test('full dual REST fixture to index to cache, no live request',async()=>{
 const x=fixtures(now),ss=x.archives.map(a=>makeSource(a).source);
 let r=await runCycle({config:x.config,sources:ss,state:emptyState(validateConfig(x.config)),now});
 r=await runCycle({config:x.config,sources:ss,state:r.state,now});
 assert.equal(r.status,'READY_FIXTURE');assert.equal(r.snapshot.summary.XPX_USDT.quote_volume,'0.132');
 const res=await workerFetch(new Request('https://worker.invalid/summary'),{MARKET_SNAPSHOT_TESTNET:{get:async()=>makeEnvelope(r.snapshot,now)}},{now});
 assert.equal(res.status,200);assert.equal((await res.json())[0].base_volume,'1300');
});
test('count mismatch and wrong network fail closed',async()=>{
 let x=fixtures(now),z=makeSource(x.archives[0]);z.blocks.get(101).header.meta.numTransactions=2;await assert.rejects(z.source.block(101),/count mismatch/);
 z=makeSource(x.archives[0]);z.blocks.get(101).header.block.version=(184<<24);await assert.rejects(z.source.block(101),/network/);
});
test('wrong genesis hash rejected',async()=>{const x=fixtures(now),z=makeSource(x.archives[0]);z.blocks.get(1).header.meta.generationHash=fakeHash('A');await assert.rejects(z.source.tip(),/generation hash/);});
test('missing aggregate child rejected using declared count',async()=>{let x=fixtures(now),z=makeSource(x.archives[0]);z.blocks.get(104).roots[0].transaction.transactions.pop();await assert.rejects(z.source.block(104),/count mismatch/);});
test('root-count-only aggregates blocked',async()=>{let x=fixtures(now),z=makeSource(x.archives[0],{countMode:'roots'});await assert.rejects(z.source.block(104),/Aggregate completeness/);});
test('wrong aggregate identity rejected',async()=>{let x=fixtures(now),z=makeSource(x.archives[0]);z.blocks.get(104).roots[0].transaction.transactions[0].meta.aggregateHash=fakeHash('A');await assert.rejects(z.source.block(104),/identity mismatch/);});
test('explicit terminal page required; pagination bound fail closed',async()=>{let x=fixtures(now),z=makeSource(x.archives[0],{maxPages:1});await assert.rejects(z.source.block(101),/pagination budget/);});
test('missing root index rejected',async()=>{let x=fixtures(now),z=makeSource(x.archives[0]);z.blocks.get(101).roots[0].meta.index=1;await assert.rejects(z.source.block(101),/Missing canonical root/);});
test('bounded read budget, URL and path validation',async()=>{
 const x=fixtures(now),z=makeSource(x.archives[0],{maxRequests:1});await assert.rejects(z.source.tip(),/budget/);
 await assert.rejects(z.source.get('/transactions'),/Unsupported/);
 assert.throws(()=>makeSource({...x.archives[0],sourceUrl:'http://archive-a.invalid'}),/HTTPS/);
 assert.throws(()=>makeSource(x.archives[0],{fetchFn:undefined}),/transport/);
});
test('timeout even if injected transport ignores abort',async()=>{const x=fixtures(now),z=makeSource(x.archives[0],{timeoutMs:15,fetchFn:()=>new Promise(()=>{})});await assert.rejects(z.source.tip(),/timeout/);});
test('HTTP error and oversized streamed response rejected',async()=>{const x=fixtures(now);let z=makeSource(x.archives[0],{fetchFn:async()=>new Response('error',{status:503})});await assert.rejects(z.source.tip(),/REST request failed/);z=makeSource(x.archives[0],{maxBytes:1024,fetchFn:async()=>new Response('x'.repeat(2048))});await assert.rejects(z.source.tip(),/too large/);});
test('worker cache miss and mutation fail closed',async()=>{let reads=0,env={MARKET_SNAPSHOT_TESTNET:{get:async()=>{reads++;return null}}};assert.equal((await workerFetch(new Request('https://worker.invalid/summary'),env,{now})).status,503);assert.equal((await workerFetch(new Request('https://worker.invalid/summary',{method:'POST'}),env,{now})).status,405);assert.equal(reads,1);});
test('worker rejects stale, corrupt or Mainnet snapshot',async()=>{
 const x=fixtures(now),ss=sourcesOf(x);let r=await runCycle({config:x.config,sources:ss,state:emptyState(validateConfig(x.config)),now});r=await runCycle({config:x.config,sources:ss,state:r.state,now});
 const request=new Request('https://worker.invalid/summary');
 const run=(raw,t=now)=>workerFetch(request,{MARKET_SNAPSHOT_TESTNET:{get:async()=>raw}},{now:t});
 const envelope=await makeEnvelope(r.snapshot,now);
 assert.equal((await run(envelope,now+120000)).status,503);
 assert.equal((await run('{bad')).status,503);
 await assert.rejects(makeEnvelope({...r.snapshot,network:'mainnet'},now),/Invalid/);
 const altered=JSON.parse(envelope);altered.payload=altered.payload.replace('1300','9999');assert.equal((await run(JSON.stringify(altered))).status,503);
});
test('block header change mid-pagination refuses checkpoint',async()=>{
 const x=fixtures(now),a=x.archives[0],z=makeSource(a),original=z.source.fetchFn;let headers=0;
 z.source.fetchFn=async(url,init)=>{if(new URL(url).pathname==='/block/101'&&++headers===2)z.blocks.get(101).header.meta.hash=fakeHash('B');return original(url,init)};
 await assert.rejects(z.source.block(101),/changed during paging/);
});
test('repeated pagination cursor cannot silently skip data',async()=>{
 const x=fixtures(now),z=makeSource(x.archives[0]),original=z.source.fetchFn;
 z.source.fetchFn=async(url,init)=>original(url.replace(/&id=[0-9a-f]{24}$/,''),init);
 await assert.rejects(z.source.block(101),/Nonadvancing/);
});
test('missing confirmed book provider refuses publishing',async()=>{let x=fixtures(now),z=makeSource(x.archives[0],{bookReader:undefined});await assert.rejects(z.source.orderbooks(105),/not implemented/);});
