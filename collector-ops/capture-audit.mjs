/** Offline archive evidence check. No live requests, no attestation of capture provenance. */
import {readFileSync,realpathSync,lstatSync} from 'node:fs';
import {resolve,relative,isAbsolute,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {SiriusCollectorSource,assert,isHash,isInt,digest,origin,hostname,pinsFor} from '../collector/source.mjs';
import {captureHeader,checkMosaic,u64} from '../collector/decoder.mjs';
import {collectBookDiagnostics} from '../collector/orderbook.mjs';
const DAY=86400000;
const sha=b=>createHash('sha256').update(b).digest('hex');
const isRelative=x=>typeof x==='string'&&x.length<=240&&/^[A-Za-z0-9_.\/-]+$/.test(x)&&!isAbsolute(x)&&x.split('/').every(p=>p&&p!=='.'&&p!=='..');
function file(root,name,maxBytes){
 assert(isRelative(name),'Unsafe manifest file path');
 const path=resolve(root,name),actual=realpathSync(path),rel=relative(root,actual);
 assert(rel&&!rel.startsWith('..'+sep)&&rel!=='..'&&!isAbsolute(rel)&&actual===path&&lstatSync(path).isFile(),'Capture file escapes archive or is not regular');
 const size=lstatSync(path).size;assert(size>0&&size<=maxBytes,'Capture file size limit');
 const b=readFileSync(path);assert(b.length===size,'Capture file changed');return b;
}
const permitted=p=>typeof p==='string'&&p.length<=256&&/^\/(?:node\/info|chain\/height|block\/[1-9][0-9]*|mosaic\/[0-9A-F]{16}|transactions\/confirmed\/[0-9A-F]{64}|transactions\/confirmed\?height=[1-9][0-9]*&embedded=true&pageSize=(?:[1-9][0-9]|100)&pageNumber=[1-9][0-9]*&order=asc)$/.test(p);
function loadProvider(root,s,maxTotal){
 const url=origin(s.origin);assert(Array.isArray(s.entries)&&s.entries.length>0&&s.entries.length<=20000,'Invalid provider entries');
 const map=new Map();let total=0;
 for(const e of s.entries){
  assert(permitted(e.path)&&!map.has(e.path)&&isHash(e.sha256),'Invalid/duplicate manifest request');
  const b=file(root,e.file,4*1024*1024);total+=b.length;assert(total<=maxTotal,'Archive byte budget exceeded');
  assert(sha(b)===e.sha256.toLowerCase(),'Capture checksum mismatch');
  // Parse once here to reject malformed data; preserve original bytes for source parser.
  JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));map.set(e.path,b);
 }
 const used=new Set();
 return {url,total,used,map,fetchFn:async(request,opt)=>{
  const u=new URL(request);assert(u.origin===url&&opt?.method==='GET'&&opt.redirect==='error','Offline archive request mismatch');
  const p=u.pathname+u.search,b=map.get(p);assert(b,'Missing capture: '+p);used.add(p);return new Response(b,{status:200,headers:{'content-type':'application/json'}});
 }};
}
/** Validate one bounded archive chunk up to 500 heights. Static identical header
 * replay is not a live before/after observation, and no 24h completeness claim.
 */
async function auditChunk({dir,manifestName='manifest.json',maxBytes=64*1024*1024},rootIds){
 try{
  assert(isInt(maxBytes,1024,256*1024*1024),'Invalid archive budget');
  const root=realpathSync(dir),m=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(file(root,manifestName,4*1024*1024)));
  assert(m.schemaVersion===1&&m.mode==='OFFLINE_CAPTURE_CHUNK'&&['testnet2','mainnet'].includes(m.network)&&Array.isArray(m.sources)&&m.sources.length===2,'Invalid archive manifest');
  assert(isInt(m.startHeight,1)&&isInt(m.endHeight,m.startHeight)&&m.endHeight-m.startHeight<500&&isHash(m.anchorParentHash)&&isInt(m.pageSize,10,100),'Invalid bounded archive range');
  const a=loadProvider(root,m.sources[0],maxBytes),b=loadProvider(root,m.sources[1],maxBytes-a.total);
  assert(hostname(a.url)!==hostname(b.url),'Same source hostname');
  const maxRequests=10000;
  const src=[a,b].map(x=>new SiriusCollectorSource({url:x.url,network:m.network,fetchFn:x.fetchFn,maxRequests,pageSize:m.pageSize,maxPages:100}));
  const tips=await Promise.all(src.map(s=>s.tip()));
  assert(tips[0].nodeKey!==tips[1].nodeKey&&tips.every(t=>t.height>=m.endHeight),'Uncorroborated node identity or height');
  await Promise.all(src.map(s=>s.validateAssets()));
  let prev=m.anchorParentHash.toUpperCase(),previousTime=null,first=null,last=null,blocks=0,roots=0,fills=0,routes=0,empty=0;
  for(let h=m.startHeight;h<=m.endHeight;h++){
   const [x,y]=await Promise.all(src.map(s=>s.block(h)));assert(digest(x)===digest(y),'Source block disagreement at '+h);
   assert(x.parentHash===prev&&(previousTime===null||x.timestampMs>=previousTime),'Archive chain gap at '+h);
   for(const id of x.rootHashes){assert(rootIds.size<1000000&&!rootIds.has(id),'Duplicate root or root budget exceeded');rootIds.add(id)}
   first??=x.timestampMs;last=x.timestampMs;prev=x.hash;previousTime=x.timestampMs;blocks++;roots+=x.rootCount;if(!x.rootCount)empty++;
   for(const d of x.decoded){fills+=d.legs.filter(l=>l.pair).length;if(d.route)routes++}
  }
  return {status:'OFFLINE_CHUNK_RECONCILED',network:m.network,startHeight:m.startHeight,endHeight:m.endHeight,anchorParentHash:m.anchorParentHash.toUpperCase(),endBlockHash:prev,firstTimestampMs:first,lastTimestampMs:last,spanMs:last-first,spans24Hours:last-first>=DAY,blocks,roots,fills,routeCandidates:routes,emptyBlocks:empty,sourceIdentities:[{host:hostname(a.url),nodeKey:tips[0].nodeKey},{host:hostname(b.url),nodeKey:tips[1].nodeKey}].sort((a,b)=>a.host.localeCompare(b.host)),unusedEntries:[a.map.size-a.used.size,b.map.size-b.used.size],sourceRequests:src.map(s=>s.requests),publicationAllowed:false,provenanceVerified:false,liveBracketingVerified:false,finalityVerified:false};
 }catch(e){return {status:'OFFLINE_CHUNK_UNAVAILABLE',reason:String(e.message||e),publicationAllowed:false}}
}

export function auditCaptureChunk(options){return auditChunk(options,new Set())}
/** Reconcile chronological bounded chunks, no coverage gaps or duplicate roots.
 * 24h span is archival coverage only, not current market data or finality.
 */
export async function auditCaptureSequence({dirs,maxBytesPerChunk=64*1024*1024}){
 try{
  assert(Array.isArray(dirs)&&dirs.length>=1&&dirs.length<=100&&new Set(dirs.map(d=>realpathSync(d))).size===dirs.length,'Invalid/repeated archive directories');
  const rootIds=new Set();let first=null,last=null,blocks=0,roots=0,fills=0,routes=0,empty=0;
  for(const dir of dirs){
   const r=await auditChunk({dir,maxBytes:maxBytesPerChunk},rootIds);
   assert(r.status==='OFFLINE_CHUNK_RECONCILED',r.reason??'Chunk unavailable');
   if(last)assert(r.network===last.network&&digest(r.sourceIdentities)===digest(last.sourceIdentities)&&r.startHeight===last.endHeight+1&&r.anchorParentHash===last.endBlockHash&&r.firstTimestampMs>=last.lastTimestampMs,'Archive chunk boundary or source identity mismatch');
   first??=r;last=r;blocks+=r.blocks;roots+=r.roots;fills+=r.fills;routes+=r.routeCandidates;empty+=r.emptyBlocks;
  }
  const spanMs=last.lastTimestampMs-first.firstTimestampMs;
  return {status:'OFFLINE_SEQUENCE_RECONCILED',network:first.network,startHeight:first.startHeight,endHeight:last.endHeight,firstTimestampMs:first.firstTimestampMs,lastTimestampMs:last.lastTimestampMs,spanMs,spans24Hours:spanMs>=DAY,blocks,roots,fills,routeCandidates:routes,emptyBlocks:empty,sourceIdentities:first.sourceIdentities,publicationAllowed:false,provenanceVerified:false,liveBracketingVerified:false,finalityVerified:false};
 }catch(e){return {status:'OFFLINE_SEQUENCE_UNAVAILABLE',reason:String(e.message||e),publicationAllowed:false}}
}

/** Recorded before/after book manifest, for incoming evidence only.
 * Timestamps are reported capture metadata, not trusted timestamp attestations.
 */
export async function auditBookCapture({dir,manifestName='book-manifest.json',maxBytes=32*1024*1024,maxBracketMs=30000}){
 try{
  assert(isInt(maxBytes,1024,128*1024*1024)&&isInt(maxBracketMs,1,60000),'Invalid book capture limits');
  const root=realpathSync(dir),m=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(file(root,manifestName,4*1024*1024)));
  assert(m.schemaVersion===1&&m.mode==='OFFLINE_BOOK_BRACKET'&&Array.isArray(m.sources)&&m.sources.length===2,'Invalid book capture manifest');
  const pins=pinsFor(m.network);let total=0;
  const raw=ref=>{
   assert(ref&&isHash(ref.sha256),'Missing capture checksum');
   const b=file(root,ref.file,4*1024*1024);total+=b.length;assert(total<=maxBytes&&sha(b)===ref.sha256.toLowerCase(),'Capture checksum or budget mismatch');
   return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));
  };
  const observations=m.sources.map(s=>{
   const url=origin(s.origin),genesis=captureHeader(raw(s.genesis),pins);assert(genesis.height===1,'Missing genesis');
   for(const [name,id] of Object.entries(pins.assets))checkMosaic(raw(s.assets?.[name]),id);
   const tip=x=>{
    assert(x&&isInt(x.atMs,1),'Missing capture timestamp');
    const h=captureHeader(raw(x.header),pins),height=u64(raw(x.height).height),key=raw(x.nodeInfo).publicKey;
    assert(height===BigInt(h.height)&&isHash(key)&&h.timestampMs<=x.atMs,'Invalid tip capture');return {...h,nodeKey:key.toUpperCase()};
   };
   const pre=tip(s.before),post=tip(s.after),start=s.before.atMs,end=s.after.atMs;
   assert(end>=start&&end-start<=maxBracketMs,'Invalid reported book bracket');
   const book={};
   for(const asset of ['USDT','BNB']){
    book[asset]={};
    for(const side of ['sell','buy']){
     const x=s.books?.[asset]?.[side];assert(x&&isInt(x.atMs,start,end),'Book read not inside reported bracket');
     book[asset][side]=raw(x);
    }
   }
   let count=0;
   return {start,end,source:{url,pins,async validateAssets(){},async tip(){return count++===0?pre:post},async bookSide(asset,side){return structuredClone(book[asset][side])}}};
  });
  assert(Math.max(...observations.map(s=>s.start))<=Math.min(...observations.map(s=>s.end)),'Reported source brackets do not overlap');
  const now=Math.max(...observations.map(s=>s.end));
  const result=await collectBookDiagnostics({sources:observations.map(s=>s.source),network:m.network,now,maxAgeMs:120000});
  assert(result.status==='CORROBORATED_LATEST_BOOK_DIAGNOSTIC',result.reason??'Book unavailable');
  return {...result,status:'OFFLINE_BOOK_BRACKET_RECONCILED',reportedCaptureBracketMs:{start:Math.min(...observations.map(s=>s.start)),end:now},publicationAllowed:false,provenanceVerified:false,liveBracketingVerified:false};
 }catch(e){return {status:'OFFLINE_BOOK_UNAVAILABLE',reason:String(e.message||e),publicationAllowed:false}}
}
