/** Operator-controlled publisher helper. Caller must durably save signed
 * envelope before submit, supply authorized transport, and retry identical
 * bytes on uncertain result (never silently advance sequence).
 */
import {verifyEnvelope} from './publish.mjs';
import {check} from './market.mjs';
export async function submitEnvelope(raw,{env,send,saveSigned,now=Date.now()}){
 check(typeof send==='function'&&send!==globalThis.fetch&&typeof saveSigned==='function','Explicit durable persistence and authorized transport required');
 const v=await verifyEnvelope(raw,env,now);
 await saveSigned({raw,sequence:v.sequence,envelopeHash:v.envelopeHash,mode:v.policy.mode});
 try{
  const response=await send(raw);
  if(response.status!==200)return {status:'UNKNOWN',sequence:v.sequence,envelopeHash:v.envelopeHash};
  const r=await response.json();
  if(!['COMMITTED','ALREADY_COMMITTED'].includes(r.status)||r.sequence!==v.sequence||r.mode!==v.policy.mode||r.envelopeHash!==v.envelopeHash)return {status:'UNKNOWN',sequence:v.sequence,envelopeHash:v.envelopeHash};
  return {status:r.status,sequence:v.sequence,envelopeHash:v.envelopeHash};
 }catch{return {status:'UNKNOWN',sequence:v.sequence,envelopeHash:v.envelopeHash}}
}
