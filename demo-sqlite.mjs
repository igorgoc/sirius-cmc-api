/** Explicit standalone synthetic demo; never reads any network. */
import {existsSync} from 'node:fs';
import {fixtures,sourcesOf} from './fixtures.mjs';
import {runSqliteCycle,readSqliteSnapshot,inspectSqlite} from './sqlite-indexer.mjs';
import {handleRequest} from './market-data.mjs';
const [flag,dir]=process.argv.slice(2);
if(flag!=='--demo'||!dir||existsSync(dir))throw new Error('Usage: node demo-sqlite.mjs --demo NEW-DIRECTORY');
const x=fixtures();let r;do{r=await runSqliteCycle({dir,config:x.config,sources:sourcesOf(x),now:x.now});console.log(JSON.stringify({fixture:true,status:r.status,progressed:r.progressed,verifiedHeight:r.verifiedHeight}));}while(r.status==='CATCHING_UP');
console.log(JSON.stringify({fixture:true,storage:inspectSqlite(dir),response:handleRequest(readSqliteSnapshot(dir,x.now),{path:'/summary',now:x.now})},null,2));
