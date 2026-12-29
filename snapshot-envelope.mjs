/** Fixture-only public-contract validation; checksum is NOT authentication. */
const hex=v=>typeof v==='string'&&/^[0-9A-Fa-f]{64}$/.test(v);
const qty=(v,d)=>typeof v==='string'&&new RegExp('^(0|[1-9][0-9]{0,40})(\\.[0-9]{1,'+d+'})?$').test(v);
const units=(v,d)=>{if(!qty(v,d))throw Error('Invalid public decimal');const [w,f='']=v.split('.');return BigInt(w)*10n**BigInt(d)+BigInt(f.padEnd(d,'0'))};
const MAX_TTL=600000, DAY=86400000, MAX_UINT64=(1n<<64n)-1n;
const PAIRS=['XPX_USDT','XPX_BNB'];
const ms=x=>Number.isSafeInteger(x)&&x>=0;
const positivePrice=x=>qty(x,24)&&units(x,24)>0n;
const equalPrice=(a,b)=>a===null||b===null?a===b:units(a,24)===units(b,24);
const sum=(rows,k)=>rows.reduce((n,t)=>n+units(t[k],6),0n);
function validLevels(rows,dir){
 if(!Array.isArray(rows)||rows.length>1000)return false;
 let prev=null;
 for(const row of rows){
  if(!Array.isArray(row)||row.length!==2||!positivePrice(row[0])||!qty(row[1],6)||units(row[1],6)<=0n)return false;
  const p=units(row[0],24);
  if(prev!==null&&(dir===-1?p>=prev:p<=prev))return false;
  prev=p;
 }
 return true;
}
export function validateFixtureSnapshot(s,now=Date.now()){
 try{
 if(s?.schemaVersion!==1||s.fixture!==true||s.network!=='testnet2'||s.indexer?.sourceCount!==2||
 !hex(s.indexer.blockHash)||!Number.isSafeInteger(s.indexer.verifiedHeight)||s.indexer.verifiedHeight<1||
 !ms(now)||!ms(s.asOfMs)||s.asOfMs<DAY||!ms(s.expiresAtMs)||
 s.asOfMs>now||s.expiresAtMs<=now||s.expiresAtMs<=s.asOfMs||s.expiresAtMs-s.asOfMs>MAX_TTL||
 !s.summary||!s.books||!s.trades)return false;
 for(const obj of [s.summary,s.books,s.trades])if(Object.keys(obj).sort().join(',')!==[...PAIRS].sort().join(','))return false;
 const seen=new Set();
 for(const pair of PAIRS){
  const [base,quote]=pair.split('_'),m=s.summary[pair],b=s.books[pair],tr=s.trades[pair];
  if(!m||m.ticker_id!==pair||m.base_currency!==base||m.quote_currency!==quote||m.type!=='spot'||
   !qty(m.base_volume,6)||!qty(m.quote_volume,6)||!Number.isSafeInteger(m.trade_count)||m.trade_count<0||m.trade_count>100000||
   !['last_price','high','low','bid','ask'].every(k=>m[k]===null||positivePrice(m[k]))||
   !b||b.ticker_id!==pair||b.timestamp!==s.asOfMs||!validLevels(b.bids,-1)||!validLevels(b.asks,1)||
   !equalPrice(m.bid,b.bids[0]?.[0]??null)||!equalPrice(m.ask,b.asks[0]?.[0]??null)||
   !Array.isArray(tr)||tr.length>200)return false;
  let previousTime=s.asOfMs;
  for(const t of tr){
   if(typeof t?.trade_id!=='string'||!/^([0-9A-F]{64}):(0|[1-9][0-9]{0,4})$/.test(t.trade_id)||Number(t.trade_id.split(':')[1])>65535||
    seen.has(t.trade_id)||!positivePrice(t.price)||!qty(t.base_volume,6)||!qty(t.quote_volume,6)||
    !ms(t.timestamp)||t.timestamp>previousTime||!['buy','sell'].includes(t.type))return false;
   const bv=units(t.base_volume,6),qv=units(t.quote_volume,6);
   if(bv<=0n||qv<=0n||bv>MAX_UINT64||qv>MAX_UINT64||units(t.price,24)!==qv*10n**24n/bv)return false;
   previousTime=t.timestamp;seen.add(t.trade_id);
  }
  if(m.last_trade_timestamp!==(tr[0]?.timestamp??null)||!equalPrice(m.last_price,tr[0]?.price??null))return false;
  const window=tr.filter(t=>t.timestamp>s.asOfMs-DAY),vb=units(m.base_volume,6),vq=units(m.quote_volume,6);
  const knownB=sum(window,'base_volume'),knownQ=sum(window,'quote_volume');
  if(m.trade_count===0){if(vb!==0n||vq!==0n||m.high!==null||m.low!==null||window.length!==0)return false}
  else{
   if(vb<=0n||vq<=0n||!positivePrice(m.low)||!positivePrice(m.high)||units(m.low,24)>units(m.high,24)||!window.length)return false;
   if(window.some(t=>units(t.price,24)<units(m.low,24)||units(t.price,24)>units(m.high,24)))return false;
  }
  if(m.trade_count<window.length||vb<knownB||vq<knownQ)return false;
  // With a full 200-row preview, older in-window executions may be absent.
  // Never pretend that checking this preview independently proves all volume.
  const completeWindow=tr.length<200||tr.at(-1).timestamp<=s.asOfMs-DAY||m.trade_count===window.length;
  if(completeWindow){
   if(m.trade_count!==window.length||vb!==knownB||vq!==knownQ)return false;
   if(window.length){
    const prices=window.map(t=>units(t.price,24)).sort((a,b)=>a<b?-1:a>b?1:0);
    if(units(m.low,24)!==prices[0]||units(m.high,24)!==prices.at(-1))return false;
   }
  }
 }
 return true;
 }catch{return false}
}
async function sha(payload){const d=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(payload));return [...new Uint8Array(d)].map(n=>n.toString(16).padStart(2,'0')).join('')}
export async function makeEnvelope(s,now=Date.now()){
 if(!validateFixtureSnapshot(s,now))throw new Error('Invalid or stale fixture snapshot');
 const payload=JSON.stringify(s);
 return JSON.stringify({schemaVersion:1,sha256:await sha(payload),payload});
}
export async function readEnvelope(raw,now=Date.now()){
 if(typeof raw!=='string'||raw.length>2_000_000)throw new Error('Invalid envelope size');
 const e=JSON.parse(raw);
 if(e?.schemaVersion!==1||typeof e.payload!=='string'||!hex(e.sha256)||await sha(e.payload)!==e.sha256.toLowerCase())throw new Error('Envelope checksum mismatch');
 const s=JSON.parse(e.payload);
 if(!validateFixtureSnapshot(s,now))throw new Error('Invalid or stale fixture snapshot');
 return s;
}
