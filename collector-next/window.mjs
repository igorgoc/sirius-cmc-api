/** Read a consistent persisted collector window. No source calls, mutation or publication. */
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {digest,hostname,pinsFor,assert,isHash,isInt} from '../collector/source.mjs';
const DAY=86400000,SCALE=10n**24n;
const pairs=['XPX_USDT','XPX_BNB'];
const positive=s=>{assert(typeof s==='string'&&/^[1-9][0-9]{0,20}$/.test(s),'Invalid atomic amount');const n=BigInt(s);assert(n<=(1n<<64n)-1n,'Atomic amount out of range');return n};
const fmt=(n,d=6)=>{const s=10n**BigInt(d),f=(n%s).toString().padStart(d,'0').replace(/0+$/,'');return (n/s).toString()+(f?'.'+f:'')};
const ratio=(b,q)=>fmt(q*SCALE/b,24);
const compare=(a,b)=>a.q*b.b-b.q*a.b;
export function readWindow({dir,config,sourceOrigins,now=Date.now(),maxAgeMs=120000,maxRows=1000000,maxPreview=200}){
 let db;
 try{
  pinsFor(config.network);
  assert(Array.isArray(sourceOrigins)&&sourceOrigins.length===2&&hostname(sourceOrigins[0])!==hostname(sourceOrigins[1]),'Two distinct origins required');
  assert(config.experimentalEmptyHeaderOnly===undefined||typeof config.experimentalEmptyHeaderOnly==='boolean','Invalid empty policy');
  assert(isInt(now,1)&&isInt(maxAgeMs,1,600000)&&isInt(maxRows,1,1000000)&&isInt(maxPreview,1,200),'Invalid window limits');
  const identity=digest({...(config.experimentalEmptyHeaderOnly===true?{experimentalEmptyHeaderOnly:true}:{}),network:config.network,anchorHeight:config.anchorHeight,anchorParentHash:config.anchorParentHash.toUpperCase(),confirmations:config.confirmations,sourceHosts:sourceOrigins.map(hostname).sort()});
  db=new DatabaseSync(join(dir,'collector.sqlite'),{readOnly:true});db.exec('PRAGMA query_only=ON; BEGIN');
  const meta=k=>db.prepare('SELECT value FROM meta WHERE key=?').get(k)?.value;
  assert(meta('identity')===identity&&meta('status')==='DIAGNOSTIC_WINDOW_READY','Unready or different collector');
  const observed=Number(meta('last_cycle_ms')),head=db.prepare('SELECT * FROM blocks ORDER BY height DESC LIMIT 1').get(),first=db.prepare('SELECT * FROM blocks ORDER BY height LIMIT 1').get();
  assert(head&&first&&isHash(head.hash)&&isInt(head.height,1)&&isInt(head.time_ms,DAY)&&isInt(observed,1)&&head.time_ms<=observed&&observed<=now&&now-head.time_ms<maxAgeMs&&now-observed<maxAgeMs,'Stale or invalid checkpoint');
  assert(first.time_ms<=head.time_ms-DAY&&first.height===config.anchorHeight&&first.parent===config.anchorParentHash.toUpperCase(),'Incomplete history or anchor');
  const count=db.prepare('SELECT COUNT(*) AS n FROM blocks').get().n;
  assert(count===head.height-first.height+1,'Noncontiguous stored heights');
  const broken=db.prepare('SELECT 1 FROM blocks b LEFT JOIN blocks p ON p.height=b.height-1 WHERE b.height>? AND (p.height IS NULL OR b.parent<>p.hash OR b.time_ms<p.time_ms) LIMIT 1').get(first.height);
  assert(!broken,'Broken stored header chain');
  const markets={};let examined=0;
  for(const name of pairs){
   let b=0n,q=0n,n=0,lo=null,hi=null;
   const query=db.prepare('SELECT * FROM fills WHERE pair=? AND time_ms>? AND time_ms<=? ORDER BY height DESC,tx_index DESC,inner_index DESC,offer_index DESC');
   for(const r of query.iterate(name,head.time_ms-DAY,head.time_ms)){
    assert(++examined<=maxRows,'Window row budget exceeded');
    const t={b:positive(r.base),q:positive(r.quote)};
    b+=t.b;q+=t.q;n++;if(!lo||compare(t,lo)<0n)lo=t;if(!hi||compare(t,hi)>0n)hi=t;
   }
   const tr=db.prepare('SELECT * FROM fills WHERE pair=? ORDER BY height DESC,tx_index DESC,inner_index DESC,offer_index DESC LIMIT ?').all(name,maxPreview).map(r=>{
    assert(/^[0-9A-F]{64}:(-1|[0-9]{1,3}):[0-9]{1,3}$/.test(r.id)&&['BUY','SELL'].includes(r.side)&&isInt(r.time_ms,1)&&r.time_ms<=head.time_ms,'Malformed stored fill');
    return {trade_id:r.id,price:ratio(positive(r.base),positive(r.quote)),base_volume:fmt(positive(r.base)),quote_volume:fmt(positive(r.quote)),timestamp:r.time_ms,type:r.side.toLowerCase()};
   });
   const [base,quote]=name.split('_');
   markets[name]={ticker_id:name,base_currency:base,quote_currency:quote,type:'spot',base_volume:fmt(b),quote_volume:fmt(q),trade_count:n,high:hi?ratio(hi.b,hi.q):null,low:lo?ratio(lo.b,lo.q):null,last_price:tr[0]?.price??null,last_trade_timestamp:tr[0]?.timestamp??null,trades:tr};
  }
  // Routes are not additional executable direct-leg turnover; no synthetic volume exported.
  let routeCount=0,routeB=0n,routeQ=0n,routeDust=0n;
  const routeRows=db.prepare('SELECT routes.id,routes.height,payload FROM routes JOIN blocks USING(height) WHERE time_ms>? AND time_ms<=? ORDER BY routes.height');
  const routeNum=(x,zero=false)=>{assert(typeof x==='string'&&/^(0|[1-9][0-9]{0,23})$/.test(x),'Invalid route atomic amount');const n=BigInt(x);assert(zero||n>0n,'Nonpositive route amount');return n};
  for(const row of routeRows.iterate(head.time_ms-DAY,head.time_ms)){
   assert(++examined<=maxRows,'Window row budget exceeded');
   const r=JSON.parse(row.payload);
   assert(/^[0-9A-F]{64}:route$/.test(row.id)&&r.id===row.id&&r.height===row.height&&r.pair==='BNB_USDT'&&['BUY','SELL'].includes(r.side),'Malformed route candidate');
   const root=row.id.slice(0,64);
   assert(db.prepare('SELECT 1 FROM roots WHERE hash=? AND height=?').get(root,row.height),'Missing route root');
   const acquired=routeNum(r.hop1XpxAtomic),spent=routeNum(r.hop2XpxAtomic),dust=routeNum(r.dustXpxAtomic,true);
   const b=routeNum(r.baseAtomic),q=routeNum(r.quoteAtomic);
   assert(acquired-spent===dust,'Inconsistent route XPX flow');
   const legs=db.prepare('SELECT pair,base,quote,side,inner_index FROM fills WHERE height=? AND id>=? AND id<? ORDER BY inner_index LIMIT 511').all(row.height,root+':',root+';');
   assert(legs.length<=510,'Route leg budget exceeded');
   const firstPair=r.side==='BUY'?'XPX_USDT':'XPX_BNB',secondPair=r.side==='BUY'?'XPX_BNB':'XPX_USDT';
   const firstLegs=legs.filter(l=>l.inner_index===0),secondLegs=legs.filter(l=>l.inner_index===1);
   const total=(arr,k)=>arr.reduce((n,l)=>n+positive(l[k]),0n);
   assert(firstLegs.length&&secondLegs.length&&firstLegs.length+secondLegs.length===legs.length&&firstLegs.every(l=>l.pair===firstPair&&l.side==='BUY')&&secondLegs.every(l=>l.pair===secondPair&&l.side==='SELL'),'Route leg mismatch');
   assert(total(firstLegs,'base')===acquired&&total(secondLegs,'base')===spent&&total(r.side==='BUY'?secondLegs:firstLegs,'quote')===b&&total(r.side==='BUY'?firstLegs:secondLegs,'quote')===q,'Route amount mismatch');
   routeCount++;routeB+=b;routeQ+=q;routeDust+=dust;
  }
  db.exec('COMMIT');
  return {status:'LOCAL_WINDOW_READY',network:config.network,checkpoint:{height:head.height,hash:head.hash,timestamp:head.time_ms},coverageStartMs:first.time_ms,observedAtMs:observed,markets,routeDiagnostics:{pair:'BNB_USDT',candidateCount:routeCount,candidateBaseVolume:fmt(routeB),candidateQuoteVolume:fmt(routeQ),candidateXpxDust:fmt(routeDust),status:'WITHHELD_PENDING_ATTRIBUTION'},publicationAllowed:false};
 }catch(e){return {status:'WINDOW_UNAVAILABLE',reason:String(e.message||e),publicationAllowed:false}}finally{db?.close()}
}
