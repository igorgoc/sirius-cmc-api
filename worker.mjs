/** Cloudflare-compatible READ-ONLY fixture cache handler. No source requests. */
import {handleRequest} from './market-data.mjs';
import {readEnvelope} from './snapshot-envelope.mjs';
const hdr={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Sirius-Data-Mode':'TESTNET2-FIXTURE'};
const respond=(status,obj)=>new Response(JSON.stringify(obj),{status,headers:hdr});
export async function workerFetch(request,env,{now=Date.now()}={}){
 if(request.method!=='GET')return respond(405,{error:'READ_ONLY'});
 try{
  // Binding must point only to a Testnet fixture cache. No public writer.
  if(!env?.MARKET_SNAPSHOT_TESTNET||typeof env.MARKET_SNAPSHOT_TESTNET.get!=='function')return respond(503,{error:'CACHE_UNAVAILABLE'});
  const raw=await env.MARKET_SNAPSHOT_TESTNET.get('market-data:v0.3:testnet2:fixture');
  if(typeof raw!=='string'||raw.length>2_000_000)return respond(503,{error:'SNAPSHOT_UNAVAILABLE'});
  const s=await readEnvelope(raw,now);
  const u=new URL(request.url);
  const r=handleRequest(s,{method:'GET',path:u.pathname,query:Object.fromEntries(u.searchParams),now});
  return new Response(JSON.stringify(r.body),{status:r.status,headers:r.headers});
 }catch{return respond(503,{error:'SNAPSHOT_UNAVAILABLE'})}
}
export default {fetch:workerFetch};
