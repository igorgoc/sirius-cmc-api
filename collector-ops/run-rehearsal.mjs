/** One operator-invoked offline cycle. Never schedules itself. */
import {SiriusCollectorSource,assert,hostname} from '../collector/source.mjs';
import {collectCycle} from '../collector/collector.mjs';
import {budgetedFixtureTransport} from './control.mjs';
export async function rehearseCycle({control,dir,config,providers,clock}){
 assert(typeof clock==='function'&&Array.isArray(providers)&&providers.length===2&&providers.every(p=>hostname(p.url).endsWith('.invalid')&&typeof p.transport==='function'&&p.transport!==globalThis.fetch),'Offline fixture sources required');
 const startedAt=clock(),gate=control.begin(startedAt);
 if(gate.status!=='STARTED')return gate;
 const runId=gate.runId;let result,status;
 try{
  const sources=providers.map(p=>new SiriusCollectorSource({url:p.url,network:config.network,fetchFn:budgetedFixtureTransport({control,runId,sourceOrigin:p.url,clock,transport:p.transport}),maxRequests:config.maxRequestsPerSource??80,maxPages:config.maxPages??10,pageSize:config.pageSize??100,timeoutMs:config.timeoutMs??5000}));
  result=await collectCycle({dir,config,sources,now:startedAt});
  status=result.status==='FINALIZED_CHECKPOINT_STALE'?'DEGRADED':result.status;
  if(status==='DEGRADED'&&/ROLLING_QUOTA_EXHAUSTED|MIN_SPACING/.test(result.reason??''))status='BUDGET_DEFERRED';
 }catch{result={status:'DEGRADED',metrics:null,publicationAllowed:false};status='DEGRADED'}
 try{
  const end=control.finish({runId,now:clock(),status});
  return {...end,collector:result,publicationAllowed:false};
 }catch{
  // Never claim a successful run or expose metrics when the control commit fails.
  return {status:'CONTROL_COMMIT_FAILED',runId,collector:null,publicationAllowed:false};
 }
}
