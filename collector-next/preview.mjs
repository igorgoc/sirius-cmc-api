/** Local diagnostic mapping only. Never a production snapshot or a fixture signer input. */
import {combineLocalDiagnostics} from '../collector/orderbook.mjs';
import {assert,isInt} from '../collector/source.mjs';
const direct=['XPX_USDT','XPX_BNB'];
const decimal=(x,max=24)=>typeof x==='string'&&new RegExp('^(0|[1-9][0-9]{0,40})(\\.[0-9]{1,'+max+'})?$').test(x);
export function buildLocalCmcPreview({window,book,now=Date.now(),maxAgeMs=120000}){
 try{
  assert(window?.status==='LOCAL_WINDOW_READY'&&window.publicationAllowed===false&&window.markets&&window.checkpoint&&isInt(now,1),'Missing local window');
  const trade={status:'DIAGNOSTIC_WINDOW_READY',publicationAllowed:false,network:window.network,verifiedHeight:window.checkpoint.height,verifiedBlockHash:window.checkpoint.hash,verifiedTimeMs:window.checkpoint.timestamp,coverageStartMs:window.coverageStartMs,observedAtMs:window.observedAtMs,metrics:window.markets};
  const combined=combineLocalDiagnostics({trade,book,now,maxAgeMs});
  assert(combined.status==='LOCAL_DIAGNOSTIC_ONLY','Book and window not corroborated together: '+(combined.reason??''));
  const ticker=[],pairs=[],trades={},orderbooks={};
  for(const name of direct){
   const m=window.markets[name],b=book.pairs[name],{trades:preview,...summary}=m;
   assert(m.ticker_id===name&&m.type==='spot'&&decimal(m.base_volume,6)&&decimal(m.quote_volume,6)&&Array.isArray(preview)&&preview.length<=200,'Invalid local market');
   assert(Array.isArray(b.bids)&&Array.isArray(b.asks)&&b.bids.length<=1000&&b.asks.length<=1000&&b.bid===(b.bids[0]?.[0]??null)&&b.ask===(b.asks[0]?.[0]??null),'Invalid local book');
   for(const row of [...b.bids,...b.asks])assert(Array.isArray(row)&&row.length===2&&decimal(row[0])&&decimal(row[1],6),'Invalid book level');
   pairs.push({ticker_id:name,base:m.base_currency,quote:m.quote_currency,type:'spot'});
   ticker.push({...summary,bid:b.bid,ask:b.ask});
   trades[name]=preview;
   orderbooks[name]={ticker_id:name,timestamp:book.bookTipTimestampMs,bids:b.bids,asks:b.asks};
  }
  return {status:'LOCAL_CMC_SHAPE_PREVIEW',network:window.network,publicationAllowed:false,fixture:false,tradeWindowEndMs:window.checkpoint.timestamp,bookAsOfMs:book.bookTipTimestampMs,summary:ticker,pairs,trades,orderbooks,withheld:[{ticker_id:'BNB_USDT',reason:'ROUTE_ATTRIBUTION_AND_DEPTH_UNVERIFIED'}],routeDiagnostics:window.routeDiagnostics};
 }catch(e){return {status:'PREVIEW_UNAVAILABLE',publicationAllowed:false,reason:String(e.message||e)}}
}
