/** Offline-only producer authentication experiment (WebCrypto Ed25519).
 * Publication key is a distinct application identity, NEVER a wallet key.
 * No network, secrets, or default production trust anchor included.
 */
import {validateFixtureSnapshot} from './snapshot-envelope.mjs';
const check=(v,m)=>{if(!v)throw new Error(m)};
const scope='sirius-cmc-api:v0.7.1:testnet2:fixture';
const enc=new TextEncoder();
const b64=bytes=>btoa(String.fromCharCode(...bytes));
function decode(s,len){check(typeof s==='string'&&s.length===4*Math.ceil(len/3)&&/^[A-Za-z0-9+/]+={0,2}$/.test(s),'Invalid encoded signing material');const v=Uint8Array.from(atob(s),x=>x.charCodeAt(0));check(v.length===len&&b64(v)===s,'Noncanonical signing material');return v}
const message=payload=>enc.encode(scope+'\n'+payload);
export function encodeFixturePublicKey(bytes){check(bytes instanceof Uint8Array&&bytes.length===32,'Expected Ed25519 public key');return b64(bytes)}
export async function makeSignedFixtureEnvelope(snapshot,privateKey,now=Date.now()){
 check(validateFixtureSnapshot(snapshot,now),'Invalid fixture snapshot');check(privateKey?.type==='private'&&privateKey.algorithm?.name==='Ed25519','Expected separate Ed25519 publication key');
 const payload=JSON.stringify(snapshot);check(payload.length<=1900000,'Fixture payload too large');
 const signature=new Uint8Array(await crypto.subtle.sign('Ed25519',privateKey,message(payload)));
 return JSON.stringify({schemaVersion:1,scope,payload,signature:b64(signature)});
}
export async function readSignedFixtureEnvelope(raw,pinnedPublicKey,now=Date.now()){
 check(typeof raw==='string'&&raw.length<=2000000,'Invalid signed envelope size');const obj=JSON.parse(raw);
 check(obj?.schemaVersion===1&&obj.scope===scope&&typeof obj.payload==='string','Invalid envelope scope');
 const key=await crypto.subtle.importKey('raw',decode(pinnedPublicKey,32),'Ed25519',false,['verify']);
 check(await crypto.subtle.verify('Ed25519',key,decode(obj.signature,64),message(obj.payload)),'Snapshot signature invalid');
 const snapshot=JSON.parse(obj.payload);check(validateFixtureSnapshot(snapshot,now),'Invalid or stale fixture snapshot');return snapshot;
}
