import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SdkFixtureRestSource} from './sdk-fixture-source.mjs';
import {verifyFixtureAssetMetadata,planFixtureWake} from './sdk-evidence.mjs';
import {MAINNET_REFERENCE as P} from './mainnet-pins.mjs';
import {fixtures} from './fixtures.mjs';
import {runCycle,emptyState,validateConfig,extractFills,normalizeBlock} from './indexer.mjs';
const now=1800000000000, H=n=>n.toString(16).padStart(64,'0'), I=n=>n.toString(16).padStart(24,'0');
const version=168*2**24+1;
function source(archive,{mutate=()=>{},countMode='roots_plus_inner',maxPages=100,...opts}={}){
 const blocks=new Map();
 for(const b of archive.blocks){
  const groups=new Map();
  for(const t of b.transactions){if(!groups.has(t.transactionIndex))groups.set(t.transactionIndex,[]);groups.get(t.transactionIndex).push(t)}
  const roots=[];let total=0;
  for(const [index,list] of groups){
   const t=list[0],rootId=I(index+1);
   const meta={id:rootId,index,hash:t.rootHash,height:String(b.height)};
   if(t.innerIndex===null){roots.push({meta,transaction:{type:t.type,version,offers:t.offers}});total++;}
   else{
    roots.push({meta,transaction:{type:0x4341,version,transactions:list.map(t=>({meta:{index:t.innerIndex,aggregateHash:t.rootHash,aggregateId:rootId,height:String(b.height)},transaction:{type:t.type,version,offers:t.offers}}))}});
    total+=1+list.length;
   }
  }
  blocks.set(b.height,{header:{meta:{hash:b.hash,numTransactions:total},block:{height:String(b.height),version,timestamp:String(b.timestampMs),previousBlockHash:b.parentHash}},roots});
 }
 blocks.set(1,{header:{meta:{hash:H(1),generationHash:archive.tip.generationHash,numTransactions:0},block:{height:'1',version,timestamp:'0',previousBlockHash:H(0)}},roots:[]});
 const calls=[];
 const transport=async(url,init)=>{
  const u=new URL(url);assert(u.hostname.endsWith('.invalid'));assert.equal(init.method,'GET');assert.equal(init.redirect,'error');calls.push(u.href);
  if(u.pathname==='/chain/height')return Response.json({height:String(archive.tip.height)});
  const m=/^\/block\/(\d+)(\/transactions)?$/.exec(u.pathname);
  assert(m);const height=Number(m[1]),b=blocks.get(height);assert(b);
  if(!m[2])return Response.json(structuredClone(b.header));
  assert.equal(u.searchParams.get('embedded'),'false');
  const pageNumber=Number(u.searchParams.get('pageNumber')),pageSize=Number(u.searchParams.get('pageSize'));
  const envelope={data:b.roots.slice((pageNumber-1)*pageSize,pageNumber*pageSize),pagination:{pageSize,pageNumber,totalEntries:b.roots.length,totalPages:Math.ceil(b.roots.length/pageSize)}};
  const copy=structuredClone(envelope);mutate(copy,pageNumber,height);return Response.json(copy);
 };
 const s=new SdkFixtureRestSource({url:archive.sourceUrl,networkType:168,generationHash:archive.tip.generationHash,epochMs:0,pageSize:10,countMode,maxPages,fetchFn:transport,bookReader:async()=>structuredClone(archive.books),...opts});
 return {s,blocks,calls};
}
function multi(opts={}){
 const x=fixtures(now),z=source(x.archives[0],opts),b=z.blocks.get(101);
 b.roots=Array.from({length:11},(_,i)=>({meta:{id:I(i+1),index:i,hash:H(i+200),height:'101'},transaction:{version,type:0x4154}}));
 b.header.meta.numTransactions=11;return z;
}
test('SDK envelope reads all 11 roots across two pages',async()=>{const z=multi();const b=await z.s.block(101);assert.equal(b.transactions.length,11);assert.equal(b.complete,true);assert(z.calls.some(u=>u.includes('pageNumber=2')));assert(!z.calls.some(u=>u.includes('pageNumber=3')))});
test('SDK page totals cannot change',async()=>{const z=multi({mutate:(p,n)=>{if(n===2){p.pagination.totalEntries=10;p.pagination.totalPages=1;p.data=[]}}});await assert.rejects(z.s.block(101),/totals changed/)});
test('SDK missing row cannot create complete checkpoint',async()=>{const z=multi({mutate:(p,n)=>{if(n===2)p.data=[]}});await assert.rejects(z.s.block(101),/Incomplete SDK transaction page/)});
test('SDK duplicate root rejected across pages',async()=>{let first;const z=multi({mutate:(p,n)=>{if(n===1)first=p.data[0];if(n===2)p.data=[first]}});await assert.rejects(z.s.block(101),/Duplicate root/)});
test('SDK wrong page ordinal rejected',async()=>{const z=multi({mutate:(p,n)=>{if(n===2)p.pagination.pageNumber=1}});await assert.rejects(z.s.block(101),/pagination/)});
test('SDK page budget blocks incomplete scan',async()=>{const z=multi({maxPages:1});await assert.rejects(z.s.block(101),/budget/)});
test('SDK empty block recognized only with matching count',async()=>{const z=multi(),b=z.blocks.get(101);b.roots=[];b.header.meta.numTransactions=0;assert.deepEqual((await z.s.block(101)).transactions,[]);b.header.meta.numTransactions=1;await assert.rejects(z.s.block(101),/count mismatch/)});
test('both aggregate complete types and bonded types decode only complete confirmed blocks',async()=>{for(const t of [0x4141,0x4241,0x4341,0x4441]){const x=fixtures(now),z=source(x.archives[0]);z.blocks.get(104).roots[0].transaction.type=t;assert.equal((await z.s.block(104)).transactions.length,2)}});
test('root-only count does not establish aggregate completeness',async()=>{const z=source(fixtures(now).archives[0],{countMode:'roots'});z.blocks.get(104).header.meta.numTransactions=1;await assert.rejects(z.s.block(104),/Aggregate completeness/)});
test('SDK dual-source pagination integrates with existing coverage and market volumes',async()=>{const x=fixtures(now);const ss=x.archives.map(a=>source(a).s);let r=await runCycle({config:x.config,sources:ss,state:emptyState(validateConfig(x.config)),now});r=await runCycle({config:x.config,sources:ss,state:r.state,now});assert.equal(r.status,'READY_FIXTURE');assert.equal(r.snapshot.summary.XPX_USDT.quote_volume,'0.132');assert.equal(r.snapshot.summary.BNB_USDT,undefined)});
test('fixture SDK source refuses a real origin',()=>{const x=fixtures(now);assert.throws(()=>source({...x.archives[0],sourceUrl:'https://example.com'}),/Synthetic/)});
function assets(){return {fixture:true,assets:P.assets,divisibility:P.divisibility,responses:Object.values(P.assets).map(mosaicId=>({mosaic:{mosaicId,properties:[{value:[0,0]},{value:[6,0]}],supply:[123,0],owner:H(12)}}))}}
test('metadata verifies exact pinned assets and decimals; supply is not circulation',()=>{const r=verifyFixtureAssetMetadata(assets());assert.equal(r.assets.XPX.supplyAtomic,'123');assert.equal(r.supplyIsCirculating,false);assert.equal(r.productionVerified,false)});
test('metadata rejects wrong decimals and duplicate or foreign asset',()=>{for(const change of [z=>z.responses[0].mosaic.properties[1].value=[7,0],z=>z.responses[0].mosaic.mosaicId=P.assets.BNB,z=>z.responses[0].mosaic.mosaicId='0000000000000001',z=>delete z.responses[0].mosaic.properties[1]]){const z=assets();change(z);assert.throws(()=>verifyFixtureAssetMetadata(z))}});
test('metadata uses exact uint64 and refuses unsigned non-fixture claims',()=>{const z=assets();z.responses[0].mosaic.supply=[0xffffffff,0xffffffff];assert.equal(verifyFixtureAssetMetadata(z).assets.XPX.supplyAtomic,'18446744073709551615');z.responses[0].mosaic.supply='18446744073709551616';assert.throws(()=>verifyFixtureAssetMetadata(z),/overflow/);z.fixture=false;assert.throws(()=>verifyFixtureAssetMetadata(z),/fixture/)});
test('new-block hints coalesce and cannot advance coverage',()=>{const z={fixture:true,eventHeight:105,verifiedHeight:100,nowMs:20000,lastWakeMs:0};let r=planFixtureWake(z);assert.equal(r.wake,true);assert.equal(r.firstUnverifiedHeight,101);assert.equal(r.finalityVerified,false);assert.equal(r.mayAdvanceCursor,false);assert.equal(planFixtureWake({...z,lastWakeMs:10000}).wake,false);assert.equal(planFixtureWake({...z,eventHeight:100}).wake,false)});
test('ordinary trades, adds, cancels and transfers remain distinct',()=>{const x=fixtures(now),c=validateConfig(x.config),b={height:20,hash:H(10),parentHash:H(9),timestampMs:now,complete:true,transactions:[0x415D,0x425D,0x435D,0x4154].map((type,transactionIndex)=>({type,transactionIndex,innerIndex:null,rootHash:H(transactionIndex+100),confirmed:true,offers:[{type:1,mosaicId:c.assets.USDT,mosaicAmount:'2000000',cost:'10000000'}]}))};const f=extractFills(normalizeBlock(b,c),c);assert.equal(f.length,1);assert.equal(f[0].baseAmount,'10');assert.equal(f[0].quoteAmount,'2');assert.equal(f[0].side,'buy')});
test('SDK envelope persists through SQLite reopen and invalidates publication on incomplete refresh',async()=>{
 const {mkdtempSync,rmSync}=await import('node:fs');const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 const {runSqliteCycle,readSqliteSnapshot,inspectSqlite}=await import('./sqlite-indexer.mjs');
 const dir=mkdtempSync(join(tmpdir(),'sirius-sdk-offline-'));
 try{
  const x=fixtures(now),opts={dir,config:x.config,sources:x.archives.map(a=>source(a).s),now};
  const first=await runSqliteCycle(opts);assert.equal(first.verifiedHeight,102);
  const completed=await runSqliteCycle(opts);assert.equal(completed.status,'READY_FIXTURE');assert.equal(readSqliteSnapshot(dir,now).summary.XPX_USDT.base_volume,'1300');
  assert.equal(inspectSqlite(dir).fills,4);assert.equal(inspectSqlite(dir).integrity,'ok');
  const damaged=source(x.archives[1],{mutate:(p,n,h)=>{if(h===105)p.pagination.pageNumber=2}}).s;
  await assert.rejects(runSqliteCycle({...opts,sources:[source(x.archives[0]).s,damaged]}),/pagination/);
  assert.equal(inspectSqlite(dir).height,105);assert.equal(readSqliteSnapshot(dir,now),null);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
