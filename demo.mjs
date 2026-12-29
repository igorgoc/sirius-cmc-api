import {mkdirSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {fixtures,sourcesOf} from './fixtures.mjs';
import {runStoredCycle} from './storage.mjs';
import {handleRequest} from './market-data.mjs';
if(!process.argv.includes('--demo'))throw new Error('Explicit --demo required');
const dir=process.argv[process.argv.indexOf('--demo')+1]||'demo-state';
if(dir.startsWith('--'))throw new Error('Expected demo state path');
if(existsSync(join(dir,'state.json')))throw new Error('Use a fresh demo directory');
const x=fixtures(Number(process.env.DEMO_NOW_MS||Date.now()));
mkdirSync(dir,{recursive:true,mode:0o700});
for(const [i,a] of x.archives.entries())writeFileSync(join(dir,'archive-'+(i+1)+'.json'),JSON.stringify(a,null,2));
writeFileSync(join(dir,'config.json'),JSON.stringify(x.config,null,2));
for(let i=0;i<5;i++){
 const r=await runStoredCycle({dir,config:x.config,sources:sourcesOf(x),now:x.now});
 console.log(JSON.stringify({fixture:true,cycle:i+1,status:r.status,verifiedHeight:r.verifiedHeight,target:r.target,progressed:r.progressed}));
 if(r.snapshot){console.log(JSON.stringify({fixtureOnly:true,summary:handleRequest(r.snapshot,{path:'/summary',now:x.now}).body},null,2));break;}
}
