import {buildSnapshot,handleRequest} from './market-data.mjs';
export function fixture(asOfMs=Date.now()){
 const fill=(pair,i,baseAmount,quoteAmount,side='buy',offset=1000)=>({pair,txHash:i.toString(16).padStart(64,'0'),fillIndex:0,blockHeight:200-i,transactionIndex:0,timestampMs:asOfMs-offset,baseAmount,quoteAmount,side,confirmed:true,finalityVerified:true});
 return {schemaVersion:1,network:'testnet2',fixture:true,asOfMs,coverageStartMs:asOfMs-86400000,coverageEndMs:asOfMs,complete:true,
 trades:[fill('XPX_USDT',1,'100','0.01'),fill('XPX_USDT',2,'200','0.022','sell',2000),fill('XPX_BNB',3,'1000','0.0001')],
 books:{XPX_USDT:{confirmedOnly:true,bids:[['0.00009','1000']],asks:[['0.00011','900']]},XPX_BNB:{confirmedOnly:true,bids:[['0.00000009','1000']],asks:[]}}};
}
if(process.argv[1]&&import.meta.url===new URL('file://'+process.argv[1]).href){
 const snapshot=buildSnapshot(fixture(),{allowFixture:true});
 console.log(JSON.stringify({notice:'SYNTHETIC TESTNET 2 FIXTURE - NOT REAL EXCHANGE VOLUME',...handleRequest(snapshot,{path:'/summary'})},null,2));
}
