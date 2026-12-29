/** Operator-controlled read-only candidate runner; no automatic networking.
 * The developer must approve the actual sources and deployment separately.
 */
import {readFileSync} from 'node:fs';
import {SiriusCollectorSource,assert,hostname} from './source.mjs';
import {collectCycle,inspectCollector} from './collector.mjs';
import {collectBookDiagnostics,combineLocalDiagnostics} from './orderbook.mjs';
const arg=process.argv.slice(2);
if(arg.length===2&&arg[0]==='--inspect'){
 console.log(JSON.stringify(inspectCollector(arg[1]),null,2));
}else{
 assert(arg.length===2&&arg[0]==='--approved-live-read-only'&&process.env.SIRIUS_CMC_ALLOW_LIVE_READONLY==='YES','No live requests enabled. Use offline tests or --inspect <dir>. Operator authorization required.');
 const cfg=JSON.parse(readFileSync(arg[1],'utf8'));
 assert(cfg?.publicationAllowed===false&&typeof cfg.dataDir==='string'&&cfg.dataDir.length>0&&Array.isArray(cfg.nodeOrigins)&&cfg.nodeOrigins.length===2,'Explicit non-publication config and two sources required');
 assert(hostname(cfg.nodeOrigins[0])!==hostname(cfg.nodeOrigins[1]),'Distinct source hostnames required');
 assert(cfg.collectBookDiagnostics===undefined||typeof cfg.collectBookDiagnostics==='boolean','Book diagnostics flag must be boolean');
 const makeSources=()=>cfg.nodeOrigins.map(url=>new SiriusCollectorSource({url,network:cfg.network,fetchFn:globalThis.fetch,maxRequests:cfg.maxRequestsPerSource,timeoutMs:cfg.timeoutMs,maxBytes:cfg.maxBytes,maxPages:cfg.maxPages,pageSize:cfg.pageSize}));
 const r=await collectCycle({dir:cfg.dataDir,config:cfg,sources:makeSources()});
 let book=null,diagnostic=null;
 if(cfg.collectBookDiagnostics===true&&r.status==='DIAGNOSTIC_WINDOW_READY'){
  const tradeAnchor={network:r.network,height:r.verifiedHeight,hash:r.verifiedBlockHash,timestampMs:r.verifiedTimeMs};
  book=await collectBookDiagnostics({sources:makeSources(),network:cfg.network,tradeAnchor,maxAgeMs:cfg.maxTipAgeMs});
  diagnostic=combineLocalDiagnostics({trade:r,book,maxAgeMs:cfg.maxTipAgeMs});
 }
 console.log(JSON.stringify({collector:r,book,diagnostic,publicationAllowed:false},null,2));
 if(r.status==='DEGRADED'||(book!==null&&diagnostic?.status!=='LOCAL_DIAGNOSTIC_ONLY'))process.exitCode=1;
}
