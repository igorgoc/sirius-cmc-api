/**
 * Sirius DEX read-only market-data prototype.
 * No networking, signing, wallet access or chain execution.
 * Input must be an independently validated, complete snapshot.
 */
const DAY = 86_400_000;
const SCALE = 1_000_000n;
const PRICE_SCALE = 10n ** 24n;
const MAX_UINT64=(1n<<64n)-1n;
const PAIRS = Object.freeze({XPX_USDT:['XPX','USDT'], XPX_BNB:['XPX','BNB']});
const isPair = p => typeof p === 'string' && Object.hasOwn(PAIRS,p);
function requireThat(ok,msg) { if (!ok) throw new Error(msg); }
function units(s,zero=false) {
  requireThat(typeof s==='string' && /^(0|[1-9][0-9]{0,17})(\.[0-9]{1,6})?$/.test(s),'Invalid decimal quantity');
  const [whole,fraction='']=s.split('.');
  const n=BigInt(whole)*SCALE+BigInt(fraction.padEnd(6,'0'));
  requireThat(zero?n>=0n:n>0n,'Quantity must be positive'); return n;
}
function priceUnits(s) {
  requireThat(typeof s==='string' && /^(0|[1-9][0-9]{0,17})(\.[0-9]{1,24})?$/.test(s),'Invalid book price');
  const [whole,fraction='']=s.split('.');
  const n=BigInt(whole)*PRICE_SCALE+BigInt(fraction.padEnd(24,'0'));
  requireThat(n>0n,'Price must be positive'); return n;
}
function fmt(n,decimals=6) {
  const scale=10n**BigInt(decimals), fraction=(n%scale).toString().padStart(decimals,'0').replace(/0+$/,'');
  return (n/scale).toString()+(fraction?'.'+fraction:'');
}
function price(b,q) { return fmt(q*PRICE_SCALE/b,24); }
const ms = x => Number.isSafeInteger(x)&&x>=0;
function cmpRatio(a,b) { const diff=a.q*b.b-b.q*a.b; return diff<0n?-1:diff>0n?1:0; }
function canonicalTrade(t,asOf,coverageStart) {
  requireThat(t && isPair(t.pair) && t.confirmed===true && t.finalityVerified===true,'Unverified or unsupported fill');
  requireThat(typeof t.txHash==='string'&&/^[A-Fa-f0-9]{64}$/.test(t.txHash),'Invalid transaction identity');
  requireThat(Number.isSafeInteger(t.fillIndex)&&t.fillIndex>=0&&t.fillIndex<=65535,'Invalid fill index');
  requireThat(Number.isSafeInteger(t.blockHeight)&&t.blockHeight>0,'Invalid block height');
  requireThat(Number.isSafeInteger(t.transactionIndex)&&t.transactionIndex>=0,'Invalid canonical transaction index');
  requireThat(ms(t.timestampMs)&&t.timestampMs>=coverageStart&&t.timestampMs<=asOf,'Invalid fill timestamp');
  requireThat(t.side==='buy'||t.side==='sell','Invalid taker side');
  const b=units(t.baseAmount),q=units(t.quoteAmount);
  requireThat(b<=MAX_UINT64&&q<=MAX_UINT64,'Fill exceeds uint64');
  return {id:t.txHash.toUpperCase()+':'+t.fillIndex, pair:t.pair, b,q, height:t.blockHeight, transactionIndex:t.transactionIndex, fillIndex:t.fillIndex, timestamp:t.timestampMs, side:t.side};
}
function normalizedBook(book) {
  requireThat(book && book.confirmedOnly===true && Array.isArray(book.bids)&&Array.isArray(book.asks),'Missing confirmed orderbook');
  function levels(rows,dir) {
    requireThat(rows.length<=1000,'Too many levels');
    const aggregate=new Map();
    for(const row of rows) {
      requireThat(Array.isArray(row)&&row.length===2,'Invalid book level');
      const p=priceUnits(row[0]), q=units(row[1]);
      aggregate.set(p,(aggregate.get(p)||0n)+q);
    }
    return [...aggregate].sort((a,b)=>a[0]===b[0]?0:(a[0]<b[0]?-dir:dir)).map(([p,q])=>[fmt(p,24),fmt(q)]);
  }
  return {bids:levels(book.bids,-1),asks:levels(book.asks,1)};
}
export function buildSnapshot(input,{now=Date.now(),maxAgeMs=120000,allowFixture=false}={}) {
  requireThat(input&&input.schemaVersion===1&&input.network==='testnet2'&&input.fixture===true&&allowFixture===true,'Prototype accepts explicit Testnet 2 fixtures only');
  requireThat(ms(now)&&Number.isSafeInteger(maxAgeMs)&&maxAgeMs>0&&maxAgeMs<=600000,'Invalid clock/TTL');
  const a=input.asOfMs;
  requireThat(ms(a)&&a<=now&&now-a<maxAgeMs&&Number.isSafeInteger(a+maxAgeMs),'Snapshot stale or future');
  requireThat(ms(input.coverageStartMs)&&input.coverageStartMs<=a-DAY&&input.coverageEndMs===a&&input.complete===true,'Incomplete 24-hour coverage');
  requireThat(Array.isArray(input.trades)&&input.trades.length<=100000,'Invalid fill array');
  const seen=new Map();
  for(const raw of input.trades){
    const t=canonicalTrade(raw,a,input.coverageStartMs), prior=seen.get(t.id);
    if(prior) {
      requireThat(prior.pair===t.pair&&prior.b===t.b&&prior.q===t.q&&prior.height===t.height&&prior.transactionIndex===t.transactionIndex&&prior.timestamp===t.timestamp&&prior.side===t.side,'Conflicting duplicate fill');
    } else seen.set(t.id,t);
  }
  const summary={}, trades={}, books={};
  for(const [pair,[base,quote]] of Object.entries(PAIRS)){
    const all=[...seen.values()].filter(t=>t.pair===pair).sort((a,b)=>b.height-a.height||b.transactionIndex-a.transactionIndex||b.fillIndex-a.fillIndex||a.id.localeCompare(b.id));
    const window=all.filter(t=>t.timestamp>a-DAY);
    const book=normalizedBook(input.books?.[pair]);
    books[pair]={ticker_id:pair,timestamp:a,...book};
    let vb=0n,vq=0n;
    for(const t of window){vb+=t.b;vq+=t.q;}
    const prices=window.length?[...window].sort(cmpRatio):[];
    summary[pair]={ticker_id:pair,base_currency:base,quote_currency:quote,type:'spot',
      last_price:all.length?price(all[0].b,all[0].q):null,
      base_volume:fmt(vb),quote_volume:fmt(vq),
      high:prices.length?price(prices.at(-1).b,prices.at(-1).q):null,
      low:prices.length?price(prices[0].b,prices[0].q):null,
      bid:book.bids[0]?.[0]??null,ask:book.asks[0]?.[0]??null,
      trade_count:window.length,last_trade_timestamp:all[0]?.timestamp??null};
    trades[pair]=all.slice(0,200).map(t=>({trade_id:t.id,price:price(t.b,t.q),base_volume:fmt(t.b),quote_volume:fmt(t.q),timestamp:t.timestamp,type:t.side}));
  }
  return {schemaVersion:1,network:'testnet2',fixture:true,asOfMs:a,expiresAtMs:a+maxAgeMs,summary,trades,books};
}
export function handleRequest(snapshot,{method='GET',path='/',query={},now=Date.now()}={}) {
  const reply=(status,body) => ({status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Sirius-Data-Mode':'TESTNET2-FIXTURE',...(status===200&&snapshot?{'X-Sirius-As-Of-Ms':String(snapshot.asOfMs),'X-Sirius-Window-Start-Ms':String(snapshot.asOfMs-DAY),'X-Sirius-Expires-At-Ms':String(snapshot.expiresAtMs)}:{})},body});
  if(method!=='GET')return reply(405,{error:'READ_ONLY'});
  if(!snapshot||snapshot.network!=='testnet2'||snapshot.fixture!==true||!ms(now)||now<snapshot.asOfMs||now>=snapshot.expiresAtMs)return reply(503,{error:'SNAPSHOT_UNAVAILABLE_OR_STALE'});
  if(path==='/health')return reply(200,{status:'demo',network:snapshot.network,fixture:true,asOfMs:snapshot.asOfMs});
  if(path==='/summary'||path==='/ticker')return reply(200,Object.values(snapshot.summary));
  if(path==='/pairs')return reply(200,Object.entries(PAIRS).map(([ticker_id,[base,quote]])=>({ticker_id,base,quote,type:'spot'})));
  if(path==='/trades'||path==='/orderbook'){
    if(!isPair(query.ticker_id))return reply(404,{error:'PAIR_UNAVAILABLE'});
    const raw=query.limit??(path==='/trades'?'50':'20');
    if(typeof raw!=='string'||!/^[1-9][0-9]{0,2}$/.test(raw)||Number(raw)>200)return reply(400,{error:'INVALID_LIMIT'});
    const limit=Number(raw);
    if(path==='/trades')return reply(200,snapshot.trades[query.ticker_id].slice(0,limit));
    const b=snapshot.books[query.ticker_id];
    return reply(200,{...b,bids:b.bids.slice(0,limit),asks:b.asks.slice(0,limit)});
  }
  return reply(404,{error:'NOT_FOUND'});
}
