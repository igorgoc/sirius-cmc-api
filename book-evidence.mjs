/** Offline fixture adapter for native XPX market book evidence. No network I/O.
 * Archive metadata is a fixture assertion, NOT a proof of historical state.
 * Mapping: rc-16.4 native_l1_exchange.js:166-199,318-373,2130-2204.
 */
const check=(v,m)=>{if(!v)throw new Error(m)};
const hex=(v,n)=>typeof v==='string'&&new RegExp(`^[0-9a-fA-F]{${n}}$`).test(v);
const int=v=>Number.isSafeInteger(v)&&v>=0;
const MAX=(1n<<64n)-1n, SCALE=10n**24n;
function u64(v){
 let n;
 if(typeof v==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(v))n=BigInt(v);
 else if(Array.isArray(v)&&v.length===2&&v.every(x=>int(x)&&x<=0xffffffff))n=BigInt(v[0])+(BigInt(v[1])<<32n);
 else if(int(v))n=BigInt(v);
 else throw new Error('Invalid book uint64');
 check(n<=MAX,'Book uint64 overflow');return n;
}
function fmt(n,d){const s=10n**BigInt(d),f=(n%s).toString().padStart(d,'0').replace(/0+$/,'');return (n/s).toString()+(f?'.'+f:'')}
function nodeHost(raw){const u=new URL(raw);check(u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname==='/','Invalid evidence source');return u.hostname.toLowerCase().replace(/\.$/,'')}
function normalizeRow(raw,type,height){
 check(raw&&hex(raw.owner,64)&&!/^0+$/.test(raw.owner),'Invalid offer owner');
 const amount=u64(raw.amount),initialAmount=u64(raw.initialAmount),initialCost=u64(raw.initialCost),deadline=u64(raw.deadline);
 check(amount>0n&&initialAmount>=amount&&initialCost>0n,'Invalid remaining offer quantities');
 // The pinned implementation filters deadline <= current height. A purported
 // complete historical capture with expired rows is refused, not silently trimmed.
 check(deadline>BigInt(height),'Expired offer in archive capture');
 const residual=raw.residualCost===undefined?null:u64(raw.residualCost);
 // The pinned backend describes a binary64 C++ cost formula. For fixtures
 // only, accept when the binary64 and exact integer interpretations agree.
 const product=initialCost*amount;
 const base=type===0?(product+initialAmount-1n)/initialAmount:product/initialAmount;
 const fp=type===0?Math.ceil(Number(initialCost)*Number(amount)/Number(initialAmount)):Math.floor(Number(initialCost)*Number(amount)/Number(initialAmount));
 check(base>0n&&base<=MAX&&Number.isSafeInteger(fp)&&BigInt(fp)===base,'Unverified cost rounding');
 check(type!==1||residual!==null,'Missing buy-offer residual cost');
 check(residual===null||residual>=base,'Residual cost smaller than calculated depth');
 // For equal asset divisibilities (6), quote/base is initialAmount/initialCost.
 // Directional rounding to 24 decimals is explicit and conservative.
 const scaled=initialAmount*SCALE;
 const price=type===0?scaled/initialCost:(scaled+initialCost-1n)/initialCost;
 check(price>0n,'Price below output precision');
 return {owner:raw.owner.toUpperCase(),amount:amount.toString(),initialAmount:initialAmount.toString(),initialCost:initialCost.toString(),deadline:deadline.toString(),residual:residual?.toString()??null,base:base.toString(),price:price.toString()};
}
const pairNames=['XPX_USDT','XPX_BNB'];
function normalizeCapture(c,expected){
 check(c?.schemaVersion===1&&c.fixture===true&&c.network==='testnet2'&&c.networkType===168&&c.evidenceKind==='synthetic_height_pinned_archive','Not an offline historical-book fixture');
 check(hex(c.generationHash,64)&&c.generationHash.toUpperCase()===expected.generationHash.toUpperCase(),'Wrong genesis');
 check(c.height===expected.height&&hex(c.blockHash,64)&&c.blockHash.toUpperCase()===expected.blockHash.toUpperCase(),'Wrong book checkpoint');
 check(c.complete===true&&c.confirmedOnly===true,'Incomplete or optimistic offer capture');
 check(c.pairs&&Object.keys(c.pairs).length===2,'Incomplete pair coverage');
 const pairs={};
 for(const name of pairNames){
  const p=c.pairs[name],asset=name==='XPX_USDT'?'USDT':'BNB';
  check(p&&hex(p.mosaicId,16)&&p.mosaicId.toUpperCase()===expected.assets[asset].toUpperCase(),'Wrong mosaic');
  check(p.sellComplete===true&&p.buyComplete===true,'Incomplete side capture');
  const sides={};
  for(const [side,type] of [['sell',0],['buy',1]]){
   const rows=p[side];check(Array.isArray(rows)&&rows.length<=1000,'Invalid book rows or prototype row bound');
   const normalized=rows.map(r=>normalizeRow(r,type,c.height));
   normalized.sort((a,b)=>a.owner.localeCompare(b.owner));
   check(new Set(normalized.map(r=>r.owner)).size===normalized.length,'Duplicate owner/side/mosaic offer identity');
   sides[side]=normalized;
  }
  pairs[name]=sides;
 }
 return pairs;
}
export function reconcileBookFixtures(captures,expected){
 check(expected?.network==='testnet2'&&expected.networkType===168&&int(expected.height)&&expected.height>0&&hex(expected.blockHash,64)&&hex(expected.generationHash,64),'Invalid fixture checkpoint');
 check(expected.assets&&['XPX','USDT','BNB'].every(k=>hex(expected.assets[k],16))&&new Set(Object.values(expected.assets).map(v=>v.toUpperCase())).size===3,'Invalid asset pins');
 check(expected.divisibility?.XPX===6&&expected.divisibility?.USDT===6&&expected.divisibility?.BNB===6,'Unverified asset divisibility');
 check(Array.isArray(captures)&&captures.length===2&&nodeHost(captures[0].sourceUrl)!==nodeHost(captures[1].sourceUrl),'Two distinct fixture source hostnames required');
 const [a,b]=captures.map(c=>normalizeCapture(c,expected));
 check(JSON.stringify(a)===JSON.stringify(b),'Raw normalized book evidence disagreement');
 const pairs={};
 function levels(rows,dir){
  const m=new Map();for(const r of rows){const key=BigInt(r.price);m.set(key,(m.get(key)??0n)+BigInt(r.base))}
  return [...m].sort((a,b)=>a[0]===b[0]?0:(a[0]<b[0]?-dir:dir)).map(([p,q])=>[fmt(p,24),fmt(q,6)]);
 }
 for(const name of pairNames)pairs[name]={confirmedOnly:true,bids:levels(a[name].sell,-1),asks:levels(a[name].buy,1)};
 return {height:expected.height,blockHash:expected.blockHash.toUpperCase(),confirmedOnly:true,pairs,fixture:true,evidenceKind:'synthetic_height_pinned_archive'};
}
/** Documentation-derived classification only, not an assertion of settlement. */
export function classifyExchangeEntity(type){
 switch(type){case 0x415D:return 'ORDER_ADD';case 0x425D:return 'EXECUTION_CANDIDATE';case 0x435D:return 'ORDER_REMOVE';case 0x416A:return 'SDA_PLACE_NOT_PROVEN_EXECUTION';case 0x426A:return 'SDA_REMOVE';default:return 'OTHER';}
}
