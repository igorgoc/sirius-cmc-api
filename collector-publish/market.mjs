/** Pure market snapshot contract. Recomputes totals from every in-window fill.
 * Approval/provenance is operator trust, not a proof of blockchain completeness.
 */
import {TESTNET2,MAINNET_METADATA} from '../collector/decoder.mjs';
export const DAY=86400000, MAX_TTL=120000, MAX_BYTES=2000000;
export const check=(v,m)=>{if(!v)throw Error(m)};
export const int=(v,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
export const hash=v=>typeof v==='string'&&/^[0-9A-F]{64}$/.test(v);
export const keyId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(v);
const rev=v=>typeof v==='string'&&/^[0-9a-f]{40}$/.test(v);
const keys=(o,n)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===n.slice().sort().join(',');
const U64=(1n<<64n)-1n, SCALE=10n**24n;
const amt=s=>{check(typeof s==='string'&&/^[1-9][0-9]{0,19}$/.test(s),'Invalid atomic amount');const n=BigInt(s);check(n<=U64,'Atomic overflow');return n};
const fmt=(n,d=6)=>{const s=10n**BigInt(d),f=(n%s).toString().padStart(d,'0').replace(/0+$/,'');return (n/s).toString()+(f?'.'+f:'')};
const price=(b,q)=>fmt(q*SCALE/b,24);
const dec=(s,d)=>{check(typeof s==='string'&&new RegExp('^(0|[1-9][0-9]{0,40})(\\.[0-9]{1,'+d+'})?$').test(s),'Invalid decimal');const [w,f='']=s.split('.');const n=BigInt(w)*10n**BigInt(d)+BigInt(f.padEnd(d,'0'));check(n>0n&&fmt(n,d)===s,'Noncanonical or zero decimal');return n};
const pairs=['XPX_USDT','XPX_BNB'];
const compare=(a,b)=>a.height-b.height||a.txIndex-b.txIndex||a.innerIndex-b.innerIndex||a.offerIndex-b.offerIndex;
const comparePrice=(a,b)=>a.q*b.b-b.q*a.b;
const anchor=x=>keys(x,['height','hash','timestampMs'])&&int(x.height,1)&&hash(x.hash)&&int(x.timestampMs,1);
const same=(a,b)=>a?.height===b?.height&&a?.hash===b?.hash&&a?.timestampMs===b?.timestampMs;
export function configPolicy(env){
 check(env?.CMC_ENABLED==='true'&&['rehearsal','production'].includes(env.CMC_MODE),'Publication disabled');
 if(env.CMC_MODE==='production')check(env.CMC_PRODUCTION_APPROVED==='true','Production acceptance not enabled');
 check(keyId(env.CMC_KEY_ID)&&typeof env.CMC_PUBLIC_KEY==='string'&&hash(env.CMC_APPROVAL_SHA256)&&env.CMC_APPROVAL_SHA256!=='0'.repeat(64)&&rev(env.CMC_COLLECTOR_REVISION),'Missing pinned publisher or approval');
 check(typeof env.CMC_MIN_SEQUENCE==='string'&&/^[1-9][0-9]{0,15}$/.test(env.CMC_MIN_SEQUENCE)&&int(Number(env.CMC_MIN_SEQUENCE),1),'Missing sequence floor');
 return {mode:env.CMC_MODE,keyId:env.CMC_KEY_ID,publicKey:env.CMC_PUBLIC_KEY,approval:env.CMC_APPROVAL_SHA256,revision:env.CMC_COLLECTOR_REVISION,minSequence:Number(env.CMC_MIN_SEQUENCE)};
}
function bookLevels(rows,descending){
 check(Array.isArray(rows)&&rows.length<=1000,'Invalid book levels');let prev=null;
 return rows.map(r=>{check(Array.isArray(r)&&r.length===2,'Invalid book row');const p=dec(r[0],24);dec(r[1],6);
 check(prev===null||(descending?p<prev:p>prev),'Book not strictly ordered');prev=p;return r.slice()});
}
function fill(t,cp,seen){
 check(keys(t,['id','height','txIndex','innerIndex','offerIndex','timestampMs','baseAtomic','quoteAtomic','side']),'Invalid fill fields');
 check(typeof t.id==='string'&&/^[0-9A-F]{64}:(-1|0|[1-9][0-9]{0,2}):(0|[1-9][0-9]{0,2})$/.test(t.id)&&int(t.height,1,cp.height)&&int(t.txIndex,0,65535)&&int(t.innerIndex,-1,254)&&int(t.offerIndex,0,254)&&int(t.timestampMs,1,cp.timestampMs)&&['BUY','SELL'].includes(t.side),'Invalid fill identity');
 check(t.id.endsWith(':'+t.innerIndex+':'+t.offerIndex)&&!seen.has(t.id),'Duplicate or inconsistent fill ID');seen.add(t.id);
 const b=amt(t.baseAtomic),q=amt(t.quoteAtomic);return {...t,b,q};
}
function pubTrade(t){return {trade_id:t.id,price:price(t.b,t.q),base_volume:fmt(t.b),quote_volume:fmt(t.q),timestamp:t.timestampMs,type:t.side.toLowerCase()}}
function validSource(s){
 return keys(s,['hostname','nodeKey'])&&typeof s.hostname==='string'&&s.hostname.length<=253&&s.hostname===s.hostname.toLowerCase()&&/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(s.hostname)&&s.hostname.includes('.')&&!s.hostname.includes('..')&&hash(s.nodeKey)&&s.nodeKey!=='0'.repeat(64);
}
export function deriveMarket(snapshot,policy,now){
 const s=snapshot,prod=policy.mode==='production',pins=prod?MAINNET_METADATA:TESTNET2;
 check(keys(s,['schemaVersion','kind','mode','network','fixture','collectorRevision','approvalHash','evidenceHash','assets','sourceIdentities','generatedAtMs','expiresAtMs','coverageStartMs','checkpoint','previousCheckpoint','bookCheckpoint','bookLinkedTradeHash','markets']),'Invalid snapshot contract');
 check(s.schemaVersion===1&&s.kind==='APPROVED_MARKET_SNAPSHOT'&&s.mode===policy.mode&&s.network===(prod?'mainnet':'testnet2')&&s.fixture===!prod,'Mode/network mismatch');
 check(s.collectorRevision===policy.revision&&s.approvalHash===policy.approval&&hash(s.evidenceHash)&&s.evidenceHash!=='0'.repeat(64),'Missing approved provenance reference');
 check(keys(s.assets,['XPX','USDT','BNB'])&&Object.keys(pins.assets).every(k=>s.assets[k]===pins.assets[k]),'Asset pins mismatch');
 check(Array.isArray(s.sourceIdentities)&&s.sourceIdentities.length===2&&s.sourceIdentities.every(validSource)&&s.sourceIdentities[0].hostname!==s.sourceIdentities[1].hostname&&s.sourceIdentities[0].nodeKey!==s.sourceIdentities[1].nodeKey,'Distinct source identities required');
 if(prod)check(s.sourceIdentities.every(x=>!x.hostname.endsWith('.invalid')),'Fixture host in production');
 check(int(now,1)&&int(s.generatedAtMs,1,now)&&int(s.expiresAtMs,now+1,s.generatedAtMs+MAX_TTL),'Stale or future snapshot');
 const cp=s.checkpoint,bk=s.bookCheckpoint;
 check(anchor(cp)&&anchor(bk)&&cp.timestampMs<=s.generatedAtMs&&bk.timestampMs<=s.generatedAtMs&&now-cp.timestampMs<MAX_TTL&&now-bk.timestampMs<MAX_TTL&&s.expiresAtMs<=Math.min(cp.timestampMs,bk.timestampMs)+MAX_TTL,'Stale chain observation or invalid expiry');
 check(bk.height>=cp.height&&bk.height-cp.height<=16&&bk.timestampMs>=cp.timestampMs&&s.bookLinkedTradeHash===cp.hash&&(bk.height!==cp.height||same(bk,cp)),'Unlinked book checkpoint');
 check(int(s.coverageStartMs,0,cp.timestampMs-DAY),'Incomplete 24-hour coverage');
 check(s.previousCheckpoint===null||(anchor(s.previousCheckpoint)&&s.previousCheckpoint.height<=cp.height&&s.previousCheckpoint.timestampMs<=cp.timestampMs),'Invalid previous checkpoint');
 check(keys(s.markets,pairs),'Unsupported market or missing direct market');
 const seen=new Set(),summary=[],pairList=[],trades={},orderbooks={},tradeContent={};let count=0;
 for(const p of pairs){
  const m=s.markets[p];check(keys(m,['fills','lastBeforeWindow','bids','asks'])&&Array.isArray(m.fills)&&m.fills.length<=10000,'Invalid market input');
  let b=0n,q=0n,low=null,high=null,prior=null;const window=[];
  for(const raw of m.fills){
   check(++count<=10000,'Fill budget exceeded');
   const t=fill(raw,cp,seen);check(t.timestampMs>cp.timestampMs-DAY&&(!prior||(compare(prior,t)>0&&prior.timestampMs>=t.timestampMs)),'Fill outside window or unordered');
   b+=t.b;q+=t.q;if(!low||comparePrice(t,low)<0n)low=t;if(!high||comparePrice(t,high)>0n)high=t;
   prior=t;window.push(t);
  }
  let older=null;
  if(m.lastBeforeWindow!==null){older=fill(m.lastBeforeWindow,cp,seen);check(older.timestampMs<=cp.timestampMs-DAY&&(!prior||compare(prior,older)>0),'Invalid earlier trade')}
  const latest=window[0]??older, bids=bookLevels(m.bids,true),asks=bookLevels(m.asks,false);
  const quote=p==='XPX_USDT'?(prod?'wUSDT':'USDT'):(prod?'wBNB':'BNB'), ticker_id='XPX_'+quote;
  pairList.push({ticker_id,base:'XPX',quote,type:'spot'});
  summary.push({ticker_id,base_currency:'XPX',quote_currency:quote,type:'spot',base_volume:fmt(b),quote_volume:fmt(q),trade_count:window.length,last_price:latest?price(latest.b,latest.q):null,last_trade_timestamp:latest?.timestampMs??null,low:low?price(low.b,low.q):null,high:high?price(high.b,high.q):null,bid:bids[0]?.[0]??null,ask:asks[0]?.[0]??null});
  trades[ticker_id]=[...window,...(older?[older]:[])].slice(0,200).map(pubTrade);
  orderbooks[ticker_id]={ticker_id,timestamp:bk.timestampMs,bids,asks};
  tradeContent[p]={fills:m.fills,lastBeforeWindow:m.lastBeforeWindow};
 }
 return {summary,pairs:pairList,trades,orderbooks,tradeContent};
}
export function sameAnchor(a,b){return same(a,b)}
