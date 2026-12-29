// One-command developer evidence bundle. All subprocesses are offline fixtures.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('.', import.meta.url));
if (process.argv.length > 3) throw Error('Usage: npm run verify:offline -- NEW-RESULTS-DIRECTORY');
let dir;
if (process.argv[2]) {
  dir=resolve(process.argv[2]); mkdirSync(dir,{mode:0o700});
} else dir=mkdtempSync(join(tmpdir(),'sirius-cmc-verification-'));
const pkg = JSON.parse(readFileSync(join(root,'package.json'),'utf8'));
function run(args,name) {
  const r=spawnSync(process.execPath,['--import','./offline-guard.mjs',...args],{cwd:root,encoding:'utf8',timeout:120_000,maxBuffer:16*1024*1024});
  writeFileSync(join(dir,name),r.stdout??'');
  writeFileSync(join(dir,name+'.stderr'),r.stderr??'');
  if (r.error || r.status!==0) throw Error(name+' failed: '+(r.error?.message??r.status));
  return r.stdout;
}
try {
  const testFiles=pkg.scripts.test.split(' ').filter(x=>/^test-[a-z0-9-]+\.mjs$/.test(x));
  const tests=run(['--test','--test-reporter=tap',...testFiles],'test-run.txt');
  assert.match(tests,/^# tests 121$/m);
  assert.match(tests,/^# pass 121$/m);
  assert.match(tests,/^# fail 0$/m);
  assert.match(tests,/^# skipped 0$/m);
  assert.match(tests,/^# cancelled 0$/m);
  const x=JSON.parse(run(['demo-cmc-reader.mjs'],'reader-results.json'));
  assert.equal(x.fixture,true);
  const routes=['/health','/pairs','/summary','/ticker','/orderbook?ticker_id=XPX_USDT','/orderbook?ticker_id=XPX_BNB','/trades?ticker_id=XPX_USDT','/trades?ticker_id=XPX_BNB'];
  assert.deepEqual(Object.keys(x.responses).sort(),routes.sort());
  for(const r of Object.values(x.responses)){
    assert.equal(r.status,200);assert.equal(r.headers['x-sirius-data-mode'],'TESTNET2-FIXTURE');
  }
  assert.deepEqual(x.responses['/summary'].data.map(({ticker_id,last_price,base_volume,quote_volume,trade_count})=>[ticker_id,last_price,base_volume,quote_volume,trade_count]),[['XPX_USDT','0.0001','1300','0.132',3],['XPX_BNB','0.0000001','1000','0.0001',1]]);
  const dbText=run(['demo-sqlite.mjs','--demo',join(dir,'sqlite-demo')],'sqlite-results.txt');
  const [line1,line2,...rest]=dbText.trim().split('\n');
  assert.equal(JSON.parse(line1).status,'CATCHING_UP');
  assert.equal(JSON.parse(line2).status,'READY_FIXTURE');
  const db=JSON.parse(rest.join('\n'));
  assert.deepEqual(db.storage,{blocks:6,fills:4,roots:3,height:105,integrity:'ok'});
  assert.equal(db.response.status,200);
  const report={version:pkg.version,node:process.version,mode:'SYNTHETIC_OFFLINE_ONLY',tests:{passed:121,failed:0},reader:{passed:8,failed:0},sqlite:db.storage,verdict:'GO_OFFLINE_ONLY',productionApproved:false};
  writeFileSync(join(dir,'verification-summary.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({resultsDirectory:dir,...report},null,2));
} catch (error) {
  writeFileSync(join(dir,'verification-failure.txt'),String(error)+'\n');
  console.error('Verification failed; logs at '+dir); throw error;
}
