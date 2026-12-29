/** Local crawler-facing fixture contract demo; no sockets, disks or live keys. */
import {fixtures,sourcesOf} from './fixtures.mjs';
import {runCycle,emptyState,validateConfig} from './indexer.mjs';
import {encodeFixturePublicKey,makeSignedFixtureEnvelope} from './signed-cache.mjs';
import {signedWorkerFetch,FIXTURE_CACHE_KEY} from './signed-worker.mjs';
const now=1800000000000,x=fixtures(now),sources=sourcesOf(x);
let r=await runCycle({config:x.config,sources,state:emptyState(validateConfig(x.config)),now});
while(r.status==='CATCHING_UP')r=await runCycle({config:x.config,sources,state:r.state,now});
if(r.status!=='READY_FIXTURE')throw Error('Local snapshot unavailable');
const keys=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);
const publicKey=encodeFixturePublicKey(new Uint8Array(await crypto.subtle.exportKey('raw',keys.publicKey)));
const raw=await makeSignedFixtureEnvelope(r.snapshot,keys.privateKey,now);
const env={FIXTURE_PUBLISHER_PUBLIC_KEY:publicKey,MARKET_SNAPSHOT_TESTNET:{get:async k=>k===FIXTURE_CACHE_KEY?raw:null}};
const output={notice:'SYNTHETIC TESTNET2 FIXTURE - NEVER PUBLISH AS REAL MARKET DATA',fixture:true,asOfMs:r.snapshot.asOfMs,responses:{}};
for(const route of ['/health','/pairs','/summary','/ticker','/orderbook?ticker_id=XPX_USDT','/orderbook?ticker_id=XPX_BNB','/trades?ticker_id=XPX_USDT','/trades?ticker_id=XPX_BNB']){
 const response=await signedWorkerFetch(new Request('https://reader.invalid'+route),env,{now});
 if(response.status!==200)throw Error('Local fixture route failed: '+route);
 output.responses[route]={status:response.status,headers:Object.fromEntries(response.headers),data:await response.json()};
}
console.log(JSON.stringify(output,null,2));
