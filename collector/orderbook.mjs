/** Latest-state book diagnostics. Never claims historical state proof or production publication. */
import {u64} from './decoder.mjs';
import {assert,isInt,isHash,digest,hostname,pinsFor} from './source.mjs';
const SCALE=10n**24n,U64=(1n<<64n)-1n;
const PAIRS=['XPX_USDT','XPX_BNB'];
const format=(n,d)=>{const s=10n**BigInt(d),f=(n%s).toString().padStart(d,'0').replace(/0+$/,'');return (n/s).toString()+(f?'.'+f:'')};
const mosaic=v=>u64(v).toString(16).padStart(16,'0').toUpperCase();
const positive=v=>{const n=u64(v);assert(n>0n,'Nonpositive offer');return n};
const owner=v=>{assert(isHash(v)&&!/^0+$/.test(v),'Invalid offer owner');return v.toUpperCase()};
const div=(a,b,ceil)=>ceil?(a+b-1n)/b:a/b;
export function normalizeBookSide(raw,{asset,side,height,network,maxRows=1000}){
 const pins=pinsFor(network);assert(['USDT','BNB'].includes(asset)&&['sell','buy'].includes(side)&&isInt(height,1)&&isInt(maxRows,1,10000),'Invalid book parameters');
 assert(Array.isArray(raw)&&raw.length<=maxRows,'Invalid book response or row budget');
 const type=side==='sell'?0:1,seen=new Set(),rows=[];
 for(const x of raw){
  const key=owner(x?.owner);
  assert(!seen.has(key),'Duplicate offer owner');seen.add(key);
  assert(mosaic(x.mosaicId)===pins.assets[asset]&&x.type===type,'Wrong offer mosaic or side');
  const amount=u64(x.amount),initial=positive(x.initialAmount),cost=positive(x.initialCost),deadline=u64(x.deadline);
  assert(amount<=initial,'Invalid amount remaining');
  // Return unknown instead of quietly dropping stale rows in a purported current snapshot.
  assert(amount>0n&&deadline>BigInt(height),'Expired or exhausted offer in current snapshot');
  const exact=div(cost*amount,initial,type===0);
  // Protocol reference uses binary64; exact rational interpretation is allowed only on agreement.
  const fp=type===0?Math.ceil(Number(cost)*Number(amount)/Number(initial)):Math.floor(Number(cost)*Number(amount)/Number(initial));
  assert(Number.isSafeInteger(fp)&&fp>=0&&BigInt(fp)===exact&&exact<=U64,'Book rounding not corroborated');
  let residual=null,base=exact;
  if(type===1){residual=u64(x.residualCost);assert(residual<=cost,'Invalid residual cost');if(residual<base)base=residual}
  else assert(x.residualCost===undefined,'Unexpected bid residual schema');
  // Dust rows have no executable XPX depth; refuse rather than imply completeness.
  assert(base>0n,'Zero executable depth');
  const price=div(initial*SCALE,cost,type===1);assert(price>0n,'Price below output precision');
  rows.push({owner:key,amount:amount.toString(),initial:initial.toString(),cost:cost.toString(),deadline:deadline.toString(),residual:residual?.toString()??null,depth:base.toString(),price:price.toString()});
 }
 return rows.sort((a,b)=>a.owner.localeCompare(b.owner));
}
function ladder(rows,ask){
 const by=new Map();
 for(const r of rows){const p=BigInt(r.price);by.set(p,(by.get(p)??0n)+BigInt(r.depth))}
 return [...by].sort((a,b)=>a[0]===b[0]?0:(a[0]<b[0]?-1:1)*(ask?1:-1)).map(([p,q])=>[format(p,24),format(q,6)]);
}
function tipIdentity(t){assert(t&&isInt(t.height,1)&&isInt(t.timestampMs,1)&&isHash(t.hash)&&isHash(t.nodeKey),'Invalid tip observation');return {height:t.height,hash:t.hash.toUpperCase(),timestampMs:t.timestampMs,nodeKey:t.nodeKey.toUpperCase()}}
function common(t){return {height:t.height,hash:t.hash,timestampMs:t.timestampMs}}
/** One sample. Both sources must observe the same unchanged tip before/after all sides.
 * This is corroborated latest-state evidence, not cryptographic or historical book anchoring. */
export async function collectBookDiagnostics({sources,network,now=Date.now(),maxAgeMs=120000,maxRows=1000,tradeAnchor=null,maxBookLeadBlocks=16}){
 try{
  const pins=pinsFor(network);
  assert(Array.isArray(sources)&&sources.length===2&&hostname(sources[0].url)!==hostname(sources[1].url),'Two hostnames required');
  assert(isInt(now,1)&&isInt(maxAgeMs,1,600000)&&isInt(maxRows,1,10000)&&isInt(maxBookLeadBlocks,0,64),'Invalid book bounds');
  for(const s of sources)assert(s.pins?.network===pins.network&&s.pins.genesis===pins.genesis,'Wrong source network');
  // The concrete transport validates genesis within tip() and all asset pins in validateAssets().
  await Promise.all(sources.map(s=>s.validateAssets()));
  const pre=(await Promise.all(sources.map(s=>s.tip()))).map(tipIdentity);
  assert(pre[0].nodeKey!==pre[1].nodeKey,'Same node identity');
  assert(pre.every(t=>t.timestampMs<=now&&now-t.timestampMs<=maxAgeMs),'Stale or future book tip');
  assert(digest(common(pre[0]))===digest(common(pre[1])),'Book sources not at same tip');
  let linkedTradeAnchor=null;
  if(tradeAnchor!==null){
   assert(tradeAnchor.network===network&&isInt(tradeAnchor.height,1)&&isHash(tradeAnchor.hash)&&isInt(tradeAnchor.timestampMs,1),'Invalid trade anchor');
   assert(pre[0].height>=tradeAnchor.height&&pre[0].height-tradeAnchor.height<=maxBookLeadBlocks,'Trade anchor too far behind book');
   const paths=await Promise.all(sources.map(async(s,i)=>{
    const seq=[];let prev=null;
    for(let h=tradeAnchor.height;h<=pre[i].height;h++){
     const x=await s.header(h);assert(x.height===h&&isHash(x.hash)&&isInt(x.timestampMs,1)&&x.timestampMs<=now,'Invalid linked book header');
     if(!prev)assert(x.hash.toUpperCase()===tradeAnchor.hash.toUpperCase()&&x.timestampMs===tradeAnchor.timestampMs,'Trade anchor mismatch');
     else assert(x.parentHash===prev.hash&&x.timestampMs>=prev.timestampMs,'Book header discontinuity');
     seq.push(x);prev=x;
    }
    assert(prev.hash.toUpperCase()===pre[i].hash&&prev.timestampMs===pre[i].timestampMs,'Book tip anchor mismatch');return seq;
   }));
   assert(digest(paths[0])===digest(paths[1]),'Independent book header path disagreement');
   linkedTradeAnchor={height:tradeAnchor.height,hash:tradeAnchor.hash.toUpperCase(),timestampMs:tradeAnchor.timestampMs};
  }
  const raw=await Promise.all(sources.map(async(s,i)=>{
   const pairs={};
   // Sequential per-host reads, bounded by the adapter's cycle budget.
   for(const asset of ['USDT','BNB']){
    const sides={};
    for(const side of ['sell','buy'])sides[side]=normalizeBookSide(await s.bookSide(asset,side),{asset,side,height:pre[i].height,network,maxRows});
    pairs['XPX_'+asset]=sides;
   }
   return pairs;
  }));
  const post=(await Promise.all(sources.map(s=>s.tip()))).map(tipIdentity);
  assert(post.every((t,i)=>digest(t)===digest(pre[i])),'Book tip changed during read');
  assert(digest(raw[0])===digest(raw[1]),'Independent book disagreement');
  const pairs={};
  for(const name of PAIRS){const b=ladder(raw[0][name].sell,false),a=ladder(raw[0][name].buy,true);pairs[name]={bids:b,asks:a,bid:b[0]?.[0]??null,ask:a[0]?.[0]??null}}
  return {status:'CORROBORATED_LATEST_BOOK_DIAGNOSTIC',network,bookHeight:pre[0].height,bookBlockHash:pre[0].hash,bookTipTimestampMs:pre[0].timestampMs,observedAtMs:now,sourceHostnames:sources.map(s=>hostname(s.url)).sort(),sourceNodeKeys:pre.map(t=>t.nodeKey).sort(),linkedTradeAnchor,rawDigest:digest(raw[0]),pairs,publicationAllowed:false,historicalStateVerified:false};
 }catch(e){return {status:'BOOK_UNAVAILABLE',network,reason:String(e.message||e),pairs:null,publicationAllowed:false,historicalStateVerified:false}}
}
/** Join two different windows explicitly. No production trust or API mapping. */
export function combineLocalDiagnostics({trade,book,now=Date.now(),maxAgeMs=120000,maxBookLeadBlocks=16}){
 try{
  assert(isInt(now,1)&&isInt(maxAgeMs,1,600000)&&isInt(maxBookLeadBlocks,0,64),'Invalid join bounds');
  assert(trade?.status==='DIAGNOSTIC_WINDOW_READY'&&trade.publicationAllowed===false&&trade.metrics&&isInt(trade.verifiedHeight,1)&&isHash(trade.verifiedBlockHash)&&isInt(trade.verifiedTimeMs,1)&&isInt(trade.coverageStartMs)&&trade.coverageStartMs<=trade.verifiedTimeMs-86400000,'No complete trade window');
  assert(book?.status==='CORROBORATED_LATEST_BOOK_DIAGNOSTIC'&&book.publicationAllowed===false&&book.pairs&&isInt(book.bookHeight,1)&&isHash(book.bookBlockHash)&&isInt(book.bookTipTimestampMs,1),'No corroborated latest book');
  assert(trade.network===book.network,'Network mismatch');pinsFor(trade.network);
  assert([trade.verifiedTimeMs,book.bookTipTimestampMs,trade.observedAtMs,book.observedAtMs].every(t=>isInt(t,1)&&t<=now&&now-t<=maxAgeMs),'Stale diagnostic');
  assert(book.bookHeight>=trade.verifiedHeight&&book.bookHeight-trade.verifiedHeight<=maxBookLeadBlocks&&book.bookTipTimestampMs>=trade.verifiedTimeMs,'Incompatible checkpoints');
  if(book.bookHeight===trade.verifiedHeight)assert(book.bookBlockHash===trade.verifiedBlockHash,'Same-height hash disagreement');
  else assert(book.linkedTradeAnchor?.height===trade.verifiedHeight&&book.linkedTradeAnchor.hash===trade.verifiedBlockHash&&book.linkedTradeAnchor.timestampMs===trade.verifiedTimeMs,'Book tip not linked to trade checkpoint');
  assert(Object.keys(trade.metrics).length===2&&Object.keys(book.pairs).length===2&&PAIRS.every(p=>trade.metrics[p]&&book.pairs[p]),'Missing market');
  // Trade coverage and quote snapshot have different temporal meanings.
  const pairs=Object.fromEntries(PAIRS.map(p=>[p,{...trade.metrics[p],...book.pairs[p]}]));
  return {status:'LOCAL_DIAGNOSTIC_ONLY',network:trade.network,tradeWindowEndMs:trade.verifiedTimeMs,tradeCheckpointHeight:trade.verifiedHeight,tradeCheckpointHash:trade.verifiedBlockHash,bookTipMs:book.bookTipTimestampMs,bookHeight:book.bookHeight,bookHash:book.bookBlockHash,observedAtMs:now,pairs,publicationAllowed:false,historicalStateVerified:false};
 }catch(e){return {status:'DIAGNOSTIC_UNAVAILABLE',reason:String(e.message||e),pairs:null,publicationAllowed:false}}
}
