import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {TESTNET2,MAINNET_METADATA,captureHeader} from './decoder.mjs';
import {SiriusCollectorSource} from './source.mjs';
import {normalizeBookSide,collectBookDiagnostics,combineLocalDiagnostics} from './orderbook.mjs';
const folder=new URL('../docs/testnet2-reference/testnet2-fixtures/',import.meta.url);
const read=p=>JSON.parse(readFileSync(new URL(p,folder),'utf8'));
const b=captureHeader(read('blocks/block_9730367_empty.json')),prev=captureHeader(read('blocks/block_9730366_two_hop_trade.json')),now=b.timestampMs+100;
const files={USDT:{sell:'exchange_sell_usdt_bids.json',buy:'exchange_buy_usdt_asks.json'},BNB:{sell:'exchange_sell_bnb_bids_empty.json',buy:'exchange_buy_bnb_asks.json'}};
function raw(asset,side){return read('orderbook/'+files[asset][side])}
const opts=(asset,side)=>({asset,side,height:b.height,network:'testnet2'});
function mock(key,transform=(kind,x)=>x){
 let calls=0;
 return {url:'https://'+key+'.invalid',pins:TESTNET2,async validateAssets(){},async header(h){return transform('header',structuredClone(h===b.height?b:prev))},async tip(){calls++;return transform('tip'+calls,{...b,nodeKey:(key==='a'?'A':'B').repeat(64)})},async bookSide(asset,side){return transform(asset+side,raw(asset,side))}};
}
const inputs=(transform)=>({network:'testnet2',now,sources:[mock('a'),mock('b',transform)]});
const trade=()=>({status:'DIAGNOSTIC_WINDOW_READY',network:'testnet2',verifiedHeight:prev.height,verifiedBlockHash:prev.hash,verifiedTimeMs:prev.timestampMs,coverageStartMs:prev.timestampMs-86400000,observedAtMs:now,metrics:{XPX_USDT:{baseVolume:'2',quoteVolume:'1',tradeCount:1,lastPrice:'0.5'},XPX_BNB:{baseVolume:'0',quoteVolume:'0',tradeCount:0,lastPrice:null}},publicationAllowed:false});
const anchor={network:'testnet2',height:prev.height,hash:prev.hash,timestampMs:prev.timestampMs};
test('authentic book sides exact amounts and empty BNB bids',()=>{
 const r=normalizeBookSide(raw('USDT','buy'),opts('USDT','buy'));assert.equal(r.length,1);assert.equal(r[0].depth,'319629080');assert.equal(r[0].residual,'319629081');
 assert.deepEqual(normalizeBookSide(raw('BNB','sell'),opts('BNB','sell')),[]);
 assert.ok(normalizeBookSide(raw('USDT','sell'),opts('USDT','sell')).length>1);
 assert.equal(normalizeBookSide(raw('BNB','buy'),opts('BNB','buy'))[0].depth,'18750000');
});
test('residual string and uint64 tuple normalize identically',()=>{
 const a=raw('USDT','buy');const x=normalizeBookSide(a,opts('USDT','buy'));a[0].residualCost=[319629081,0];assert.deepEqual(normalizeBookSide(a,opts('USDT','buy')),x);
});
test('two-source bracketing and linked checkpoint; never historical or publishable',async()=>{
 const r=await collectBookDiagnostics({...inputs(),tradeAnchor:anchor});assert.equal(r.status,'CORROBORATED_LATEST_BOOK_DIAGNOSTIC',JSON.stringify(r));
 assert.equal(r.pairs.XPX_BNB.bid,null);assert.equal(r.pairs.XPX_USDT.asks[0][1],'319.62908');assert.equal(r.linkedTradeAnchor.hash,prev.hash);assert.equal(r.publicationAllowed,false);assert.equal(r.historicalStateVerified,false);
});
test('ordering differences are normalized; economically different offers refuse',async()=>{
 let r=await collectBookDiagnostics(inputs((kind,x)=>kind==='USDTsell'?x.reverse():x));assert.equal(r.status,'CORROBORATED_LATEST_BOOK_DIAGNOSTIC');
 r=await collectBookDiagnostics(inputs((kind,x)=>{if(kind==='USDTbuy')x[0].residualCost='1';return x}));assert.equal(r.status,'BOOK_UNAVAILABLE');assert.match(r.reason,/disagreement/);
});
test('tip changes mid-read and same-node aliases refuse',async()=>{
 let r=await collectBookDiagnostics(inputs((kind,x)=>{if(kind==='tip2')x.hash='0'.repeat(64);return x}));assert.match(r.reason,/changed/);
 r=await collectBookDiagnostics(inputs((kind,x)=>{if(kind.startsWith('tip'))x.nodeKey='A'.repeat(64);return x}));assert.match(r.reason,/Same node/);
});
test('stale or different tips fail; genuine empty book differs from missing data',async()=>{
 let r=await collectBookDiagnostics({...inputs(),now:now+121000});assert.match(r.reason,/Stale/);
 r=await collectBookDiagnostics(inputs((kind,x)=>{if(kind.startsWith('tip'))x.height--;return x}));assert.match(r.reason,/same tip/);
 r=await collectBookDiagnostics(inputs((kind,x)=>kind==='BNBsell'?null:x));assert.equal(r.status,'BOOK_UNAVAILABLE');assert.equal(r.pairs,null);
});
test('invalid mosaic, expired offer, duplicate owner and rounding disagreement refuse',()=>{
 for(const mutate of [a=>a[0].mosaicId=[1,0],a=>a[0].deadline=[1,0],a=>a.push(a[0]),a=>{a[0].initialCost='18446744073709551615';a[0].initialAmount=[1,0];a[0].amount=[1,0]}]){
  const a=raw('USDT','sell');mutate(a);assert.throws(()=>normalizeBookSide(a,opts('USDT','sell')));
 }
});
test('Mainnet book parser uses pinned mosaic; synthetic metadata variant only',()=>{
 const a=raw('USDT','buy'),m=BigInt('0x'+MAINNET_METADATA.assets.USDT);a[0].mosaicId=[Number(m&0xffffffffn),Number(m>>32n)];
 assert.equal(normalizeBookSide(a,{...opts('USDT','buy'),network:'mainnet'})[0].depth,'319629080');
 assert.throws(()=>normalizeBookSide(a,opts('USDT','buy')));
});
test('join preserves the actual different timestamps and excludes third routed pair',async()=>{
 const book=await collectBookDiagnostics({...inputs(),tradeAnchor:anchor}),r=combineLocalDiagnostics({trade:trade(),book,now});
 assert.equal(r.status,'LOCAL_DIAGNOSTIC_ONLY',JSON.stringify(r));assert.equal(r.tradeWindowEndMs,prev.timestampMs);assert.equal(r.bookTipMs,b.timestampMs);
 assert.equal(r.pairs.XPX_USDT.baseVolume,'2');assert.equal(r.pairs.XPX_BNB.lastPrice,null);assert.equal(r.pairs.BNB_USDT,undefined);assert.equal(r.publicationAllowed,false);
});
test('missing history, unlinked newer book, stale join and wrong network refuse',async()=>{
 const book=await collectBookDiagnostics({...inputs(),tradeAnchor:anchor});
 for(const t of [{...trade(),status:'CATCHING_UP'},{...trade(),network:'mainnet'},{...trade(),coverageStartMs:now}]){
  assert.equal(combineLocalDiagnostics({trade:t,book,now}).status,'DIAGNOSTIC_UNAVAILABLE');
 }
 assert.equal(combineLocalDiagnostics({trade:trade(),book:{...book,linkedTradeAnchor:null},now}).status,'DIAGNOSTIC_UNAVAILABLE');
 assert.equal(combineLocalDiagnostics({trade:trade(),book,now:now+121000}).status,'DIAGNOSTIC_UNAVAILABLE');
});
test('unrelated anchor and header path disagreement refuse',async()=>{
 let r=await collectBookDiagnostics({...inputs(),tradeAnchor:{...anchor,hash:'0'.repeat(64)}});assert.match(r.reason,/anchor mismatch/);
 r=await collectBookDiagnostics({...inputs((kind,x)=>{if(kind==='header'&&x.height===b.height)x.parentHash='0'.repeat(64);return x}),tradeAnchor:anchor});assert.match(r.reason,/discontinuity/);
});
test('transport exposes only fixed read-only book sides with no generic request',async()=>{
 const seen=[];const s=new SiriusCollectorSource({url:'https://a.invalid',network:'testnet2',fetchFn:async(url,opt)=>{seen.push([url,opt.method,opt.redirect]);return new Response('[]')}});
 assert.deepEqual(await s.bookSide('BNB','sell'),[]);assert.deepEqual(seen,[['https://a.invalid/exchange/sell/'+TESTNET2.assets.BNB,'GET','error']]);
 await assert.rejects(()=>s.bookSide('XPX','sell'));await assert.rejects(()=>s.bookSide('BNB','put'));await assert.rejects(()=>s.get('/transactions'));
});
