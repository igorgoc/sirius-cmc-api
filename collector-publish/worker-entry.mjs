// Cloudflare-specific adapter. No public write route.
import {DurableObject} from 'cloudflare:workers';
import worker,{readMarket,commitSnapshot} from './publish.mjs';
export class MarketCache extends DurableObject {
 async fetch(request){return readMarket(request,this.ctx.storage,this.env)}
 async commit(raw){return commitSnapshot(this.ctx.storage,raw,this.env)}
}
export default worker;
