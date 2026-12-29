/** Single-writer local prototype. Atomic, checksummed state file; no network. */
import {mkdirSync,openSync,writeFileSync,fsyncSync,closeSync,renameSync,unlinkSync,existsSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {readJsonBounded} from './archive-source.mjs';
import {emptyState,validateConfig,runCycle} from './indexer.mjs';
const digest=s=>createHash('sha256').update(s).digest('hex');
function syncDir(dir) {const fd=openSync(dir,'r');try{fsyncSync(fd)}finally{closeSync(fd)}}
function atomicWrite(path,data){
 const dir=dirname(path),tmp=path+'.'+randomBytes(8).toString('hex')+'.tmp';
 let fd;
 try{fd=openSync(tmp,'wx',0o600);writeFileSync(fd,data);fsyncSync(fd);closeSync(fd);fd=undefined;renameSync(tmp,path);syncDir(dir);}
 finally{if(fd!==undefined)closeSync(fd);if(existsSync(tmp))unlinkSync(tmp);}
}
export function readState(dir,config){
 const p=join(dir,'state.json');if(!existsSync(p))return emptyState(validateConfig(config));
 const env=readJsonBounded(p,64*1024*1024);
 if(typeof env.payload!=='string'||digest(env.payload)!==env.sha256)throw new Error('State checksum mismatch');
 return JSON.parse(env.payload);
}
export function saveState(dir,state){const payload=JSON.stringify(state);atomicWrite(join(dir,'state.json'),JSON.stringify({sha256:digest(payload),payload}));}
export async function runStoredCycle({dir,config,sources,now=Date.now()}){
 mkdirSync(dir,{recursive:true,mode:0o700});
 // A manually recovered lock after crash must only be removed when no writer is running.
 const lock=join(dir,'writer.lock'), fd=openSync(lock,'wx',0o600);
 try{
  writeFileSync(fd,String(process.pid));fsyncSync(fd);
  const published=join(dir,'snapshot.json');
  if(existsSync(published)){unlinkSync(published);syncDir(dir);}
  const state=readState(dir,config);
  const result=await runCycle({config,sources,state,now});
  saveState(dir,result.state);
  if(result.snapshot)atomicWrite(published,JSON.stringify(result.snapshot,null,2));
  return result;
 } finally {closeSync(fd);unlinkSync(lock);syncDir(dir);}
}
