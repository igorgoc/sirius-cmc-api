/** Dedicated public cache reader candidate. Synthetic-only, GET-only, no fetch.
 * No writer or default trust anchor. No Cloudflare deployment performed.
 */
import {readSignedFixtureEnvelope} from './signed-cache.mjs';
import {handleRequest} from './market-data.mjs';
export const FIXTURE_CACHE_KEY='market-data:v0.7.1:testnet2:signed-fixture';
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Sirius-Data-Mode':'TESTNET2-FIXTURE'};
const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers});
export async function signedWorkerFetch(request,env,{now=Date.now()}={}){
 if(request.method!=='GET')return reply(405,{error:'READ_ONLY'});
 try{
  const u=new URL(request.url);
  const allowed=new Set(['/health','/summary','/ticker','/pairs','/trades','/orderbook']);
  if(!allowed.has(u.pathname))return reply(404,{error:'NOT_FOUND'});
  const params=new Set(),perPair=u.pathname==='/trades'||u.pathname==='/orderbook';
  for(const [key] of u.searchParams){
   if(params.has(key)||!perPair||!['ticker_id','limit'].includes(key))return reply(400,{error:'INVALID_QUERY'});
   params.add(key);
  }
  if(typeof env?.MARKET_SNAPSHOT_TESTNET?.get!=='function'||typeof env?.FIXTURE_PUBLISHER_PUBLIC_KEY!=='string')return reply(503,{error:'CACHE_UNAVAILABLE'});
  const raw=await env.MARKET_SNAPSHOT_TESTNET.get(FIXTURE_CACHE_KEY);
  const snapshot=await readSignedFixtureEnvelope(raw,env.FIXTURE_PUBLISHER_PUBLIC_KEY,now);
  const r=handleRequest(snapshot,{method:'GET',path:u.pathname,query:Object.fromEntries(u.searchParams),now});
  return new Response(JSON.stringify(r.body),{status:r.status,headers:r.headers});
 }catch{return reply(503,{error:'SNAPSHOT_UNAVAILABLE'})}
}
export default {fetch:signedWorkerFetch};
