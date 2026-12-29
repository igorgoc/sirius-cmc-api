/** Pinned public reference metadata. Not live-verified or a deployment config.
 * RC-16.5 dashboard/testnet2_config.js:55-57 and Watchtower wrangler.toml:28-29.
 * Network and asset IDs were also supplied by the developer. All six decimals
 * are developer-attested and still require an authorized chain validation.
 */
export const MAINNET_REFERENCE=Object.freeze({
 network:'mainnet',networkType:184,
 generationHash:'10540AD3A1BF46B1A05D8B1CF0252BC9FB2E0B53CFD748262B0CE341CEAFEB6B',
 assets:Object.freeze({XPX:'402B2F579FAEBC59',USDT:'1F860AF8E86E6BB0',BNB:'29359BDADDA3F2FD'}),
 divisibility:Object.freeze({XPX:6,USDT:6,BNB:6}),
 candidateOrigins:Object.freeze(['https://arcturus.xpxsirius.io','https://aldebaran.xpxsirius.io','https://betelgeuse.xpxsirius.io']),
 sourceCommit:'d9e51b0bb14ce50a65b68ad8e37f7eaa1fe3aeeb',
 productionEnabled:false
});
