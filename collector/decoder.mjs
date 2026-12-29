/** Authentic-capture decoder, offline only. Never marks finality, never publishes. */
const U64=(1n<<64n)-1n, EPOCH=1459468800000;
const assert=(ok,msg)=>{if(!ok)throw Error(msg)};
const integer=(n,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const hex=(s,n)=>typeof s==='string'&&new RegExp('^[0-9A-Fa-f]{'+n+'}$').test(s);
const hash=s=>{assert(hex(s,64),'Invalid hash');return s.toUpperCase()};
const id=s=>{assert(hex(s,24),'Invalid record id');return s.toUpperCase()};
export const TESTNET2=Object.freeze({network:168,genesis:'56D112C98F7A7E34D1AEDC4BD01BC06CA2276DD546A93E36690B785E82439CA9',assets:Object.freeze({XPX:'13BFC518E40549D7',USDT:'4430AEFEF7E15D0C',BNB:'3CC1D3CE7447B6F9'})});
export const MAINNET_METADATA=Object.freeze({network:184,genesis:'10540AD3A1BF46B1A05D8B1CF0252BC9FB2E0B53CFD748262B0CE341CEAFEB6B',assets:Object.freeze({XPX:'402B2F579FAEBC59',USDT:'1F860AF8E86E6BB0',BNB:'29359BDADDA3F2FD'})});
export function u64(v){
 let n;
 if(Array.isArray(v)&&v.length===2&&v.every(x=>integer(x,0,0xffffffff)))n=(BigInt(v[1])<<32n)+BigInt(v[0]);
 else if(typeof v==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(v))n=BigInt(v);
 else if(integer(v))n=BigInt(v);
 else throw Error('Malformed uint64');
 assert(n<=U64,'uint64 overflow');return n;
}
const safe=v=>{const n=u64(v);assert(n<=BigInt(Number.MAX_SAFE_INTEGER),'Unsafe uint64');return Number(n)};
const mosaic=v=>u64(v).toString(16).padStart(16,'0').toUpperCase();
const positive=v=>{const n=u64(v);assert(n>0n,'Nonpositive amount');return n};
const network=(v,n)=>{assert(integer(v,-2147483648,4294967295)&&((v>>>24)&255)===n,'Wrong network/version')};
export function captureHeader(raw,pins=TESTNET2){
 const b=raw?.block,m=raw?.meta;assert(b&&m,'Missing header');network(b.version,pins.network);
 const height=safe(b.height), timestampMs=EPOCH+safe(b.timestamp);
 assert(height>0&&integer(timestampMs)&&integer(m.numTransactions),'Invalid block metadata');
 if(height===1)assert(hash(m.generationHash)===pins.genesis,'Wrong genesis');
 return {height,timestampMs,hash:hash(m.hash),parentHash:hash(b.previousBlockHash),rootCount:m.numTransactions};
}
export function checkMosaic(raw,expected){
 const m=raw?.mosaic;assert(m&&mosaic(m.mosaicId)===expected,'Wrong mosaic');
 const props=m.properties;assert(Array.isArray(props),'Missing mosaic properties');
 const vals=props.filter(p=>p.id===1);assert(vals.length===1&&u64(vals[0].value)===6n,'Wrong divisibility');
 return {mosaicId:expected,divisibility:6};
}
function rowInfo(row,height,embedded=false,pins=TESTNET2){
 const m=row?.meta,t=row?.transaction;
 assert(m&&t&&safe(m.height)===height&&integer(m.index)&&integer(t.type,1,65535),'Invalid transaction metadata');
 network(t.version,pins.network);hash(t.signer);id(m.id);
 if(embedded){hash(m.aggregateHash);hash(m.uniqueAggregateHash);id(m.aggregateId);assert(m.hash===undefined,'Ambiguous embedded identity')}
 else {hash(m.hash);assert(m.aggregateHash===undefined&&m.aggregateId===undefined,'Unexpected embedded root')}
 return {m,t};
}
function legRows(t,root,innerIndex,txIndex,height,pins){
 if(t.type!==16989)return [];
 assert((t.version&0xffffff)===2,'Unknown exchange version');
 assert(Array.isArray(t.offers)&&t.offers.length>=1&&t.offers.length<=255,'Invalid exchange legs');
 const seen=new Set();
 return t.offers.map((o,i)=>{
  const asset=mosaic(o.mosaicId), owner=hash(o.owner), signer=hash(t.signer);
  assert(owner!==signer&&!seen.has(owner+':'+asset),'Duplicate or self-match leg');seen.add(owner+':'+asset);
  assert(o.type===0||o.type===1,'Unknown offer side');
  const base=positive(o.cost),quote=positive(o.mosaicAmount);
  const pair=asset===pins.assets.USDT?'XPX_USDT':asset===pins.assets.BNB?'XPX_BNB':null;
  return {id:root+':'+innerIndex+':'+i,rootHash:root,innerIndex,offerIndex:i,transactionIndex:txIndex,height,mosaicId:asset,pair,signer,owner,side:o.type===1?'BUY':'SELL',baseAtomic:base.toString(),quoteAtomic:quote.toString()};
 });
}
const sum=(rows,key)=>rows.reduce((n,r)=>n+BigInt(r[key]),0n);
export function decodeCapturedRoot(row,pins=TESTNET2){
 const height=safe(row?.meta?.height),{m,t}=rowInfo(row,height,false,pins),root=hash(m.hash);
 let legs=[],route=null,routeStatus='NOT_ROUTED';
 if(t.type===16705||t.type===16961||t.type===17217||t.type===17473){
  assert(Array.isArray(t.transactions)&&t.transactions.length>0&&t.transactions.length<=255,'Full aggregate required');
  const children=t.transactions.map((r,i)=>{
   const {m:cm,t:ct}=rowInfo(r,height,true,pins);
   assert(cm.index===i&&hash(cm.aggregateHash)===root&&id(cm.aggregateId)===id(m.id),'Child identity mismatch');
   return {type:ct.type,signer:hash(ct.signer),legs:legRows(ct,root,i,m.index,height,pins)};
  });
  legs=children.flatMap(c=>c.legs);
  const exchanges=children.filter(c=>c.type===16989);
  const pairSet=new Set(legs.map(l=>l.pair));
  if(pairSet.has('XPX_USDT')&&pairSet.has('XPX_BNB')){
   routeStatus='AMBIGUOUS_CROSS_MARKET';
   const [a,b]=exchanges;
   if(t.type===16705&&children.length===2&&exchanges.length===2&&children[0]===a&&children[1]===b&&a.signer===b.signer&&a.signer===hash(t.signer)&&a.legs.length&&b.legs.length&&a.legs.every(l=>l.pair===a.legs[0].pair&&l.side==='BUY')&&b.legs.every(l=>l.pair===b.legs[0].pair&&l.side==='SELL')&&a.legs[0].pair!==b.legs[0].pair&&a.legs[0].pair&&b.legs[0].pair){
    const acquired=sum(a.legs,'baseAtomic'),spent=sum(b.legs,'baseAtomic');
    if(acquired>=spent){
     const buy=a.legs[0].pair==='XPX_USDT';
     route={id:root+':route',pair:'BNB_USDT',side:buy?'BUY':'SELL',height,baseAtomic:sum(buy?b.legs:a.legs,'quoteAtomic').toString(),quoteAtomic:sum(buy?a.legs:b.legs,'quoteAtomic').toString(),hop1XpxAtomic:acquired.toString(),hop2XpxAtomic:spent.toString(),dustXpxAtomic:(acquired-spent).toString()};
     routeStatus='CANDIDATE_ONLY';
    }
   }
  }
 }else legs=legRows(t,root,-1,m.index,height,pins);
 return {rootHash:root,height,rootIndex:m.index,legs,route,routeStatus,publicationAllowed:false,finalityVerified:false};
}
/** Flat embedded=true pages. Validates page coverage and root/child IDs.
 * A flat capture alone does NOT authenticate aggregate child completeness. */
export function assembleCapturedPages(pages,header,pins=TESTNET2){
 assert(Array.isArray(pages)&&pages.length>0&&pages.length<=1000,'Missing pages');
 const p=pages[0]?.pagination;
 assert(p&&integer(p.totalEntries)&&integer(p.pageSize,10,100)&&integer(p.totalPages,0,1000),'Invalid pagination');
 assert(Math.ceil(p.totalEntries/p.pageSize)===p.totalPages&&pages.length===Math.max(1,p.totalPages),'Missing pages');
 const rows=[],ids=new Set(),roots=new Map(),children=new Map();
 for(let i=0;i<pages.length;i++){
  const q=pages[i]?.pagination,data=pages[i]?.data;
  assert(q&&q.pageNumber===i+1&&q.totalEntries===p.totalEntries&&q.pageSize===p.pageSize&&q.totalPages===p.totalPages&&Array.isArray(data)&&data.length===Math.min(p.pageSize,Math.max(0,p.totalEntries-i*p.pageSize)),'Inconsistent pagination');
  for(const row of data){
   const embedded=row?.meta?.aggregateHash!==undefined,{m,t}=rowInfo(row,header.height,embedded,pins);
   const kid=id(m.id);assert(!ids.has(kid),'Duplicate row');ids.add(kid);rows.push(row);
   if(embedded){const parent=hash(m.aggregateHash);if(!children.has(parent))children.set(parent,[]);children.get(parent).push(row)}
   else {const h=hash(m.hash);assert(!roots.has(h),'Duplicate root');roots.set(h,row)}
  }
 }
 assert(rows.length===p.totalEntries&&roots.size===header.rootCount,'Block root count mismatch');
 const sorted=[...roots.values()].sort((a,b)=>a.meta.index-b.meta.index);
 for(let i=0;i<sorted.length;i++){
  const r=sorted[i],h=hash(r.meta.hash),kids=children.get(h)||[];
  assert(r.meta.index===i,'Missing root index');
  if([16705,16961,17217,17473].includes(r.transaction.type)){
   assert(kids.length>0,'Missing aggregate children');kids.sort((a,b)=>a.meta.index-b.meta.index);
   kids.forEach((k,j)=>assert(k.meta.index===j&&id(k.meta.aggregateId)===id(r.meta.id),'Missing or mismatched child'));
  }else assert(!kids.length,'Unexpected child');
  children.delete(h);
 }
 assert(children.size===0,'Orphan children');
 return {rowCount:rows.length,rootCount:roots.size,embeddedCount:rows.length-roots.size,rootHashes:sorted.map(r=>hash(r.meta.hash)),coverage:'CAPTURE_PAGE_STRUCTURE_ONLY',finalityVerified:false,publicationAllowed:false};
}
export function decodeBookSide(rows,pair,side,height){
 assert(Array.isArray(rows)&&integer(height,1)&&['BID','ASK'].includes(side)&&['USDT','BNB'].includes(pair),'Invalid book capture');
 const out=[],owners=new Set();
 for(const r of rows){
  const owner=hash(r.owner); assert(!owners.has(owner),'Duplicate book owner');owners.add(owner);
  assert(mosaic(r.mosaicId)===TESTNET2.assets[pair]&&r.type===(side==='BID'?0:1),'Wrong book side or mosaic');
  const amount=u64(r.amount),initial=positive(r.initialAmount),cost=positive(r.initialCost),deadline=safe(r.deadline);
  assert(amount<=initial,'Invalid remaining size');
  if(!amount||deadline<=height)continue;
  const product=cost*amount;let depth=side==='BID'?(product+initial-1n)/initial:product/initial;
  if(side==='ASK'){const residual=u64(r.residualCost);assert(residual<=cost,'Invalid residual');if(residual<depth)depth=residual}
  if(!depth)continue;
  out.push({owner,priceNumerator:initial.toString(),priceDenominator:cost.toString(),baseAtomic:depth.toString(),quoteRemainingAtomic:amount.toString()});
 }
 out.sort((a,b)=>{const d=BigInt(a.priceNumerator)*BigInt(b.priceDenominator)-BigInt(b.priceNumerator)*BigInt(a.priceDenominator);return d===0n?a.owner.localeCompare(b.owner):(d<0n?-1:1)*(side==='ASK'?1:-1)});
 return {rows:out,coverage:'UNANCHORED_BOOK_CAPTURE',publicationAllowed:false};
}
