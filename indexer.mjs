/** Option B offline reference indexer; never contacts an RPC or the DEX. */
import {createHash} from 'node:crypto';
import {buildSnapshot} from './market-data.mjs';
const DAY=86400000, MAX_UINT64=(1n<<64n)-1n;
const check=(v,m)=>{if(!v)throw new Error(m)};
const int=(v,min=0)=>Number.isSafeInteger(v)&&v>=min;
const hex=(v,n)=>typeof v==='string'&&new RegExp('^[0-9A-Fa-f]{'+n+'}$').test(v);
const hash=v=>{check(hex(v,64),'Invalid hash');return v.toUpperCase()};
const hjson=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const atom=(v)=>{
 let n;
 if(typeof v==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(v))n=BigInt(v);
 else if(Array.isArray(v)&&v.length===2&&v.every(x=>int(x)&&x<=0xffffffff))n=BigInt(v[0])+(BigInt(v[1])<<32n);
 else throw new Error('Invalid uint64');
 check(n<=MAX_UINT64,'uint64 overflow');return n;
};
const mosaic=v=>typeof v==='string'&&hex(v,16)?v.toUpperCase():atom(v).toString(16).padStart(16,'0').toUpperCase();
const decimal=n=>{const whole=n/1000000n, frac=(n%1000000n).toString().padStart(6,'0').replace(/0+$/,'');return whole.toString()+(frac?'.'+frac:'')};
const PAIRS=['XPX_USDT','XPX_BNB'];
export function validateConfig(c){
 check(c?.mode==='offline_fixture'&&c.network==='testnet2'&&c.networkType===168,'Only explicit Testnet 2 offline fixtures supported');
 check(hex(c.generationHash,64)&&int(c.anchorHeight,1)&&hex(c.anchorParentHash,64),'Invalid pinned chain anchor');
 check(int(c.minConfirmations,2)&&c.minConfirmations<=1000&&int(c.maxBlocksPerCycle,1)&&c.maxBlocksPerCycle<=5000,'Invalid bounds');
 check(int(c.maxReorgDepth,1)&&c.maxReorgDepth<=5000&&int(c.maxTipAgeMs,1)&&c.maxTipAgeMs<=600000,'Invalid reorg or freshness bound');
 check(int(c.maxTipDivergence)&&c.maxTipDivergence<=1000&&int(c.maxSnapshotAgeMs,1)&&c.maxSnapshotAgeMs<=600000,'Invalid tip or snapshot tolerance');
 check(c.assets&&['XPX','USDT','BNB'].every(k=>hex(c.assets[k],16))&&new Set(Object.values(c.assets).map(v=>v.toUpperCase())).size===3,'Invalid asset pins');
 return {...c,generationHash:c.generationHash.toUpperCase(),anchorParentHash:c.anchorParentHash.toUpperCase(),assets:Object.fromEntries(Object.entries(c.assets).map(([k,v])=>[k,v.toUpperCase()]))};
}
export function normalizeBlock(raw,c){
 check(raw&&int(raw.height,1)&&int(raw.timestampMs)&&raw.complete===true&&Array.isArray(raw.transactions),'Incomplete normalized block');
 check(raw.transactions.length<=100000,'Block transaction bound exceeded');
 const block={height:raw.height,hash:hash(raw.hash),parentHash:hash(raw.parentHash),timestampMs:raw.timestampMs,transactions:[]};
 const positions=new Set(), ids=new Set(), rootByPos=new Map(), posByRoot=new Map(), kinds=new Map();
 for(const t of raw.transactions){
  check(t&&int(t.transactionIndex)&&int(t.type,1)&&t.confirmed===true,'Incomplete transaction');
  const inner=t.innerIndex===null?-1:t.innerIndex;
  check(inner===-1||int(inner),'Invalid inner ordinal');
  const root=hash(t.rootHash);
  const position=t.transactionIndex+':'+inner, identity=root+':'+inner;
  check(!positions.has(position)&&!ids.has(identity),'Duplicate canonical transaction identity/position');
  positions.add(position); ids.add(identity);
  check(!rootByPos.has(t.transactionIndex)||rootByPos.get(t.transactionIndex)===root,'Conflicting root at block transaction index');
  check(!posByRoot.has(root)||posByRoot.get(root)===t.transactionIndex,'Conflicting block index for root');
  check(!kinds.has(root)||kinds.get(root)===(inner===-1?'standalone':'embedded'),'Mixed standalone and embedded root');
  rootByPos.set(t.transactionIndex,root);posByRoot.set(root,t.transactionIndex);kinds.set(root,inner===-1?'standalone':'embedded');
  const tx={rootHash:root,transactionIndex:t.transactionIndex,innerIndex:inner,type:t.type,offers:[]};
  if(t.type===16989){
   check(Array.isArray(t.offers)&&t.offers.length>0&&t.offers.length<=256,'Incomplete executed offers');
   for(const o of t.offers){
    const type=o.type;
    check(type===0||type===1,'Unknown exchange offer side');
    const base=atom(o.cost),quote=atom(o.mosaicAmount);
    check(base>0n&&quote>0n,'Nonpositive fill');
    tx.offers.push({mosaicId:mosaic(o.mosaicId),cost:base.toString(),mosaicAmount:quote.toString(),type});
   }
  }
  block.transactions.push(tx);
 }
 block.transactions.sort((a,b)=>a.transactionIndex-b.transactionIndex||a.innerIndex-b.innerIndex);
 return block;
}
export function extractFills(block,c){
 const fills=[];
 // Identity derives from root transaction hash + inner ordinal + offer ordinal.
 // The snapshot uses the root hash plus a bounded composite fill ordinal.
 for(const t of block.transactions){
  if(t.type!==16989)continue;
  for(let i=0;i<t.offers.length;i++){
   const o=t.offers[i],pair=o.mosaicId===c.assets.USDT?'XPX_USDT':o.mosaicId===c.assets.BNB?'XPX_BNB':null;
   if(!pair)continue;
   const executionId=t.rootHash+':'+t.innerIndex+':'+i;
   check(t.innerIndex<256,'Inner ordinal exceeds prototype bound');
   const compositeIndex=(t.innerIndex+1)*256+i;
   // v0.1 supports a 16-bit fill position; never truncate or alias distinct fills.
   check(compositeIndex<=65535,'Composite fill index overflow');
   fills.push({executionId,txHash:t.rootHash,pair,fillIndex:compositeIndex,transactionIndex:t.transactionIndex,blockHeight:block.height,timestampMs:block.timestampMs,baseAmount:decimal(BigInt(o.cost)),quoteAmount:decimal(BigInt(o.mosaicAmount)),side:o.type===1?'buy':'sell',confirmed:true,finalityVerified:true});
  }
 }
 return fills;
}
function sourceHost(s){let u;try{u=new URL(s.url)}catch{throw new Error('Invalid source URL')};check(u.protocol==='https:'&&!u.username&&!u.password,'Invalid source identity');return u.hostname.toLowerCase().replace(/\.$/,'')}
export function emptyState(c){return {schemaVersion:2,configDigest:hjson(c),blocks:[]}}
function validateState(state,c){
 check(state?.schemaVersion===2&&state.configDigest===hjson(c)&&Array.isArray(state.blocks)&&state.blocks.length<=20000,'State/config mismatch or prototype storage limit');
 let last=null;
 for(const b of state.blocks){
  check(b.height===(last?last.height+1:c.anchorHeight)&&b.parentHash===(last?last.hash:c.anchorParentHash)&&(!last||b.timestampMs>=last.timestampMs),'Invalid stored chain continuity');
  last=b;
 }
}
async function agreement(sources,height,c){
 const rows=await Promise.all(sources.map(s=>s.block(height)));
 const blocks=rows.map(r=>normalizeBlock(r,c));
 check(blocks.every(b=>b.height===height),'Wrong requested block height');
 check(hjson(blocks[0])===hjson(blocks[1]),'Independent block disagreement');
 return blocks[0];
}
export async function runCycle({config,sources,state,now=Date.now()}){
 const c=validateConfig(config);validateState(state,c);
 check(int(now)&&Array.isArray(sources)&&sources.length===2&&sourceHost(sources[0])!==sourceHost(sources[1]),'Two distinct source hostnames required');
 const tips=await Promise.all(sources.map(s=>s.tip()));
 for(const t of tips){
  check(t.networkType===c.networkType&&hash(t.generationHash)===c.generationHash,'Wrong chain identity');
  check(int(t.height,1)&&int(t.timestampMs)&&t.timestampMs<=now&&now-t.timestampMs<=c.maxTipAgeMs,'Stale or future chain tip');
 }
 check(Math.abs(tips[0].height-tips[1].height)<=c.maxTipDivergence,'Tip disagreement');
 const target=Math.min(...tips.map(t=>t.height))-c.minConfirmations+1;
 check(target>=c.anchorHeight,'Not enough confirmations');
 const blocks=structuredClone(state.blocks);
 // Verify retained checkpoint against both sources before accepting new blocks.
 let rolledBack=0;
 while(blocks.length){
  const last=blocks.at(-1);
  check(last.height<=target,'Verified checkpoint ahead of finalized target');
  const canonical=await agreement(sources,last.height,c);
  if(hjson(last)===hjson(canonical))break;
  check(rolledBack<c.maxReorgDepth,'Reorg exceeds rollback bound');
  blocks.pop();rolledBack++;
 }
 const rootsSeen=new Set();
 const trackRoots=b=>{
  for(const root of new Set(b.transactions.map(t=>t.rootHash))){
   check(!rootsSeen.has(root),'Duplicate transaction root across blocks');
   rootsSeen.add(root);
  }
 };
 for(const b of blocks)trackRoots(b);
 let progressed=0;
 while(progressed<c.maxBlocksPerCycle){
  const last=blocks.at(-1),height=last?last.height+1:c.anchorHeight;
  if(height>target)break;
  const b=await agreement(sources,height,c);
  check(b.parentHash===(last?last.hash:c.anchorParentHash),'Parent discontinuity');
  check(b.timestampMs<=now&&(!last||b.timestampMs>=last.timestampMs),'Invalid chain timestamp order');
  check(blocks.length<20000,'Prototype storage limit; migrate to durable indexed database');
  trackRoots(b);blocks.push(b);progressed++;
 }
 const last=blocks.at(-1);
 const result={state:{schemaVersion:2,configDigest:hjson(c),blocks},target,verifiedHeight:last?.height??c.anchorHeight-1,progressed,rolledBack,snapshot:null,status:'CATCHING_UP'};
 if(!last||last.height!==target)return result;
 if(now-last.timestampMs>c.maxTipAgeMs||now-last.timestampMs>=c.maxSnapshotAgeMs){result.status='FINALIZED_TIP_STALE';return result;}
 // Publish an as-of-finalized-block window, NOT wall-clock coverage invented
 // beyond the last indexed block.
 if(blocks[0].timestampMs>last.timestampMs-DAY){result.status='INSUFFICIENT_HISTORY';return result;}
 const books=await Promise.all(sources.map(s=>s.orderbooks(target)));
 check(books.every(b=>b&&b.height===target&&hash(b.blockHash)===last.hash&&b.confirmedOnly===true),'Book not pinned to finalized checkpoint');
 check(hjson(books[0].pairs)===hjson(books[1].pairs),'Independent book disagreement');
 const trades=blocks.flatMap(b=>extractFills(b,c));
 result.snapshot=buildSnapshot({schemaVersion:1,network:'testnet2',fixture:true,asOfMs:last.timestampMs,
  coverageStartMs:blocks[0].timestampMs,coverageEndMs:last.timestampMs,complete:true,trades,
  books:books[0].pairs},{now,maxAgeMs:c.maxSnapshotAgeMs,allowFixture:true});
 result.snapshot.indexer={verifiedHeight:target,blockHash:last.hash,sourceCount:2,routePolicy:'direct-executed-legs-only; routed BNB_USDT not published'};
 result.status='READY_FIXTURE';
 return result;
}
