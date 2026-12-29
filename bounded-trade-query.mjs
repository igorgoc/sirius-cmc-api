/** Build a bounded *candidate* confirmed-transaction query. No fetch.
 * Sparse search results must never advance a canonical coverage cursor.
 * Per RC-16.5 native_l1_exchange.js:2382-2401 confirmed query dialect.
 * toHeight/pageNumber semantics not confirmed; deliberately not invented.
 */
const check=(v,m)=>{if(!v)throw new Error(m)};
const int=(v,min=1)=>Number.isSafeInteger(v)&&v>=min;
export function planRecentTradeRead({selection,lookbackBlocks=100000,pageSize=50,firstUnverifiedHeight}){
 check(selection?.fixture===true&&selection.ok===true&&Array.isArray(selection.selected)&&selection.selected.length>=2&&new Set(selection.selected).size===selection.selected.length&&int(selection.highestTip)&&int(selection.checkpointHeight)&&selection.checkpointHeight<=selection.highestTip,'Verified offline selection required');
 check(int(lookbackBlocks)&&lookbackBlocks<=100000&&int(pageSize)&&pageSize<=100&&int(firstUnverifiedHeight),'Explicit bounded lookback, page and coverage cursor required');
 const lookbackStart=Math.max(1,selection.highestTip-lookbackBlocks);
 // The sparse search is only a recent-candidate hint. If the contiguous cursor
 // is older, the canonical block scan MUST catch up separately, gap-free.
 const fromHeight=Math.max(1,Math.min(selection.checkpointHeight,Math.max(lookbackStart,firstUnverifiedHeight)));
 check(fromHeight>=lookbackStart,'Checkpoint outside bounded recent lookback');
 const requiresSequentialCatchup=firstUnverifiedHeight<fromHeight;
 const path=`/transactions/confirmed?type[]=16989&embedded=true&pageSize=${pageSize}&order=desc&fromHeight=${fromHeight}`;
 return {fixture:true,path,fromHeight,checkpointHeight:selection.checkpointHeight,firstUnverifiedHeight,requiresSequentialCatchup,coverageAuthority:false,mayAdvanceCursor:false,notes:'Result cap and sparse matches are not complete history; canonical block scan remains authoritative'};
}
