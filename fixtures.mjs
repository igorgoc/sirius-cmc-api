import {createHash} from 'node:crypto';
import {ArchiveSource} from './archive-source.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex').toUpperCase();
export function fixtures(now=1_800_000_000_000,{maxBlocksPerCycle=3}={}){
 const config={mode:'offline_fixture',network:'testnet2',networkType:168,generationHash:hash('DEMO GENESIS NOT REAL'),
  anchorHeight:100,anchorParentHash:hash('DEMO ANCHOR NOT REAL'),minConfirmations:2,maxBlocksPerCycle,maxReorgDepth:8,
  maxTipAgeMs:120000,maxTipDivergence:1,maxSnapshotAgeMs:120000,assets:{XPX:'0000000000000001',USDT:'0000000000000002',BNB:'0000000000000003'}};
 const offsets=[-86460000,-80000000,-40000000,-30000,-20000,-10000,0];
 let parent=config.anchorParentHash;
 const blocks=offsets.map((o,i)=>{
  const height=100+i,blockHash=hash('DEMO BLOCK '+height);
  const b={height,hash:blockHash,parentHash:parent,timestampMs:now+o,complete:true,transactions:[]};parent=blockHash;return b;
 });
 const tx=(height,type,innerIndex,transactionIndex,offers)=>({rootHash:hash('DEMO TX '+height+':'+transactionIndex),type,innerIndex,transactionIndex,confirmed:true,offers});
 const offer=(mosaicId,cost,mosaicAmount,type=1)=>({mosaicId,cost,mosaicAmount,type});
 blocks[1].transactions.push(tx(101,16989,null,0,[offer(config.assets.USDT,'100000000','10000')]));
 blocks[2].transactions.push(tx(102,16989,null,0,[offer(config.assets.USDT,'200000000','22000',0)]));
 // Synthetic atomic route: two executed native legs within one root, unique inner ordinals.
 blocks[4].transactions.push(tx(104,16989,0,0,[offer(config.assets.BNB,'1000000000','100')]),tx(104,16989,1,0,[offer(config.assets.USDT,'1000000000','100000',0)]));
 const books={height:105,blockHash:blocks[5].hash,confirmedOnly:true,pairs:{
 XPX_USDT:{confirmedOnly:true,bids:[['0.00009','1000']],asks:[['0.00011','900']]},
 XPX_BNB:{confirmedOnly:true,bids:[['0.00000009','1000']],asks:[['0.00000012','900']]}}};
 const tip={height:106,timestampMs:now,networkType:168,generationHash:config.generationHash};
 const mk=url=>({fixture:true,sourceUrl:url,tip:structuredClone(tip),blocks:structuredClone(blocks),books:structuredClone(books)});
 return {now,config,archives:[mk('https://archive-a.invalid'),mk('https://archive-b.invalid')]};
}
export const sourcesOf=x=>x.archives.map(a=>new ArchiveSource(a));
