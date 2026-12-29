import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {u64,TESTNET2,MAINNET_METADATA,captureHeader,checkMosaic,decodeCapturedRoot,assembleCapturedPages,decodeBookSide} from './decoder.mjs';
const root=new URL('../docs/testnet2-reference/testnet2-fixtures/',import.meta.url);
const read=p=>JSON.parse(readFileSync(new URL(p,root),'utf8'));
const decode=p=>decodeCapturedRoot(read(p));
const pages=()=>Array.from({length:4},(_,i)=>read('pagination/block_9718271_embedded_multipage_page'+(i+1)+'.json'));
const header=()=>captureHeader(read('blocks/block_9718271_multipage_exchange.json'));
test('uint64 strictly preserves high bits and rejects malformed values',()=>{
 assert.equal(u64([2467466624,106]),457734000000n);
 for(const x of [[-1,0],[0,4294967296],[1.2,0],{},'18446744073709551616','01',Number.MAX_SAFE_INTEGER+1])assert.throws(()=>u64(x));
});
test('captured canonical network and all six mosaics',()=>{
 for(const [p,g,prefix] of [[TESTNET2,'blocks/block_1_genesis.json','testnet2'],[MAINNET_METADATA,'metadata/mainnet_readonly_block_1_genesis.json','mainnet_readonly']]){
  assert.equal(captureHeader(read(g),p).height,1);
  for(const [symbol,asset] of Object.entries(p.assets)){
   const n=prefix==='testnet2'?symbol.toLowerCase():symbol==='XPX'?'xpx':'w'+symbol.toLowerCase();
   assert.equal(checkMosaic(read('metadata/'+prefix+'_mosaic_'+n+'_'+asset+'.json'),asset).divisibility,6);
  }
 }
 assert.throws(()=>captureHeader(read('blocks/block_1_genesis.json'),MAINNET_METADATA));
});
test('three standalone exact amounts from manifest',()=>{
 const manifest=read('MANIFEST.json');
 for(const f of manifest.fixtures.filter(x=>x.category==='trades'&&x.expected)){
  const [l]=decode(f.file).legs;assert.equal(l.pair,f.expected.pair.replace('/','_'));assert.equal(l.side,f.expected.taker_side);assert.equal(l.baseAtomic,f.expected.base_atomic);assert.equal(l.quoteAtomic,f.expected.quote_atomic);
 }
});
test('four maker sweep has four unique fill identities',()=>{
 const r=decode('trades/xpx_bnb_multi_maker_4leg_sweep.json');assert.equal(r.legs.length,4);assert.equal(new Set(r.legs.map(l=>l.id)).size,4);assert.equal(r.finalityVerified,false);
});
test('atomic routes both directions reconcile exactly; publication disabled',()=>{
 for(const f of read('MANIFEST.json').fixtures.filter(x=>x.category==='two_hop'&&x.expected)){
  const r=decode(f.file),q=r.route,e=f.expected;assert.equal(r.routeStatus,'CANDIDATE_ONLY');assert.equal(q.side,e.taker_side);assert.equal(q.baseAtomic,e.base_bnb_atomic);assert.equal(q.quoteAtomic,e.quote_usdt_atomic);assert.equal(q.hop1XpxAtomic,e.hop1_xpx_atomic);assert.equal(q.hop2XpxAtomic,e.hop2_xpx_atomic);assert.equal(r.publicationAllowed,false);
 }
});
test('add cancel replace do not count as trades; hybrid counts its executed legs',()=>{
 for(const p of ['lifecycle/add_offer_bnb_standalone.json','lifecycle/cancel_offer_bnb_standalone.json','aggregates/atomic_replace_remove_plus_add.json'])assert.equal(decode(p).legs.length,0);
 assert.equal(decode('aggregates/hybrid_sweep_6makers_plus_resting_add.json').legs.length,6);
 assert.ok(decode('aggregates/atomic_replace_crossing_sweep_plus_add.json').legs.length>0);
});
test('partial fill lifecycle remainder matches both book DTO formats',()=>{
 const add=read('lifecycle/partial_fill_01_add_usdt_buy_offer.json').transaction.offers[0];
 let q=u64(add.mosaicAmount),b=u64(add.cost);
 for(const name of ['02_fill1_standalone','03_fill2_standalone','04_fill3_inside_2hop_aggregate']){
  for(const l of decode('lifecycle/partial_fill_'+name+'.json').legs.filter(l=>l.owner===read('lifecycle/partial_fill_01_add_usdt_buy_offer.json').transaction.signer&&l.pair==='XPX_USDT')){q-=BigInt(l.quoteAtomic);b-=BigInt(l.baseAtomic)}
 }
 const raw=read('orderbook/exchange_buy_usdt_asks.json')[0];assert.equal(q,u64(raw.amount));assert.equal(b,u64(raw.residualCost));assert.equal(b,319629081n);assert.equal(q,323145n);
 const decoded=decodeBookSide([raw],'USDT','ASK',9730367);assert.equal(decoded.rows.length,1);assert.equal(decoded.publicationAllowed,false);
 assert.deepEqual(decodeBookSide([{...raw,residualCost:[319629081,0]}],'USDT','ASK',9730367),decoded);
});
test('four pages have 33 rows, 12 roots, 21 children; no invented finality',()=>{
 const r=assembleCapturedPages(pages(),header());assert.equal(r.rowCount,33);assert.equal(r.rootCount,12);assert.equal(r.embeddedCount,21);assert.equal(r.publicationAllowed,false);
});
test('missing, repeated and inconsistent captured pages refuse',()=>{
 const pp=pages();assert.throws(()=>assembleCapturedPages(pp.slice(0,3),header()));assert.throws(()=>assembleCapturedPages([pp[0],pp[0],...pp.slice(2)],header()));
 const changed=pages();changed[3].data[0].meta.index=999;assert.throws(()=>assembleCapturedPages(changed,header()));
});
test('incomplete aggregate and malformed execution refuse',()=>{
 const a=read('two-hop/bnb_usdt_buy_bnb_aggregate_full.json');delete a.transaction.transactions;assert.throws(()=>decodeCapturedRoot(a));
 const b=read('trades/xpx_usdt_taker_buy_xpx_standalone.json');b.transaction.offers[0].cost=[0,0];assert.throws(()=>decodeCapturedRoot(b));
});
test('captured empty block and empty book are distinguishable from unavailable data',()=>{
 assert.equal(captureHeader(read('blocks/block_9730367_empty.json')).rootCount,0);
 assert.deepEqual(decodeBookSide(read('orderbook/exchange_sell_bnb_bids_empty.json'),'BNB','BID',9730367).rows,[]);
 assert.throws(()=>decodeBookSide(null,'BNB','BID',9730367));
});
test('seven receipt captures have no exchange fill receipts',()=>{
 for(const f of read('MANIFEST.json').fixtures.filter(x=>x.category==='receipts')){
  const r=read(f.file);const receipts=r.transactionStatements.flatMap(s=>s.receipts);
  assert.ok(receipts.length>0);assert.ok(receipts.every(x=>x.type===8515));
 }
});
