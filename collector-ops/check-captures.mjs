/** Local CLI. The mandatory guard disables global fetch even if future code changes. */
import '../offline-guard.mjs';
import {auditCaptureChunk,auditCaptureSequence,auditBookCapture} from './capture-audit.mjs';
const a=process.argv.slice(2);
if(['--chunk','--book'].includes(a[0])&&a.length===2||a[0]==='--sequence'&&a.length>=2&&a.length<=101){
 const r=a[0]==='--book'?await auditBookCapture({dir:a[1]}):a[0]==='--chunk'?await auditCaptureChunk({dir:a[1]}):await auditCaptureSequence({dirs:a.slice(1)});
 console.log(JSON.stringify(r,null,2));if(!r.status.endsWith('_RECONCILED'))process.exitCode=1;
}else{console.error('Offline usage: node collector-ops/check-captures.mjs --chunk <directory> OR --book <directory> OR --sequence <chronologically ordered directories>');process.exitCode=2}
