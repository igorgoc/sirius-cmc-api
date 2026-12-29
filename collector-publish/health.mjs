/** Offline health-response check for a separately authorized uptime monitor.
 * No probing, URLs or scheduling. This checks cache delivery, not chain health.
 */
import {int,MAX_TTL} from './market.mjs';
export async function assessHealth(response,{mode,now=Date.now()}){
 try{
  if(!['rehearsal','production'].includes(mode)||!int(now,1)||response.status!==200)return {status:'DOWN',reason:'CACHE_UNAVAILABLE'};
  const expected=mode==='production'?'MAINNET-OPERATOR-APPROVED':'TESTNET2-SYNTHETIC';
  const b=await response.json(),trade=Number(response.headers.get('X-Sirius-Trade-As-Of-Ms')),book=Number(response.headers.get('X-Sirius-Book-As-Of-Ms')),expiry=Number(response.headers.get('X-Sirius-Expires-At-Ms'));
  if(response.headers.get('X-Sirius-Data-Mode')!==expected||b.status!=='ready'||b.mode!==mode||!int(b.sequence,1)||String(b.sequence)!==response.headers.get('X-Sirius-Sequence')||!int(b.tradeHeight,1)||!int(b.bookHeight,b.tradeHeight,b.tradeHeight+16)||!int(trade,1,now)||!int(book,trade,now)||!int(expiry,now+1,Math.min(trade,book)+MAX_TTL)||expiry!==b.expiresAtMs)return {status:'DOWN',reason:'INVALID_OR_STALE_HEALTH'};
  return {status:'UP',mode,sequence:b.sequence,expiresInMs:expiry-now,scope:'SIGNED_CACHE_DELIVERY_ONLY'};
 }catch{return {status:'DOWN',reason:'INVALID_OR_STALE_HEALTH'}}
}
