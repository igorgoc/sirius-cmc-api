/** Pure fixture-only asset evidence and notification scheduling. No I/O. */
const check=(v,m)=>{if(!v)throw new Error(m)};
const int=(v,min=0)=>Number.isSafeInteger(v)&&v>=min;
const U64=(1n<<64n)-1n;
function u64(raw){
 let n;
 if(Array.isArray(raw)&&raw.length===2&&raw.every(v=>int(v)&&v<=0xffffffff))n=BigInt(raw[0])+(BigInt(raw[1])<<32n);
 else if(typeof raw==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(raw))n=BigInt(raw);
 else throw new Error('Invalid exact uint64');
 check(n<=U64,'uint64 overflow');return n;
}
function mosaicId(raw){return typeof raw==='string'&&/^[0-9a-fA-F]{16}$/.test(raw)?raw.toUpperCase():u64(raw).toString(16).padStart(16,'0').toUpperCase()}
export function verifyFixtureAssetMetadata({fixture,assets,divisibility,responses}){
 check(fixture===true&&Array.isArray(responses)&&responses.length===3,'Explicit three-asset fixture evidence required');
 const symbols=['XPX','USDT','BNB'];
 check(symbols.every(k=>typeof assets?.[k]==='string'&&/^[0-9A-Fa-f]{16}$/.test(assets[k])&&divisibility?.[k]===6)&&new Set(symbols.map(k=>assets[k].toUpperCase())).size===3,'Invalid asset pins');
 const results={};
 for(const item of responses){
  const m=item?.mosaic;check(m&&Array.isArray(m.properties)&&m.properties.length>=2,'Missing mosaic metadata');
  const id=mosaicId(m.mosaicId),symbol=symbols.find(k=>assets[k].toUpperCase()===id);
  check(symbol&&!results[symbol],'Unexpected or duplicate mosaic ID');
  // v0.10.9 MosaicHttp reads divisibility at property index 1. Require that
  // index to be present rather than accepting the SDK's default-zero fallback.
  const prop=m.properties[1];check(prop&&u64(prop.value)===BigInt(divisibility[symbol]),'Mosaic divisibility mismatch');
  const owner=m.owner;check(typeof owner==='string'&&/^[0-9A-Fa-f]{64}$/.test(owner),'Invalid mosaic owner metadata');
  const supply=u64(m.supply);
  results[symbol]={mosaicId:id,divisibility:divisibility[symbol],owner:owner.toUpperCase(),supplyAtomic:supply.toString()};
 }
 return {fixture:true,assets:results,productionVerified:false,supplyIsCirculating:false};
}
/** A WebSocket new-block event is a wake hint only; never asserts finality,
 * never advances coverage and never initiates a request by itself. */
export function planFixtureWake({fixture,eventHeight,verifiedHeight,nowMs,lastWakeMs=null,minIntervalMs=15000,maxBlocksPerCycle=100}){
 check(fixture===true&&int(eventHeight,1)&&int(verifiedHeight)&&verifiedHeight<Number.MAX_SAFE_INTEGER&&int(nowMs)&&int(minIntervalMs,1000)&&minIntervalMs<=600000&&int(maxBlocksPerCycle,1)&&maxBlocksPerCycle<=5000,'Invalid fixture wake inputs');
 check(lastWakeMs===null||(int(lastWakeMs)&&lastWakeMs<=nowMs),'Invalid wake clock');
 const wake=eventHeight>verifiedHeight&&(lastWakeMs===null||nowMs-lastWakeMs>=minIntervalMs);
 return {fixture:true,wake,reason:eventHeight<=verifiedHeight?'NO_NEW_HINT':wake?'VERIFY_REST_TIP':'COOLDOWN',firstUnverifiedHeight:verifiedHeight+1,maxBlocksPerCycle,mayAdvanceCursor:false,finalityVerified:false};
}
