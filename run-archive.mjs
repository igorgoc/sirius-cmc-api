/** One bounded offline cycle against two independently supplied synthetic archives. */
import {readJsonBounded,ArchiveSource} from './archive-source.mjs';
import {runStoredCycle} from './storage.mjs';
const [configPath,archiveA,archiveB,stateDir,clock]=process.argv.slice(2);
if(!configPath||!archiveA||!archiveB||!stateDir||!clock)throw new Error('Usage: node run-archive.mjs config.json archive-1.json archive-2.json state-directory epochMs');
const result=await runStoredCycle({dir:stateDir,config:readJsonBounded(configPath),sources:[new ArchiveSource(readJsonBounded(archiveA)),new ArchiveSource(readJsonBounded(archiveB))],now:Number(clock)});
console.log(JSON.stringify({fixture:true,status:result.status,verifiedHeight:result.verifiedHeight,target:result.target,progressed:result.progressed,rolledBack:result.rolledBack}));
