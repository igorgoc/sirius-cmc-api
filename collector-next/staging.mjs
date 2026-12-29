/** Signed, replay-resistant fixture staging. This module cannot publish Mainnet data. */
import {validateFixtureSnapshot} from '../snapshot-envelope.mjs';
import {handleRequest} from '../market-data.mjs';
const SCOPE='sirius-cmc-api:v0.8.2:testnet2:staging';
const LIMIT=2_000_000;
const enc=new TextEncoder();
const check=(v,m)=>{if(!v)throw Error(m)};
const int=(x,min=1)=>Number.isSafeInteger(x)&&x>=min;
const keyId=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(x);
const b64=x=>btoa(String.fromCharCode(...x));
function bytes(s,n){check(typeof s==='string'&&s.length===4*Math.ceil(n/3)&&/^[A-Za-z0-9+/]+={0,2}$/.test(s),'Invalid signing material');const b=Uint8Array.from(atob(s),x=>x.charCodeAt(0));check(b.length===n&&b64(b)===s,'Noncanonical signing material');return b}
function policy(env){
 check(env?.STAGING_ENABLED==='true'&&keyId(env.STAGING_KEY_ID)&&typeof env.STAGING_PUBLIC_KEY==='string','Staging disabled');
 return {id:env.STAGING_KEY_ID,publicKey:env.STAGING_PUBLIC_KEY};
}
export function encodePublicKey(x){check(x instanceof Uint8Array&&x.length===32,'Invalid public key');return b64(x)}
export async function makeStageEnvelope(snapshot,{sequence,key,signingKeyId,now=Date.now()}){
 check(int(sequence)&&keyId(signingKeyId)&&key?.type==='private'&&key.algorithm?.name==='Ed25519','Invalid publication identity');
 check(validateFixtureSnapshot(snapshot,now),'Only valid Testnet 2 fixtures accepted');
 const payload=JSON.stringify({scope:SCOPE,sequence,keyId:signingKeyId,snapshot});
 check(enc.encode(payload).length<=LIMIT-512,'Payload limit');
 const signature=b64(new Uint8Array(await crypto.subtle.sign('Ed25519',key,enc.encode(payload))));
 const raw=JSON.stringify({payload,signature});check(enc.encode(raw).length<=LIMIT,'Envelope limit');return raw;
}
export async function verifyStageEnvelope(raw,env,now=Date.now()){
 const p=policy(env);check(typeof raw==='string'&&raw.length<=LIMIT&&enc.encode(raw).length<=LIMIT,'Envelope limit');
 const e=JSON.parse(raw);check(e&&typeof e.payload==='string'&&typeof e.signature==='string','Invalid envelope');
 const key=await crypto.subtle.importKey('raw',bytes(p.publicKey,32),'Ed25519',false,['verify']);
 check(await crypto.subtle.verify('Ed25519',key,bytes(e.signature,64),enc.encode(e.payload)),'Invalid signature');
 const v=JSON.parse(e.payload);check(v.scope===SCOPE&&v.keyId===p.id&&int(v.sequence)&&validateFixtureSnapshot(v.snapshot,now),'Wrong scope, key, sequence or stale fixture');
 return v;
}
/** Single transactional storage authority; sequence floor survives key rotation and expiry.
 * Transaction callback must be serialized/atomic by adapter (Cloudflare Durable Object storage).
 */
export async function stageCommit(storage,raw,env,now=Date.now()){
 const v=await verifyStageEnvelope(raw,env,now);
 return storage.transaction(async tx=>{
  const old=await tx.get('record');
  if(old!==undefined)check(old&&int(old.sequence)&&int(old.asOfMs,0),'Corrupt stage state');
  check(!old||v.sequence>old.sequence,'Stale or replayed sequence');
  check(!old||v.snapshot.asOfMs>=old.asOfMs,'Older snapshot');
  await tx.put('record',{sequence:v.sequence,asOfMs:v.snapshot.asOfMs,raw});
  return {sequence:v.sequence,asOfMs:v.snapshot.asOfMs,mode:'FIXTURE_ONLY'};
 });
}
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Sirius-Data-Mode':'TESTNET2-FIXTURE','X-Robots-Tag':'noindex, nofollow'};
const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers});
export async function stageRead(request,storage,env,now=Date.now()){
 if(request.method!=='GET')return reply(405,{error:'READ_ONLY'});
 try{
  policy(env);
  const u=new URL(request.url),perPair=['/trades','/orderbook'].includes(u.pathname);
  if(!['/health','/pairs','/summary','/ticker','/trades','/orderbook'].includes(u.pathname))return reply(404,{error:'NOT_FOUND'});
  const seen=new Set();
  for(const [k] of u.searchParams){if(seen.has(k)||!perPair||!['ticker_id','limit'].includes(k))return reply(400,{error:'INVALID_QUERY'});seen.add(k)}
  const row=await storage.get('record');
  if(!row)return reply(503,{error:'SNAPSHOT_UNAVAILABLE'});
  const v=await verifyStageEnvelope(row.raw,env,now);
  check(v.sequence===row.sequence&&v.snapshot.asOfMs===row.asOfMs,'Storage mismatch');
  if(perPair&&u.searchParams.get('ticker_id')==='BNB_USDT')return reply(503,{error:'ROUTED_MARKET_NOT_VERIFIED'});
  const result=handleRequest(v.snapshot,{method:'GET',path:u.pathname,query:Object.fromEntries(u.searchParams),now});
  return new Response(JSON.stringify(result.body),{status:result.status,headers:{...result.headers,...headers}});
 }catch{return reply(503,{error:'SNAPSHOT_UNAVAILABLE'})}
}
export default {async fetch(request,env){
 if(request.method!=='GET')return reply(405,{error:'READ_ONLY'});
 try{policy(env);return await env.STAGE_STORE.get(env.STAGE_STORE.idFromName('fixture-only')).fetch(request)}
 catch{return reply(503,{error:'SNAPSHOT_UNAVAILABLE'})}
}};
