/** Loopback-only fixture snapshot service. Reads local cache; no source access. */
import {createServer} from 'node:http';
import {join} from 'node:path';
import {readJsonBounded} from './archive-source.mjs';
import {handleRequest} from './market-data.mjs';
if(!process.argv.includes('--demo'))throw new Error('Explicit --demo required');
const dir=process.argv[process.argv.indexOf('--demo')+1];
if(!dir)throw new Error('Expected demo state directory');
createServer((req,res)=>{
 let result;
 try{
  const snapshot=readJsonBounded(join(dir,'snapshot.json'));
  if(snapshot.fixture!==true||snapshot.network!=='testnet2'||!snapshot.indexer)throw new Error('Not a demo indexer snapshot');
  const u=new URL(req.url,'http://127.0.0.1');
  result=handleRequest(snapshot,{method:req.method,path:u.pathname,query:Object.fromEntries(u.searchParams)});
 }catch{result=handleRequest(null,{})}
 res.writeHead(result.status,result.headers).end(JSON.stringify(result.body));
}).listen(8932,'127.0.0.1',()=>console.log('Offline TESTNET2 FIXTURE cache at http://127.0.0.1:8932/summary'));
