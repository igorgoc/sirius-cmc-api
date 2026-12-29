/** Historical configuration fixture contract, not an actual deployed /config DTO.
 * No network calls. Exact per-height observations only: never assume future
 * validity from an earlier effective height. Unknown config is fail-closed.
 */
const check=(v,m)=>{if(!v)throw new Error(m)};
const int=(v,min=0)=>Number.isSafeInteger(v)&&v>=min;
const hex=v=>typeof v==='string'&&/^[0-9a-f]{64}$/i.test(v);
function host(raw){const u=new URL(raw);check(u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname==='/','Invalid config source');return u.hostname.toLowerCase().replace(/\.$/,'')}
function normalize(raw,pin){
 check(raw?.fixture===true&&raw.schemaVersion===1&&raw.kind==='synthetic_config_at_height'&&raw.networkType===168,'Not an offline config fixture');
 check(raw.requestedHeight===pin.height&&hex(raw.blockHash)&&raw.blockHash.toUpperCase()===pin.blockHash.toUpperCase()&&hex(raw.generationHash)&&raw.generationHash.toUpperCase()===pin.generationHash.toUpperCase(),'Config checkpoint mismatch');
 check(int(raw.effectiveHeight,1)&&raw.effectiveHeight<=pin.height,'Invalid effective configuration height');
 const c=raw.config;
 check(c&&int(c.targetBlockTimeSeconds,1)&&c.targetBlockTimeSeconds<=3600&&int(c.maxOfferDurationBlocks,1)&&typeof c.fastFinalityEnabled==='boolean'&&typeof c.nxtPosEnabled==='boolean','Invalid configuration fields');
 check(Array.isArray(c.supportedTransactionTypes)&&c.supportedTransactionTypes.length<=65535&&c.supportedTransactionTypes.every(v=>int(v,1)&&v<=65535)&&new Set(c.supportedTransactionTypes).size===c.supportedTransactionTypes.length,'Invalid transaction types');
 return {effectiveHeight:raw.effectiveHeight,targetBlockTimeSeconds:c.targetBlockTimeSeconds,maxOfferDurationBlocks:c.maxOfferDurationBlocks,fastFinalityEnabled:c.fastFinalityEnabled,nxtPosEnabled:c.nxtPosEnabled,supportedTransactionTypes:[...c.supportedTransactionTypes].sort((a,b)=>a-b)};
}
export class FixtureConfigEvidence {
 #cache=new Map();
 constructor({maxEntries=1000}={}){check(int(maxEntries,1)&&maxEntries<=10000,'Invalid config cache bound');this.maxEntries=maxEntries;}
 #key(pin){check(pin?.networkType===168&&int(pin.height,1)&&hex(pin.blockHash)&&hex(pin.generationHash),'Invalid fixture configuration pin');return [pin.generationHash.toUpperCase(),pin.height,pin.blockHash.toUpperCase()].join(':')}
 accept(pin,observations){const key=this.#key(pin);check(Array.isArray(observations)&&observations.length===2&&host(observations[0].sourceUrl)!==host(observations[1].sourceUrl),'Two distinct config source hostnames required');const [a,b]=observations.map(r=>normalize(r,pin));check(JSON.stringify(a)===JSON.stringify(b),'Independent config disagreement');const past=this.#cache.get(key);check(!past||JSON.stringify(past)===JSON.stringify(a),'Conflicting config evidence at same checkpoint');if(!past&&this.#cache.size>=this.maxEntries)this.#cache.delete(this.#cache.keys().next().value);this.#cache.set(key,a);return structuredClone(a)}
 get(pin){const value=this.#cache.get(this.#key(pin));return value?structuredClone(value):null;}
}
