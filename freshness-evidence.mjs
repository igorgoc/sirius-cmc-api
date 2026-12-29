/** Offline-only source-selection evidence model. No fetch, no live targets.
 * A matching normalized checkpoint is not a cryptographic inclusion proof.
 * Test fixture sources are .invalid origins; real origins aren't accepted here.
 */
import {MAINNET_REFERENCE} from './mainnet-pins.mjs';
const check=(v,m)=>{if(!v)throw new Error(m)};
const int=(v,min=0)=>Number.isSafeInteger(v)&&v>=min;
const hex=v=>typeof v==='string'&&/^[0-9a-f]{64}$/i.test(v);
function host(raw){const u=new URL(raw);const h=u.hostname.toLowerCase().replace(/\.$/,'');check(u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname==='/'&&h.endsWith('.invalid'),'Only synthetic HTTPS .invalid fixture origins are supported');return h}
function validPins(p){return p&&p.network==='mainnet'&&p.networkType===MAINNET_REFERENCE.networkType&&p.generationHash===MAINNET_REFERENCE.generationHash&&Object.keys(p.assets??{}).length===3&&Object.keys(p.divisibility??{}).length===3&&['XPX','USDT','BNB'].every(k=>p.assets[k]===MAINNET_REFERENCE.assets[k]&&p.divisibility[k]===6)}
export function selectFreshFixtureSources({observations,pins=MAINNET_REFERENCE,now,highWaterHeight,commonHeight,maxTipAgeMs=120000,maxLagBlocks=10,minConfirmations=2}){
 check(validPins(pins),'Unexpected Mainnet fixture pins');
 check(int(now,1)&&int(highWaterHeight,1)&&int(commonHeight,1)&&int(maxTipAgeMs,1)&&maxTipAgeMs<=600000&&int(maxLagBlocks)&&maxLagBlocks<=1000&&int(minConfirmations,2)&&minConfirmations<=1000,'Explicit valid freshness and durable high-water inputs required');
 check(Array.isArray(observations)&&observations.length>=2&&observations.length<=10,'Expected two or more bounded observations');
 const unique=new Set(),usable=[],excluded=[];
 for(const row of observations){
  check(row?.fixture===true,'Only explicit synthetic evidence supported');const h=host(row.sourceUrl);check(!unique.has(h),'Duplicate source hostname');unique.add(h);
  let reason=null;
  if(row.networkType!==pins.networkType||row.generationHash!==pins.generationHash) reason='CHAIN_IDENTITY_MISMATCH';
  else if(!int(row.tipHeight,1)||!int(row.tipTimestampMs,1)||!hex(row.tipHash)||row.tipTimestampMs>now||now-row.tipTimestampMs>maxTipAgeMs)reason='TIP_UNVERIFIED_OR_STALE';
  else if(row.tipHeight<highWaterHeight-maxLagBlocks)reason='BELOW_HIGH_WATER';
  else if(!row.checkpoint||row.checkpoint.height!==commonHeight||!hex(row.checkpoint.hash)||!int(row.checkpoint.timestampMs,1)||row.checkpoint.timestampMs>row.tipTimestampMs||row.tipHeight-commonHeight+1<minConfirmations)reason='COMMON_CHECKPOINT_UNVERIFIED';
  if(reason){excluded.push({hostname:h,reason});continue;}
  usable.push({...row,hostname:h});
 }
 // Use highest absolutely fresh observed tip only after applying identity/time checks.
 const highest=usable.length?Math.max(...usable.map(r=>r.tipHeight)):0;
 let ranked=usable.filter(r=>{if(highest-r.tipHeight>maxLagBlocks){excluded.push({hostname:r.hostname,reason:'LAGGING_PEER'});return false;}return true;}).sort((a,b)=>b.tipHeight-a.tipHeight||a.hostname.localeCompare(b.hostname));
 const uniqueCheckpoint=new Set(ranked.map(r=>r.checkpoint.hash.toUpperCase()+':'+r.checkpoint.timestampMs));
 if(ranked.length<2||uniqueCheckpoint.size!==1||commonHeight!==Math.min(...ranked.map(r=>r.tipHeight))-minConfirmations+1)return {ok:false,fixture:true,reason:ranked.length<2?'FRESH_QUORUM_UNAVAILABLE':uniqueCheckpoint.size!==1?'COMMON_CHECKPOINT_DISAGREEMENT':'NONCANONICAL_CHECKPOINT_TARGET',selected:[],excluded,highWaterHeight};
 // Freeze at common checkpoint, do not claim finalization merely from height.
 return {ok:true,fixture:true,reason:'CORROBORATED_FIXTURE',selected:ranked.map(r=>r.hostname),excluded,checkpointHeight:commonHeight,checkpointHash:ranked[0].checkpoint.hash.toUpperCase(),checkpointTimestampMs:ranked[0].checkpoint.timestampMs,highWaterHeight:Math.max(highWaterHeight,highest),highestTip:highest};
}
