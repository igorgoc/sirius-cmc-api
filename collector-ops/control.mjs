/** Durable offline operations rehearsal. No live transport, scheduler or deploy hooks. */
import {DatabaseSync} from 'node:sqlite';
import {openSync,closeSync,existsSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {assert,hostname,origin,isInt,digest} from '../collector/source.mjs';
const DAY=86400000;
function normalize(p){
 assert(p?.mode==='OFFLINE_REHEARSAL'&&Array.isArray(p.providers)&&p.providers.length===2,'Explicit offline two-provider policy required');
 const providers=p.providers.map(x=>{
  const url=origin(x.url),host=hostname(url);
  assert(host.endsWith('.invalid')&&isInt(x.maxPerDay,1,1000000)&&isInt(x.minSpacingMs,0,60000),'Only synthetic origins and bounded quotas supported');
  return {url,host,maxPerDay:x.maxPerDay,minSpacingMs:x.minSpacingMs};
 }).sort((a,b)=>a.host.localeCompare(b.host));
 assert(providers[0].host!==providers[1].host,'Distinct hostnames required');
 for(const k of ['maxCombinedPerDay','normalIntervalMs','failureBaseMs','failureMaxMs'])assert(isInt(p[k],1,k==='maxCombinedPerDay'?1000000:DAY),'Invalid operations policy');
 assert(p.failureBaseMs<=p.failureMaxMs,'Invalid backoff');
 return {mode:p.mode,providers,maxCombinedPerDay:p.maxCombinedPerDay,normalIntervalMs:p.normalIntervalMs,failureBaseMs:p.failureBaseMs,failureMaxMs:p.failureMaxMs};
}
const read=(db,k)=>db.prepare('SELECT value FROM state WHERE key=?').get(k)?.value;
const write=(db,k,v)=>db.prepare('INSERT INTO state VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k,String(v));
function transact(db,f){db.exec('BEGIN IMMEDIATE');try{const v=f();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}}
export function initializeControl(path,policy,now){
 const p=normalize(policy);assert(isInt(now,1),'Invalid clock');
 // Never recreate a missing ledger implicitly or overwrite an existing one.
 const fd=openSync(path,'wx',0o600);closeSync(fd);
 const db=new DatabaseSync(path);
 try{
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE state(key TEXT PRIMARY KEY,value TEXT NOT NULL) STRICT; CREATE TABLE attempts(id INTEGER PRIMARY KEY,host TEXT NOT NULL,at_ms INTEGER NOT NULL) STRICT; CREATE INDEX attempts_time ON attempts(at_ms); CREATE INDEX attempts_host_time ON attempts(host,at_ms);');
  transact(db,()=>{write(db,'policy',digest(p));write(db,'clock',now);write(db,'next',now);write(db,'failures',0);write(db,'active','');write(db,'status','INITIALIZED')});
 }finally{db.close()}
}
export class OfflineControl {
 #path;#p;
 constructor(path,policy){this.#path=path;this.#p=normalize(policy)}
 #db(fn){
  assert(existsSync(this.#path),'Operations ledger missing: stop and reconcile');
  // readWrite flag is not an SQLite open mode in DatabaseSync; existence is checked
  // before opening, and the required policy/schema also prevents silent initialization.
  const db=new DatabaseSync(this.#path);
  try{db.exec('PRAGMA busy_timeout=1000; PRAGMA synchronous=FULL');return transact(db,()=>{assert(read(db,'policy')===digest(this.#p),'Operations policy mismatch');return fn(db)})}finally{db.close()}
 }
 #clock(db,now){const prev=Number(read(db,'clock'));assert(isInt(prev,1)&&isInt(now,prev,Number.MAX_SAFE_INTEGER-DAY),'Clock rollback or invalid clock');write(db,'clock',now)}
 #next(db,now,retry){const prior=Number(read(db,'failures'));assert(isInt(prior,0,1000000),'Invalid retry state');const n=retry?Math.min(prior+1,1000000):0;const delay=retry?Math.min(this.#p.failureMaxMs,this.#p.failureBaseMs*2**Math.min(n-1,30)):this.#p.normalIntervalMs;write(db,'failures',n);write(db,'next',now+delay);return now+delay}
 begin(now){
  return this.#db(db=>{
   this.#clock(db,now);const active=read(db,'active'),next=Number(read(db,'next'));
   assert(typeof active==='string'&&isInt(next,1),'Invalid control state');
   if(active)return {status:'INTERRUPTED_OR_ACTIVE',runId:active,publicationAllowed:false};
   if(now<next)return {status:'COOLDOWN',nextEligibleMs:next,publicationAllowed:false};
   const runId=randomUUID();write(db,'active',runId);write(db,'status','RUNNING');
   return {status:'STARTED',runId,publicationAllowed:false};
  });
 }
 reserve({runId,url,now}){
  const host=hostname(url),p=this.#p.providers.find(x=>x.host===host&&origin(url)===x.url);
  assert(p,'Origin not in policy');
  return this.#db(db=>{
   this.#clock(db,now);assert(typeof runId==='string'&&runId&&read(db,'active')===runId,'No active matching run');
   db.prepare('DELETE FROM attempts WHERE at_ms<=?').run(now-DAY);
   const total=db.prepare('SELECT COUNT(*) AS n FROM attempts').get().n;
   const row=db.prepare('SELECT COUNT(*) AS n, MAX(at_ms) AS last FROM attempts WHERE host=?').get(host);
   if(total>=this.#p.maxCombinedPerDay||row.n>=p.maxPerDay)return {allowed:false,reason:'ROLLING_QUOTA_EXHAUSTED'};
   if(row.last!==null&&now-row.last<p.minSpacingMs)return {allowed:false,reason:'MIN_SPACING'};
   db.prepare('INSERT INTO attempts(host,at_ms) VALUES(?,?)').run(host,now);
   return {allowed:true,host,remainingForHost:p.maxPerDay-row.n-1,remainingCombined:this.#p.maxCombinedPerDay-total-1};
  });
 }
 finish({runId,now,status}){
  assert(['CATCHING_UP','INSUFFICIENT_24H_HISTORY','DIAGNOSTIC_WINDOW_READY','DEGRADED','BUDGET_DEFERRED'].includes(status),'Invalid cycle outcome');
  return this.#db(db=>{
   this.#clock(db,now);assert(typeof runId==='string'&&runId&&read(db,'active')===runId,'No active matching run');
   const nextEligibleMs=this.#next(db,now,['DEGRADED','BUDGET_DEFERRED'].includes(status));write(db,'active','');write(db,'status',status);
   return {status,nextEligibleMs,publicationAllowed:false};
  });
 }
 recover({runId,now,confirmedStopped}){
  // This is an operator assertion, not a process liveness detector.
  assert(confirmedStopped===true,'Confirm previous process is stopped before recovery');
  return this.#db(db=>{
   this.#clock(db,now);assert(typeof runId==='string'&&runId&&read(db,'active')===runId,'No matching interrupted run');
   const nextEligibleMs=this.#next(db,now,true);write(db,'active','');write(db,'status','RECOVERED_INTERRUPTED');
   return {status:'RECOVERED_INTERRUPTED',nextEligibleMs,publicationAllowed:false};
  });
 }
 inspect(now){
  return this.#db(db=>{
   this.#clock(db,now);const counts={};
   for(const p of this.#p.providers)counts[p.host]=db.prepare('SELECT COUNT(*) AS n FROM attempts WHERE host=? AND at_ms>?').get(p.host,now-DAY).n;
   return {status:read(db,'status'),activeRunId:read(db,'active')||null,nextEligibleMs:Number(read(db,'next')),counts,combined:Object.values(counts).reduce((a,b)=>a+b,0),publicationAllowed:false};
  });
 }
}
/** Every attempted read is durably reserved BEFORE invoking fixture transport.
 * There are no refunds (timeouts may have reached provider). No real host allowed.
 */
export function budgetedFixtureTransport({control,runId,sourceOrigin,clock,transport}){
 const url=origin(sourceOrigin);assert(hostname(url).endsWith('.invalid')&&typeof clock==='function'&&typeof transport==='function'&&transport!==globalThis.fetch,'Explicit offline fixture transport required');
 return async (request,opts)=>{
  const u=new URL(request);assert(u.origin===url&&!u.username&&!u.password&&!u.hash&&opts?.method==='GET'&&opts.redirect==='error','Read-only fixture request refused');
  const reservation=control.reserve({runId,url,now:clock()});assert(reservation.allowed,reservation.reason);
  return transport(request,opts);
 };
}
