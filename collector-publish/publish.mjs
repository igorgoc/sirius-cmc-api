/** Signed snapshot authorization, durable cache and read-only serving.
 * No blockchain fetch, deployment or wallet keys.
 */
import {configPolicy,deriveMarket,check,int,hash,sameAnchor,MAX_BYTES,MAX_TTL} from './market.mjs';
const enc=new TextEncoder(),hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('').toUpperCase();
export const sha256=async v=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(v))));
const b64=x=>btoa(String.fromCharCode(...x));
function bytes(s,n){check(typeof s==='string'&&s.length===4*Math.ceil(n/3)&&/^[A-Za-z0-9+/]+={0,2}$/.test(s),'Invalid signing material');const b=Uint8Array.from(atob(s),x=>x.charCodeAt(0));check(b.length===n&&b64(b)===s,'Noncanonical signing material');return b}
export function encodeKey(x){check(x instanceof Uint8Array&&x.length===32,'Invalid public key');return b64(x)}
const scope=mode=>'sirius-cmc:v0.8.4:'+mode;
const fingerprint=p=>sha256(JSON.stringify(p));
export async function makeEnvelope(snapshot,{env,sequence,key,now=Date.now()}){
 const p=configPolicy(env);check(int(sequence,p.minSequence)&&key?.type==='private'&&key.algorithm?.name==='Ed25519','Invalid signer or sequence');
 deriveMarket(snapshot,p,now);
 const payload=JSON.stringify({scope:scope(p.mode),keyId:p.keyId,sequence,snapshot});
 check(enc.encode(payload).length<=MAX_BYTES-512,'Payload limit');
 const signature=b64(new Uint8Array(await crypto.subtle.sign('Ed25519',key,enc.encode(payload))));
 const raw=JSON.stringify({payload,signature});check(enc.encode(raw).length<=MAX_BYTES,'Envelope limit');
 // Confirm this key is the configured publisher before delivering artifact.
 await verifyEnvelope(raw,env,now);return raw;
}
export async function verifyEnvelope(raw,env,now=Date.now()){
 const p=configPolicy(env);check(typeof raw==='string'&&raw.length<=MAX_BYTES&&enc.encode(raw).length<=MAX_BYTES,'Envelope limit');
 const e=JSON.parse(raw);check(e&&typeof e.payload==='string'&&typeof e.signature==='string','Invalid envelope');
 const key=await crypto.subtle.importKey('raw',bytes(p.publicKey,32),'Ed25519',false,['verify']);
 check(await crypto.subtle.verify('Ed25519',key,bytes(e.signature,64),enc.encode(e.payload)),'Signature rejected');
 const v=JSON.parse(e.payload);check(v.scope===scope(p.mode)&&v.keyId===p.keyId&&int(v.sequence,p.minSequence),'Wrong scope, key or sequence');
 const {tradeContent,...model}=deriveMarket(v.snapshot,p,now);
 return {policy:p,policyHash:await fingerprint(p),sequence:v.sequence,snapshot:v.snapshot,model,tradeHash:await sha256(JSON.stringify(tradeContent)),envelopeHash:await sha256(raw),modelHash:await sha256(JSON.stringify(model))};
}
/** A single SQLite Durable Object is the transactional cache authority.
 * Do not reset storage or deploy an older writer against this namespace.
 */
export async function commitSnapshot(storage,raw,env,now=Date.now()){
 const v=await verifyEnvelope(raw,env,now),s=v.snapshot;
 return storage.transaction(async tx=>{
  const old=await tx.get('market');
  if(old!==undefined){
   check(old&&int(old.sequence,1)&&hash(old.envelopeHash)&&hash(old.tradeHash)&&old.mode===v.policy.mode&&old.checkpoint&&int(old.generatedAtMs,1),'Invalid durable cache state');
   if(v.sequence===old.sequence&&v.envelopeHash===old.envelopeHash&&v.policyHash===old.policyHash)return {status:'ALREADY_COMMITTED',sequence:v.sequence,mode:v.policy.mode,envelopeHash:v.envelopeHash};
   check(v.sequence>old.sequence&&s.generatedAtMs>=old.generatedAtMs,'Replayed or older publication');
   check(sameAnchor(s.previousCheckpoint,old.checkpoint)&&s.checkpoint.height>=old.checkpoint.height&&s.checkpoint.timestampMs>=old.checkpoint.timestampMs,'Previous checkpoint mismatch');
   check(s.bookCheckpoint.height>=old.bookCheckpoint.height&&s.bookCheckpoint.timestampMs>=old.bookCheckpoint.timestampMs&&(s.bookCheckpoint.height!==old.bookCheckpoint.height||sameAnchor(s.bookCheckpoint,old.bookCheckpoint)),'Book rollback requires manual review');
   if(s.checkpoint.height===old.checkpoint.height)check(sameAnchor(s.checkpoint,old.checkpoint)&&v.tradeHash===old.tradeHash,'Same-height trade history changed; stop and reconcile');
  }else check(s.previousCheckpoint===null&&v.sequence===v.policy.minSequence,'Explicit bootstrap sequence required');
  // Cache only the derived public model. Signed full rows are intentionally not served.
  await tx.put('market',{mode:v.policy.mode,sequence:v.sequence,policyHash:v.policyHash,envelopeHash:v.envelopeHash,tradeHash:v.tradeHash,modelHash:v.modelHash,generatedAtMs:s.generatedAtMs,expiresAtMs:s.expiresAtMs,checkpoint:s.checkpoint,bookCheckpoint:s.bookCheckpoint,model:v.model});
  return {status:'COMMITTED',sequence:v.sequence,mode:v.policy.mode,envelopeHash:v.envelopeHash};
 });
}
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const reply=(status,body,more={})=>new Response(JSON.stringify(body),{status,headers:{...headers,...more}});
export async function readMarket(request,storage,env,now=Date.now()){
 if(request.method!=='GET')return reply(405,{error:'READ_ONLY'},{Allow:'GET'});
 try{
  const path=new URL(request.url),perPair=['/trades','/orderbook'].includes(path.pathname);
  if(!['/health','/pairs','/summary','/ticker','/trades','/orderbook'].includes(path.pathname))return reply(404,{error:'NOT_FOUND'});
  const seen=new Set();for(const [k] of path.searchParams){if(seen.has(k)||!perPair||!['ticker_id','limit'].includes(k))return reply(400,{error:'INVALID_QUERY'});seen.add(k)}
  if(perPair&&(!path.searchParams.has('ticker_id')||!path.searchParams.get('ticker_id')))return reply(400,{error:'MISSING_PAIR'});
  const size=path.searchParams.get('limit')??(path.pathname==='/trades'?'50':'20');
  if(perPair&&(!/^[1-9][0-9]{0,2}$/.test(size)||Number(size)>200))return reply(400,{error:'INVALID_LIMIT'});
  const p=configPolicy(env),r=await storage.get('market'),fp=await fingerprint(p);
  check(r&&r.mode===p.mode&&r.policyHash===fp&&int(r.sequence,p.minSequence)&&int(r.generatedAtMs,1,now)&&int(r.expiresAtMs,now+1,r.generatedAtMs+MAX_TTL)&&r.checkpoint&&r.bookCheckpoint&&int(r.checkpoint.timestampMs,1,now)&&int(r.bookCheckpoint.timestampMs,1,now)&&r.expiresAtMs<=Math.min(r.checkpoint.timestampMs,r.bookCheckpoint.timestampMs)+MAX_TTL,'Cache unavailable or stale');
  check(hash(r.modelHash)&&await sha256(JSON.stringify(r.model))===r.modelHash,'Cache checksum mismatch');
  const mark={'X-Sirius-Data-Mode':p.mode==='production'?'MAINNET-OPERATOR-APPROVED':'TESTNET2-SYNTHETIC','X-Sirius-Sequence':String(r.sequence),'X-Sirius-Trade-As-Of-Ms':String(r.checkpoint.timestampMs),'X-Sirius-Book-As-Of-Ms':String(r.bookCheckpoint.timestampMs),'X-Sirius-Expires-At-Ms':String(r.expiresAtMs),...(p.mode==='rehearsal'?{'X-Robots-Tag':'noindex, nofollow'}:{})};
  if(path.pathname==='/health')return reply(200,{status:'ready',mode:p.mode,sequence:r.sequence,tradeHeight:r.checkpoint.height,bookHeight:r.bookCheckpoint.height,expiresAtMs:r.expiresAtMs},mark);
  if(path.pathname==='/summary'||path.pathname==='/ticker')return reply(200,r.model.summary,mark);
  if(path.pathname==='/pairs')return reply(200,r.model.pairs,mark);
  const pair=path.searchParams.get('ticker_id');
  // Routed market remains intentionally withheld (no synthetic depth).
  if(['BNB_USDT','wBNB_wUSDT'].includes(pair))return reply(503,{error:'ROUTED_MARKET_NOT_VERIFIED'},mark);
  if(!Object.hasOwn(r.model.trades,pair))return reply(404,{error:'PAIR_UNAVAILABLE'},mark);
  const n=Number(size),b=r.model.orderbooks[pair];
  if(path.pathname==='/trades')return reply(200,r.model.trades[pair].slice(0,n),mark);
  return reply(200,{...b,bids:b.bids.slice(0,n),asks:b.asks.slice(0,n)},mark);
 }catch{return reply(503,{error:'SNAPSHOT_UNAVAILABLE'})}
}
export const cacheName=mode=>mode==='production'?'mainnet-approved-v084':'testnet2-rehearsal-v084';
export default {async fetch(request,env){
 if(request.method!=='GET')return reply(405,{error:'READ_ONLY'},{Allow:'GET'});
 try{const p=configPolicy(env);return await env.MARKET_CACHE.get(env.MARKET_CACHE.idFromName(cacheName(p.mode))).fetch(request)}
 catch{return reply(503,{error:'SNAPSHOT_UNAVAILABLE'})}
}};
