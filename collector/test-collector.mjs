import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {SiriusCollectorSource} from './source.mjs';
import {collectCycle,inspectCollector} from './collector.mjs';
import {u64,TESTNET2,captureHeader} from './decoder.mjs';
const folder=new URL('../docs/testnet2-reference/testnet2-fixtures/',import.meta.url);
const read=p=>JSON.parse(readFileSync(new URL(p,folder),'utf8'));
const B=9730365;
const headers=new Map([[1,read('blocks/block_1_genesis.json')],[9718271,read('blocks/block_9718271_multipage_exchange.json')],[B,read('blocks/block_9730365_standalone_and_two_hop.json')],[B+1,read('blocks/block_9730366_two_hop_trade.json')],[B+2,read('blocks/block_9730367_empty.json')]]);
const now=captureHeader(headers.get(B+2)).timestampMs+100;
const rootBuy=read('two-hop/bnb_usdt_buy_bnb_aggregate_full.json'),rootSell=read('two-hop/bnb_usdt_sell_bnb_aggregate_full.json'),standalone=read('trades/xpx_usdt_taker_sell_xpx_standalone.json');
const aggMap=new Map([rootBuy,rootSell].map(r=>[r.meta.hash,r]));
const flat=r=>{const x=structuredClone(r);delete x.transaction.transactions;return [x,...r.transaction.transactions]};
const rows=new Map([[B,[standalone,...flat(rootBuy)]],[B+1,flat(rootSell)],[B+2,[]]]);
const config={network:'testnet2',anchorHeight:B,anchorParentHash:captureHeader(headers.get(B)).parentHash,confirmations:2,maxBlocks:1,maxRollback:2,maxTipAgeMs:120000,maxTipLag:5};
const response=x=>new Response(JSON.stringify(x),{status:200,headers:{'content-type':'application/json'}});
function transport(which,transform=(p,x)=>x,trace=[]){
 return async (url,opt)=>{
  const u=new URL(url),p=u.pathname;assert.equal(u.hostname,which+'.invalid');assert.equal(opt.method,'GET');assert.equal(opt.redirect,'error');trace.push(p+u.search);let result;
  if(p==='/node/info')result={publicKey:(which==='one'?'A':'B').repeat(64),networkIdentifier:223};
  else if(p==='/chain/height')result={height:[B+2,0]};
  else if(p.startsWith('/block/'))result=headers.get(Number(p.split('/').at(-1)));
  else if(p.startsWith('/mosaic/')){const a=p.split('/').at(-1),s=Object.keys(TESTNET2.assets).find(k=>TESTNET2.assets[k]===a);result=read('metadata/testnet2_mosaic_'+s.toLowerCase()+'_'+a+'.json')}
  else if(p==='/transactions/confirmed'){
   const h=Number(u.searchParams.get('height')),page=Number(u.searchParams.get('pageNumber')),size=Number(u.searchParams.get('pageSize'));
   if(h===9718271){assert.equal(size,10);result=read('pagination/block_9718271_embedded_multipage_page'+page+'.json')}
   else {const v=rows.get(h);assert.ok(v);result={data:v.slice((page-1)*size,page*size),pagination:{pageNumber:page,pageSize:size,totalPages:Math.ceil(v.length/size),totalEntries:v.length}}}
  }else if(p.startsWith('/transactions/confirmed/'))result=aggMap.get(p.split('/').at(-1));
  assert.ok(result,'Fixture not available: '+p);return response(transform(p,structuredClone(result)));
 };
}
function src(which,transform,opts={},trace=[]){return new SiriusCollectorSource({url:'https://'+which+'.invalid',network:'testnet2',fetchFn:transport(which,transform,trace),...opts})}
const pair=(transform,opts)=>[src('one',undefined,opts),src('two',transform,opts)];
async function using(fn){const dir=mkdtempSync(join(tmpdir(),'sirius-cmc-'));try{await fn(dir)}finally{rmSync(dir,{recursive:true,force:true})}}
test('real root and full aggregate bytes reconcile; candidate routes separate',async()=>{
 const s=src('one'),b=await s.block(B);
 assert.equal(b.rootCount,2);assert.equal(b.decoded[0].legs[0].baseAtomic,'10000000');assert.equal(b.decoded[1].route.quoteAtomic,'6028968');assert.equal(b.decoded[1].legs.length,4);
 const sell=await s.block(B+1);assert.equal(sell.decoded[0].route.baseAtomic,'424');
});
test('all four authentic pages are fetched; absent full roots refuse instead of storing partial aggregate',async()=>{
 const trace=[],s=src('one',undefined,{pageSize:10},trace);
 await assert.rejects(()=>s.block(9718271),/Fixture not available/);
 assert.equal(trace.filter(x=>x.startsWith('/transactions/confirmed?')).length,4);
});
test('empty block structural validation',async()=>{const b=await src('one').block(B+2);assert.equal(b.rootCount,0);assert.deepEqual(b.decoded,[])});
test('atomic persistence across restart; sparse time window never claims coverage',()=>using(async dir=>{
 let r=await collectCycle({dir,config,sources:pair(),now});assert.equal(r.status,'CATCHING_UP');assert.equal(r.verifiedHeight,B);
 r=await collectCycle({dir,config,sources:pair(),now});assert.equal(r.status,'INSUFFICIENT_24H_HISTORY');assert.equal(r.verifiedHeight,B+1);assert.equal(r.metrics,null);
 const state=inspectCollector(dir);assert.deepEqual([state.blocks,state.roots,state.fills,state.routeCandidates,state.integrity],[2,3,11,2,'ok']);
 r=await collectCycle({dir,config,sources:pair(),now});assert.equal(r.added,0);assert.equal(inspectCollector(dir).fills,11);
}));
test('independent source disagreement retains prior checkpoint and withholds metrics',()=>using(async dir=>{
 await collectCycle({dir,config,sources:pair(),now});
 const transform=(p,x)=>{if(p==='/transactions/confirmed'&&x.data.some(r=>r.meta.height[0]===B+1)){x.data[1].transaction.offers[0].cost=[1,0]}return x};
 const r=await collectCycle({dir,config,sources:pair(transform),now});assert.equal(r.status,'DEGRADED');assert.equal(r.metrics,null);assert.equal(inspectCollector(dir).height,B);assert.equal(inspectCollector(dir).status,'DEGRADED');
}));
test('missing child cannot pass full aggregate reconciliation',async()=>{
 const s=src('one',(p,x)=>{if(p.endsWith(rootBuy.meta.hash))x.transaction.transactions.pop();return x});
 await assert.rejects(()=>s.block(B),/child count/);
});
test('wrong genesis or mosaic fails without blocks',()=>using(async dir=>{
 const r=await collectCycle({dir,config,sources:pair((p,x)=>{if(p==='/block/1')x.meta.generationHash='0'.repeat(64);return x}),now});assert.equal(r.status,'DEGRADED');assert.equal(inspectCollector(dir).blocks,0);
}));
test('same node public key refuses even with distinct hostnames',()=>using(async dir=>{
 const r=await collectCycle({dir,config,sources:pair((p,x)=>{if(p==='/node/info')x.publicKey='A'.repeat(64);return x}),now});assert.match(r.reason,/Same node/);assert.equal(inspectCollector(dir).blocks,0);
}));
test('stale tips refuse before scanning',()=>using(async dir=>{
 const r=await collectCycle({dir,config,sources:pair(),now:now+121000});assert.match(r.reason,/Stale/);assert.equal(inspectCollector(dir).blocks,0);
}));
test('bounded request budget stops cleanly',async()=>{
 await assert.rejects(()=>src('one',undefined,{maxRequests:1}).block(B),/budget/);
});
test('shuffled or duplicate page records refuse',async()=>{
 const s=src('one',(p,x)=>{if(p==='/transactions/confirmed'&&x.data.length)x.data[0]=x.data[1];return x});
 await assert.rejects(()=>s.block(B),/Duplicate/);
});
test('wrong stored anchor fails closed without advancing',()=>using(async dir=>{
 const r=await collectCycle({dir,config:{...config,anchorParentHash:'0'.repeat(64)},sources:pair(),now});assert.match(r.reason,/Parent/);assert.equal(inspectCollector(dir).blocks,0);
}));
test('same hostname different port refuses',()=>using(async dir=>{
 const one=src('one'),two=src('two');two.url='https://one.invalid:8888';
 await assert.rejects(()=>collectCycle({dir,config,sources:[one,two],now}),/distinct/);
}));
test('transport times out and rejects oversized response',async()=>{
 const hung=new SiriusCollectorSource({url:'https://one.invalid',network:'testnet2',fetchFn:()=>new Promise(()=>{}),timeoutMs:10});
 await assert.rejects(()=>hung.tip(),/timeout/);
 const large=new SiriusCollectorSource({url:'https://one.invalid',network:'testnet2',fetchFn:async()=>new Response('x'.repeat(2048)),maxBytes:1024});
 await assert.rejects(()=>large.tip(),/large/);
});
// Synthetic integration chain only: no archived full-day history was supplied.
function simulated({fork=false,disagree=false}={}){
 const H=x=>x.toString(16).toUpperCase().padStart(64,'0');
 const t=1000000000, first=1000;
 const mk=(i,f)=>{const prev=i===0?H(999):H((f&&i>=2?2000:1000)+i-1),hash=H((f&&i>=1?2000:1000)+i);
  const height=first+i,time=t+(i===0?0:86400000+i*1000),root=H((f&&i>=1?3000:4000)+i);
  const legs=i===0?[]:[{id:root+':-1:0',rootHash:root,height,transactionIndex:0,innerIndex:-1,offerIndex:0,pair:'XPX_USDT',baseAtomic:'1000000',quoteAtomic:f&&i===1?'3000000':'2000000',side:'BUY'}];
  return {height,hash,parentHash:prev,timestampMs:time,rootCount:1,rootHashes:[root],contentHash:H((f&&i>=1?5000:6000)+i),decoded:[{rootHash:root,height,rootIndex:0,legs,route:null,routeStatus:'NOT_ROUTED'}]};
 };
 const make=(key,f)=>({url:'https://'+key+'.invalid',pins:TESTNET2,
  async tip(){return {...(await this.header(1003)),nodeKey:H(key==='a'?100:101)}},
  async header(h){const b=mk(h-first,f);const {height,hash,parentHash,timestampMs,rootCount}=b;return {height,hash,parentHash,timestampMs,rootCount}},
  async block(h){return mk(h-first,f)},async validateAssets(){}});
 return {sources:[make('a',fork),make('b',disagree?!fork:fork)],config:{...config,anchorHeight:1000,anchorParentHash:H(999),maxBlocks:3},now:t+86400000+3500};
}
test('synthetic complete 24h diagnostic stats and fork rollback without double-counting',()=>using(async dir=>{
 let s=simulated(),r=await collectCycle({dir,...s});assert.equal(r.status,'DIAGNOSTIC_WINDOW_READY',JSON.stringify(r));assert.equal(r.metrics.XPX_USDT.baseVolume,'2');assert.equal(r.metrics.XPX_USDT.quoteVolume,'4');assert.equal(r.publicationAllowed,false);
 s=simulated({fork:true});r=await collectCycle({dir,...s});assert.equal(r.status,'DIAGNOSTIC_WINDOW_READY',JSON.stringify(r));assert.equal(r.rolledBack,2);assert.equal(r.metrics.XPX_USDT.baseVolume,'2');assert.equal(r.metrics.XPX_USDT.quoteVolume,'5');
 assert.equal(inspectCollector(dir).fills,2);
}));
test('rollback bound retains old verified checkpoint',()=>using(async dir=>{
 let s=simulated();await collectCycle({dir,...s});
 s=simulated({fork:true});s.config.maxRollback=1;
 const r=await collectCycle({dir,...s});assert.match(r.reason,/rollback bound/);assert.equal(inspectCollector(dir).height,1002);assert.equal(inspectCollector(dir).fills,2);
}));
test('mainnet metadata pin decoder works on explicitly simulated version and mosaic',async()=>{
 const {MAINNET_METADATA,decodeCapturedRoot}=await import('./decoder.mjs');
 const row=structuredClone(standalone),m=BigInt('0x'+MAINNET_METADATA.assets.USDT);
 row.transaction.version=0xB8000002;row.transaction.offers[0].mosaicId=[Number(m&0xffffffffn),Number(m>>32n)];
 const r=decodeCapturedRoot(row,MAINNET_METADATA);assert.equal(r.legs[0].pair,'XPX_USDT');assert.equal(r.publicationAllowed,false);
 assert.throws(()=>decodeCapturedRoot(row,TESTNET2));
});
test('claimed height without linked confirmation header refuses',()=>using(async dir=>{
 const r=await collectCycle({dir,config,sources:pair((p,x)=>{if(p==='/block/'+(B+2))x.block.previousBlockHash='0'.repeat(64);return x}),now});assert.match(r.reason,/Confirmation header discontinuity/);assert.equal(inspectCollector(dir).blocks,0);
}));
test('durable high-water survives reopen and rejects a common lagging tip',()=>using(async dir=>{
 let s=simulated();s.config.maxTipLag=0;await collectCycle({dir,...s});assert.equal(inspectCollector(dir).highWater,'1003');
 s=simulated();s.config.maxTipLag=0;
 for(const provider of s.sources){const h=await provider.header(1002),t=await provider.tip();provider.tip=async()=>({...h,nodeKey:t.nodeKey})}
 const r=await collectCycle({dir,...s});assert.match(r.reason,/Below durable high-water/);assert.equal(inspectCollector(dir).height,1002);
}));
