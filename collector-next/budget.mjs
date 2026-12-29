/** Offline quota planning only; no scheduler or calls. Estimate per provider. */
const int=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
export function planBudget({blockSeconds=15,cycleSeconds=300,emptyBasisPoints=0,extraPagesPerBlock=0,aggregatesPerBlock=0,confirmations=2,tipLag=0,bookRequestsPerCycle=0,quotaPerDay,headroomBasisPoints=2000,experimentalEmptyHeaderOnly=false}={}){
 if(!int(blockSeconds,1,3600)||!int(cycleSeconds,30,3600)||!int(emptyBasisPoints,0,10000)||!int(extraPagesPerBlock,0,1000)||!int(aggregatesPerBlock,0,1000)||!int(confirmations,2,64)||!int(tipLag,0,16)||!int(bookRequestsPerCycle,0,1000)||!int(quotaPerDay,1,1000000000)||!int(headroomBasisPoints,0,9000)||typeof experimentalEmptyHeaderOnly!=='boolean')throw Error('Invalid quota inputs');
 const blocks=Math.ceil(86400/blockSeconds),cycles=Math.ceil(86400/cycleSeconds);
 // 4 tip, 3 assets, 1 common, confirmation path, 1 tail; one full saved-head replay per cycle.
 const base=3+extraPagesPerBlock+aggregatesPerBlock;
 const fixed=9+(confirmations-1)+tipLag+base+bookRequestsPerCycle;
 const savings=experimentalEmptyHeaderOnly?Math.floor(blocks*emptyBasisPoints/10000):0;
 const daily=blocks*base-savings+cycles*fixed;
 const allowed=Math.floor(quotaPerDay*(10000-headroomBasisPoints)/10000);
 return {blocks,cycles,estimatedRequestsPerProvider:daily,estimatedCombinedRequests:2*daily,emptyHeaderSavingsPerProvider:savings,allowedPerProvider:allowed,withinEstimateBudget:daily<=allowed,publicationAllowed:false,note:'Estimate only; excludes reorg, failures, duplicate cycles and catch-up. Enforce transport budgets and provider terms separately.'};
}
