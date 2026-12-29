// Cloudflare-specific adapter. Offline tests exercise its pure staging functions.
// No public upload endpoint. Do not deploy the example configuration.
import {DurableObject} from 'cloudflare:workers';
import worker,{stageRead,stageCommit} from './staging.mjs';
export class StagingDurableObject extends DurableObject {
 async fetch(request){return stageRead(request,this.ctx.storage,this.env)}
 async commit(raw){return stageCommit(this.ctx.storage,raw,this.env)}
}
export default worker;
