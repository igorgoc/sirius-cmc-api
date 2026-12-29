/** SDK v0.10.9 response-envelope candidate. Synthetic fixture origins only.
 * An explicit transport and independent block count evidence remain necessary.
 */
import {SiriusRestSource} from './rest-source.mjs';
const check=(v,m)=>{if(!v)throw new Error(m)};
const int=(v,min=0)=>Number.isSafeInteger(v)&&v>=min;
export class SdkFixtureRestSource extends SiriusRestSource {
 constructor(options){
  const u=new URL(options.url);
  check(u.hostname.endsWith('.invalid'),'Synthetic .invalid origins only');
  super(options);
 }
 async block(height){
  check(int(height,1),'Invalid requested height');
  const before=this.header(await this.get('/block/'+height),height);
  const roots=[];
  let declaredTotal=null,declaredPages=null;
  for(let page=1;page<=this.maxPages;page++){
   const path='/block/'+height+'/transactions?pageSize='+this.pageSize+'&pageNumber='+page+'&embedded=false';
   const raw=await this.get(path),p=raw?.pagination;
   check(Array.isArray(raw?.data)&&p&&int(p.totalEntries)&&int(p.totalPages)&&p.pageNumber===page&&p.pageSize===this.pageSize,'Malformed or mismatched SDK pagination');
   check(p.totalEntries<=before.count,'Root total exceeds block count');
   const pages=Math.ceil(p.totalEntries/this.pageSize);
   check(p.totalPages===pages||(p.totalEntries===0&&p.totalPages===1),'Inconsistent SDK page count');
   if(declaredTotal===null){declaredTotal=p.totalEntries;declaredPages=p.totalPages;}
   check(declaredTotal===p.totalEntries&&declaredPages===p.totalPages,'SDK pagination totals changed');
   check(declaredPages<=this.maxPages,'SDK pagination budget exceeded');
   const expected=Math.min(this.pageSize,Math.max(0,declaredTotal-(page-1)*this.pageSize));
   check(raw.data.length===expected,'Incomplete SDK transaction page');
   roots.push(...raw.data);
   if(page>=declaredPages){
    check(roots.length===declaredTotal,'Incomplete root coverage');
    const txs=this.decodeRoots(roots,before,height);
    const after=this.header(await this.get('/block/'+height),height);
    check(JSON.stringify(before)===JSON.stringify(after),'Block changed during SDK pagination');
    return {height,hash:before.hash,parentHash:before.parentHash,timestampMs:before.timestampMs,complete:true,transactions:txs};
   }
  }
  throw new Error('SDK pagination budget exhausted');
 }
}
