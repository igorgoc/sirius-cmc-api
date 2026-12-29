/** Separate optional submission Worker. Authenticated before reading body.
 * Workers.dev/preview disabled by example config; private route only after
 * separate approval. Signed-envelope validation remains in the cache authority.
 */
import {MAX_BYTES,hash} from './market.mjs';
import {sha256,cacheName} from './publish.mjs';
const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});
const equal=(a,b)=>{if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0};
async function boundedBody(request){
 const len=request.headers.get('content-length');
 if(len!==null&&(!/^\d+$/.test(len)||Number(len)>MAX_BYTES))throw Error('Body limit');
 if(!request.body)throw Error('Missing body');
 const reader=request.body.getReader(),chunks=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX_BYTES){await reader.cancel();throw Error('Body limit')}chunks.push(value)}}
 finally{reader.releaseLock()}
 const b=new Uint8Array(total);let offset=0;for(const c of chunks){b.set(c,offset);offset+=c.byteLength}
 return new TextDecoder('utf-8',{fatal:true}).decode(b);
}
export async function ingest(request,env){
 if(env?.CMC_INGRESS_ENABLED!=='true'||!['rehearsal','production'].includes(env.CMC_INGRESS_MODE)||!hash(env.CMC_INGRESS_TOKEN_SHA256))return reply(503,{error:'INGRESS_DISABLED'});
 const u=new URL(request.url);
 if(u.pathname!=='/publish'||u.search)return reply(404,{error:'NOT_FOUND'});
 if(request.method!=='POST')return reply(405,{error:'POST_REQUIRED'});
 const auth=request.headers.get('authorization')??'',m=/^Bearer ([A-Za-z0-9_-]{43,128})$/.exec(auth);
 if(!m||!equal(await sha256(m[1]),env.CMC_INGRESS_TOKEN_SHA256))return reply(401,{error:'UNAUTHORIZED'});
 if(!/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')??''))return reply(415,{error:'JSON_REQUIRED'});
 let raw;try{raw=await boundedBody(request)}catch{return reply(413,{error:'INVALID_OR_OVERSIZED_BODY'})}
 try{
  const stub=env.MARKET_CACHE.get(env.MARKET_CACHE.idFromName(cacheName(env.CMC_INGRESS_MODE)));
  const r=await stub.commit(raw);
  if(!['COMMITTED','ALREADY_COMMITTED'].includes(r?.status)||r.mode!==env.CMC_INGRESS_MODE||!hash(r.envelopeHash))return reply(503,{error:'SUBMISSION_UNCONFIRMED'});
  return reply(200,{status:r.status,sequence:r.sequence,mode:r.mode,envelopeHash:r.envelopeHash});
 }catch{return reply(503,{error:'SUBMISSION_UNCONFIRMED'})}
}
export default {fetch:ingest};
