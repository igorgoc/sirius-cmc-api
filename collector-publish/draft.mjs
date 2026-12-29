/** Local collector-to-publisher data contract draft. Read-only and NOT signable.
 * Existing collector evidence is diagnostic, so no automatic promotion.
 */
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {readWindow} from '../collector-next/window.mjs';
import {combineLocalDiagnostics} from '../collector/orderbook.mjs';
import {digest,hostname,pinsFor} from '../collector/source.mjs';
import {DAY,check,int} from './market.mjs';
const direct=['XPX_USDT','XPX_BNB'];
const row=r=>({id:r.id,height:r.height,txIndex:r.tx_index,innerIndex:r.inner_index,offerIndex:r.offer_index,timestampMs:r.time_ms,baseAtomic:r.base,quoteAtomic:r.quote,side:r.side});
export function exportDiagnosticDraft({dir,config,sourceOrigins,book,now=Date.now(),maxRows=10000}){
 let db;
 try{
  check(int(maxRows,1,10000),'Invalid draft row budget');
  const w=readWindow({dir,config,sourceOrigins,now,maxRows:1000000});
  check(w.status==='LOCAL_WINDOW_READY','Window unavailable');
  const trade={status:'DIAGNOSTIC_WINDOW_READY',publicationAllowed:false,network:w.network,verifiedHeight:w.checkpoint.height,verifiedBlockHash:w.checkpoint.hash,verifiedTimeMs:w.checkpoint.timestamp,coverageStartMs:w.coverageStartMs,observedAtMs:w.observedAtMs,metrics:w.markets};
  check(combineLocalDiagnostics({trade,book,now}).status==='LOCAL_DIAGNOSTIC_ONLY','Book not linked or fresh');
  const identity=digest({...(config.experimentalEmptyHeaderOnly===true?{experimentalEmptyHeaderOnly:true}:{}),network:config.network,anchorHeight:config.anchorHeight,anchorParentHash:config.anchorParentHash.toUpperCase(),confirmations:config.confirmations,sourceHosts:sourceOrigins.map(hostname).sort()});
  db=new DatabaseSync(join(dir,'collector.sqlite'),{readOnly:true});db.exec('PRAGMA query_only=ON; BEGIN');
  const meta=k=>db.prepare('SELECT value FROM meta WHERE key=?').get(k)?.value;
  const h=db.prepare('SELECT * FROM blocks ORDER BY height DESC LIMIT 1').get();
  check(meta('identity')===identity&&meta('status')==='DIAGNOSTIC_WINDOW_READY'&&Number(meta('last_cycle_ms'))===w.observedAtMs&&h.height===w.checkpoint.height&&h.hash===w.checkpoint.hash&&h.time_ms===w.checkpoint.timestamp,'Collector changed during draft');
  let n=0;const markets={};
  for(const p of direct){
   const rows=db.prepare('SELECT * FROM fills WHERE pair=? AND time_ms>? AND time_ms<=? ORDER BY height DESC,tx_index DESC,inner_index DESC,offer_index DESC').iterate(p,h.time_ms-DAY,h.time_ms);
   const fills=[];for(const x of rows){check(++n<=maxRows,'Draft row budget exceeded');fills.push(row(x))}
   check(fills.length===w.markets[p].trade_count,'Window changed during draft');
   const old=db.prepare('SELECT * FROM fills WHERE pair=? AND time_ms<=? ORDER BY height DESC,tx_index DESC,inner_index DESC,offer_index DESC LIMIT 1').get(p,h.time_ms-DAY);
   markets[p]={fills,lastBeforeWindow:old?row(old):null,bids:book.pairs[p].bids,asks:book.pairs[p].asks};
  }
  db.exec('COMMIT');
  return {kind:'LOCAL_DIAGNOSTIC_DRAFT',publicationAllowed:false,network:w.network,assets:pinsFor(w.network).assets,coverageStartMs:w.coverageStartMs,checkpoint:{height:h.height,hash:h.hash,timestampMs:h.time_ms},bookCheckpoint:{height:book.bookHeight,hash:book.bookBlockHash,timestampMs:book.bookTipTimestampMs},bookLinkedTradeHash:h.hash,markets,routeDiagnostics:w.routeDiagnostics,missing:['OPERATOR_ACCEPTANCE','PROVENANCE_AND_VENUE_ATTRIBUTION','SOURCE_IDENTITY_MAPPING','PRODUCTION_APPROVED_ADAPTER']};
 }catch(e){return {kind:'DRAFT_UNAVAILABLE',publicationAllowed:false,reason:String(e.message||e)}}finally{db?.close()}
}
