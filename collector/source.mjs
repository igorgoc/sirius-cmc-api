/** Read-only Sirius REST collector transport. No request until caller runs it.
 * Transport explicit; offline fixture tests use .invalid origins.
 */
import {createHash} from 'node:crypto';
import {u64,TESTNET2,MAINNET_METADATA,captureHeader,checkMosaic,assembleCapturedPages,decodeCapturedRoot} from './decoder.mjs';
export const assert=(ok,msg)=>{if(!ok)throw Error(msg)};
export const isInt=(v,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
export const isHash=v=>typeof v==='string'&&/^[0-9a-f]{64}$/i.test(v);
const hash=v=>{assert(isHash(v),'Invalid hash');return v.toUpperCase()};
const safe=v=>{let n=u64(v);assert(n<=BigInt(Number.MAX_SAFE_INTEGER),'Unsafe integer');return Number(n)};
const aggregates=new Set([16705,16961,17217,17473]);
export function canonical(v){
 if(Array.isArray(v))return v.map(canonical);
 if(v!==null&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));
 return v;
}
export const digest=v=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
export const pinsFor=n=>{assert(n==='testnet2'||n==='mainnet','Unknown network');return n==='mainnet'?MAINNET_METADATA:TESTNET2};
export function origin(v){
 const u=new URL(v);assert(u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname==='/'&&u.hostname&&!u.hostname.endsWith('.'),'HTTPS origin without credentials/path required');return u.origin;
}
export function hostname(v){return new URL(origin(v)).hostname.toLowerCase()}
const pathAllowed=p=>/^\/(?:node\/info|chain\/height|block\/[1-9][0-9]*|mosaic\/[0-9A-F]{16}|exchange\/(?:buy|sell)\/[0-9A-F]{16}|transactions\/confirmed\/[0-9A-F]{64}|transactions\/confirmed\?height=[1-9][0-9]*&embedded=true&pageSize=(?:[1-9][0-9]|100)&pageNumber=[1-9][0-9]*&order=asc)$/.test(p);
export class SiriusCollectorSource{
 constructor({url,network,fetchFn,maxRequests=400,timeoutMs=5000,maxBytes=4*1024*1024,maxPages=20,pageSize=100,experimentalEmptyHeaderOnly=false}){
  assert(typeof fetchFn==='function','Explicit transport required');this.url=origin(url);this.pins=pinsFor(network);
  assert(isInt(maxRequests,1,10000)&&isInt(timeoutMs,1,30000)&&isInt(maxBytes,1024,16*1024*1024)&&isInt(maxPages,1,1000)&&isInt(pageSize,10,100),'Invalid budget');
  assert(typeof experimentalEmptyHeaderOnly==='boolean','Explicit boolean empty-block policy required');this.experimentalEmptyHeaderOnly=experimentalEmptyHeaderOnly;
  this.fetchFn=fetchFn;this.remaining=maxRequests;this.timeoutMs=timeoutMs;this.maxBytes=maxBytes;this.maxPages=maxPages;this.requests=0;this.pageSize=pageSize;
 }
 async get(p){
  assert(pathAllowed(p),'Unsupported read-only path');assert(this.remaining>0,'Request budget exhausted');this.remaining--;this.requests++;
  const controller=new AbortController();let timer;
  try{
   return await Promise.race([(async()=>{
    const r=await this.fetchFn(this.url+p,{method:'GET',redirect:'error',signal:controller.signal,headers:{accept:'application/json'}});
    assert(r?.ok===true,'RPC HTTP failure');assert(!r.redirected,'Redirect refused');
    const declared=r.headers?.get?.('content-length');if(declared!=null)assert(/^\d+$/.test(declared)&&Number(declared)<=this.maxBytes,'RPC response too large');
    assert(r.body?.getReader,'Streaming response required');const reader=r.body.getReader(), chunks=[];let size=0;
    try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;assert(size<=this.maxBytes,'RPC response too large');chunks.push(Buffer.from(value))}}finally{reader.releaseLock()}
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)));
   })(),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('RPC timeout'))},this.timeoutMs)})]);
  }finally{clearTimeout(timer);controller.abort()}
 }
 async header(h){assert(isInt(h,1),'Invalid height');const raw=await this.get('/block/'+h);const b=captureHeader(raw,this.pins);assert(b.height===h,'Wrong requested height');return b}
 async tip(){
  await this.header(1);
  const info=await this.get('/node/info'),nodeKey=hash(info.publicKey);
  const height=safe((await this.get('/chain/height')).height);assert(height>0,'Invalid tip height');
  const tip=await this.header(height);return {...tip,nodeKey};
 }
 async validateAssets(){for(const asset of Object.values(this.pins.assets))checkMosaic(await this.get('/mosaic/'+asset),asset)}
 async bookSide(asset,side){
  assert(['USDT','BNB'].includes(asset)&&['buy','sell'].includes(side),'Unsupported book side or asset');
  return this.get('/exchange/'+side+'/'+this.pins.assets[asset]);
 }
 async block(height){
  assert(isInt(height,1),'Invalid height');
  const rawBefore=await this.get('/block/'+height),before=captureHeader(rawBefore,this.pins),pages=[];
  assert(before.height===height,'Wrong requested height');
  // Diagnostic experiment only: zero count AND zero committed transaction hash AND zero payload bytes.
  // Nonempty or ambiguous blocks always take the full existing pagination path.
  const emptyProof=raw=>raw?.meta?.numTransactions===0&&raw?.block?.blockTransactionsHash==='0'.repeat(64)&&raw?.block?.transactionPayloadSize===0;
  if(this.experimentalEmptyHeaderOnly&&emptyProof(rawBefore)){
   const rawAfter=await this.get('/block/'+height),after=captureHeader(rawAfter,this.pins);
   assert(emptyProof(rawAfter)&&digest(before)===digest(after),'Empty header changed during read');
   return {...before,rootHashes:[],decoded:[],contentHash:digest([])};
  }
  let total=1;
  for(let n=1;n<=total;n++){
   assert(n<=this.maxPages,'Pagination budget exhausted');
   const p=await this.get('/transactions/confirmed?height='+height+'&embedded=true&pageSize='+this.pageSize+'&pageNumber='+n+'&order=asc');
   const pg=p?.pagination;assert(pg&&isInt(pg.totalPages,0,this.maxPages),'Invalid page count');
   if(n===1){assert(pg.pageSize===this.pageSize,'Unexpected server page size');total=Math.max(1,pg.totalPages)}
   pages.push(p);
  }
  assembleCapturedPages(pages,before,this.pins);
  const entries=pages.flatMap(p=>p.data), roots=entries.filter(r=>r.meta.aggregateHash===undefined).sort((a,b)=>a.meta.index-b.meta.index);
  const decoded=[],content=[],rootHashes=[];
  for(const root of roots){
   const h=hash(root.meta.hash);rootHashes.push(h);
   let complete=root;
   if(aggregates.has(root.transaction.type)){
    complete=await this.get('/transactions/confirmed/'+h);
    assert(hash(complete?.meta?.hash)===h&&complete.meta.index===root.meta.index&&safe(complete.meta.height)===height&&complete.meta.id===root.meta.id,'Aggregate lookup identity mismatch');
    const {transactions,...outer}=complete.transaction;
    const {transactions:ignored,...flatOuter}=root.transaction;
    assert(digest(outer)===digest(flatOuter),'Aggregate outer payload disagreement');
    const children=entries.filter(r=>r.meta.aggregateHash?.toUpperCase()===h).sort((a,b)=>a.meta.index-b.meta.index);
    assert(Array.isArray(transactions)&&transactions.length===children.length,'Aggregate child count disagreement');
    for(let i=0;i<children.length;i++){
     const a=transactions[i],b=children[i];
     assert(a?.meta?.index===i&&a.meta.id===b.meta.id&&a.meta.aggregateId===b.meta.aggregateId&&a.meta.aggregateHash===b.meta.aggregateHash&&a.meta.uniqueAggregateHash===b.meta.uniqueAggregateHash&&safe(a.meta.height)===height&&digest(a.transaction)===digest(b.transaction),'Aggregate child payload disagreement');
    }
   }
   const d=decodeCapturedRoot(complete,this.pins);decoded.push(d);
   // Ignore node-local Mongo ids across providers, retain ordered economic and signed payload fields.
   const {transactions,...body}=complete.transaction;
   content.push({hash:h,index:root.meta.index,body,children:(transactions||[]).map(r=>({index:r.meta.index,uniqueHash:hash(r.meta.uniqueAggregateHash),body:r.transaction}))});
  }
  const after=await this.header(height);assert(digest(before)===digest(after),'Block changed during paging');
  return {...before,rootHashes,decoded,contentHash:digest(content)};
 }
}
