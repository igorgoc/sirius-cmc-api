/**
 * Sirius Catapult read-only REST candidate adapter.
 * Explicit injected fetch transport required. No live calls by default.
 * Validated using synthetic fixtures, not a live/production certification.
 */
const check=(v,m)=>{if(!v)throw new Error(m)};
const int=(v,min=0)=>Number.isSafeInteger(v)&&v>=min;
const hex=(v,n)=>typeof v==='string'&&new RegExp('^[0-9a-fA-F]{'+n+'}$').test(v);
function hash(v){check(hex(v,64),'Invalid hash');return v.toUpperCase()}
function u64(v){
 let n;
 if(typeof v==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(v))n=BigInt(v);
 else if(Array.isArray(v)&&v.length===2&&v.every(x=>int(x)&&x<=0xffffffff))n=BigInt(v[0])+(BigInt(v[1])<<32n);
 else if(int(v))n=BigInt(v);
 else throw new Error('Malformed REST uint64');
 check(n<=((1n<<64n)-1n),'REST uint64 overflow');return n;
}
function safe(v){const n=u64(v);check(n<=BigInt(Number.MAX_SAFE_INTEGER),'Unsafe REST integer');return Number(n)}
function networkByte(version){check(Number.isInteger(version)&&version>=-2147483648&&version<=4294967295,'Invalid version');return (version>>>24)&255}
function canonicalUrl(url){
 const u=new URL(url);check(u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&(u.pathname==='/'||u.pathname===''),'Expected HTTPS node origin only');
 return u.origin;
}
const aggregateTypes=new Set([0x4141,0x4241,0x4341,0x4441]);
export class SiriusRestSource {
 constructor({url,networkType,generationHash,epochMs,countMode,pageSize=100,maxPages=100,maxRequests=1200,timeoutMs=5000,maxBytes=4*1024*1024,fetchFn,bookReader}){
  this.url=canonicalUrl(url);
  check(networkType===168||networkType===184,'Invalid pinned network');
  this.networkType=networkType;this.generationHash=hash(generationHash);
  check(int(epochMs)&&['roots','roots_plus_inner'].includes(countMode),'Explicit epoch and count semantics required');
  check(int(pageSize,10)&&pageSize<=100&&int(maxPages,1)&&maxPages<=1000&&int(maxRequests,1)&&maxRequests<=20000&&int(timeoutMs,1)&&timeoutMs<=30000&&int(maxBytes,1024)&&maxBytes<=16*1024*1024,'Invalid transport limits');
  check(typeof fetchFn==='function','Explicit approved transport required; no default live RPC');
  this.epochMs=epochMs;this.countMode=countMode;this.pageSize=pageSize;this.maxPages=maxPages;this.remaining=maxRequests;this.timeoutMs=timeoutMs;this.maxBytes=maxBytes;this.fetchFn=fetchFn;this.bookReader=bookReader;
 }
 async get(path){
  check(/^\/(?:chain\/height|block\/[1-9][0-9]*(?:\/transactions\?pageSize=[0-9]+(?:&id=[0-9a-f]{24}|&pageNumber=[1-9][0-9]*&embedded=false)?)?)$/.test(path),'Unsupported read-only path');
  check(this.remaining>0,'REST request budget exhausted');this.remaining--;
  // The paths are internally constructed, not derived from public API input.
  const controller=new AbortController();let timer;
  try {
   const operation=async()=>{
    const r=await this.fetchFn(this.url+path,{method:'GET',redirect:'error',signal:controller.signal,headers:{accept:'application/json'}});
    check(r&&r.ok===true,'REST request failed');
    const declared=r.headers?.get?.('content-length');
    if(declared!==null&&declared!==undefined){check(/^\d+$/.test(declared)&&Number(declared)<=this.maxBytes,'REST response too large')}
    check(r.body&&typeof r.body.getReader==='function','Streaming REST response required');
    const reader=r.body.getReader();const chunks=[];let size=0;
    try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;check(size<=this.maxBytes,'REST response too large');chunks.push(value)}}
    finally{reader.releaseLock()}
    const bytes=new Uint8Array(size);let offset=0;for(const ch of chunks){bytes.set(ch,offset);offset+=ch.byteLength}
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
   };
   return await Promise.race([operation(),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('REST timeout'))},this.timeoutMs)})]);
  } finally {clearTimeout(timer);controller.abort()}
 }
 header(raw,height){
  check(raw&&raw.block&&raw.meta,'Missing block header');const b=raw.block,m=raw.meta;
  check(safe(b.height)===height&&networkByte(b.version)===this.networkType,'Wrong block height/network');
  const relative=safe(b.timestamp),timestampMs=this.epochMs+relative;
  check(int(timestampMs),'Unsafe timestamp');
  return {height,hash:hash(m.hash),parentHash:hash(b.previousBlockHash),timestampMs,count:safe(m.numTransactions)};
 }
 async tip(){
  const raw=await this.get('/block/1');
  check(raw?.meta&&hash(raw.meta.generationHash)===this.generationHash,'Wrong genesis generation hash');
  this.header(raw,1);
  const height=safe((await this.get('/chain/height')).height);check(height>0,'Invalid tip');
  const tip=this.header(await this.get('/block/'+height),height);
  return {height,timestampMs:tip.timestampMs,networkType:this.networkType,generationHash:this.generationHash};
 }
 async block(height){
  check(int(height,1),'Invalid requested height');
  const before=this.header(await this.get('/block/'+height),height);
  const roots=[];let cursor=null;const ids=new Set(),positions=new Set();
  let finished=false;
  for(let page=0;page<this.maxPages;page++){
   const path='/block/'+height+'/transactions?pageSize='+this.pageSize+(cursor?'&id='+cursor:'');
   const rows=await this.get(path);
   check(Array.isArray(rows)&&rows.length<=this.pageSize,'Unexpected block transaction page schema');
   if(rows.length===0){finished=true;break;}
   for(const row of rows){
    const m=row?.meta,t=row?.transaction;
    check(m&&t&&hex(m.id,24)&&safe(m.height)===height&&int(m.index)&&int(t.type,1)&&networkByte(t.version)===this.networkType,'Invalid root transaction metadata');
    const id=m.id.toLowerCase();check((!cursor||id>cursor)&&!ids.has(id)&&!positions.has(m.index),'Nonadvancing pagination or duplicate root');
    check(!m.aggregateId&&!m.aggregateHash,'Unexpected embedded transaction at root');
    ids.add(id);positions.add(m.index);cursor=id;roots.push(row);
   }
   // Explicit empty terminal page required, even if a short page arrives.
   check(roots.length<=before.count,'More roots than declared block count');
  }
  check(finished,'Block pagination budget exhausted before explicit end');
  const txs=this.decodeRoots(roots,before,height);
  const after=this.header(await this.get('/block/'+height),height);
  check(JSON.stringify(before)===JSON.stringify(after),'Block changed during paging');
  return {height,hash:before.hash,parentHash:before.parentHash,timestampMs:before.timestampMs,complete:true,transactions:txs};
 }
 decodeRoots(roots,before,height){
  const ids=new Set(),positions=new Set();
  for(const row of roots){
   const m=row?.meta,t=row?.transaction;
   check(m&&t&&hex(m.id,24)&&safe(m.height)===height&&int(m.index)&&int(t.type,1)&&networkByte(t.version)===this.networkType,'Invalid root transaction metadata');
   check(!ids.has(m.id.toLowerCase())&&!positions.has(m.index),'Duplicate root identity or position');
   check(!m.aggregateId&&!m.aggregateHash,'Unexpected embedded transaction at root');
   ids.add(m.id.toLowerCase());positions.add(m.index);
  }
  const txs=[];let expectedCount=roots.length;
  for(const row of roots){
   const m=row.meta,t=row.transaction,rootHash=hash(m.hash);
   const normalize=(raw,innerIndex)=>({rootHash,transactionIndex:m.index,innerIndex,type:raw.type,confirmed:true,
    offers:raw.type===16989?raw.offers:[]});
   if(aggregateTypes.has(t.type)){
    check(Array.isArray(t.transactions)&&t.transactions.length>0&&t.transactions.length<256,'Missing or oversized embedded list');
    let embeddedCount=0;const indices=new Set();
    for(const child of t.transactions){
     const cm=child?.meta,ct=child?.transaction;
     check(cm&&ct&&int(cm.index)&&cm.index<255&&int(ct.type,1)&&!aggregateTypes.has(ct.type),'Invalid embedded metadata');
     check(hash(cm.aggregateHash)===rootHash&&String(cm.aggregateId).toLowerCase()===String(m.id).toLowerCase()&&safe(cm.height)===height&&networkByte(ct.version)===this.networkType,'Embedded identity mismatch');
     check(!indices.has(cm.index),'Duplicate embedded index');indices.add(cm.index);embeddedCount++;
     txs.push(normalize(ct,cm.index));
    }
    for(let i=0;i<embeddedCount;i++)check(indices.has(i),'Missing canonical embedded index');
    expectedCount+=this.countMode==='roots_plus_inner'?embeddedCount:0;
    if(this.countMode==='roots')throw new Error('Aggregate completeness not established by root-only count; require validated embedded-count evidence');
   }else txs.push(normalize(t,null));
  }
  for(let i=0;i<roots.length;i++)check(positions.has(i),'Missing canonical root index');
  check(expectedCount===before.count,'Block transaction count mismatch');
  return txs;
 }
 async orderbooks(height){
  check(typeof this.bookReader==='function','Confirmed height-pinned book provider not implemented');
  return this.bookReader(height,{sourceUrl:this.url,networkType:this.networkType});
 }
}
