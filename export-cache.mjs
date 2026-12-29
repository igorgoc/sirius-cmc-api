/** Prepare an offline fixture cache payload; no Cloudflare credentials or calls. */
import {writeFileSync} from 'node:fs';
import {readJsonBounded} from './archive-source.mjs';
import {makeEnvelope} from './snapshot-envelope.mjs';
const [input,output]=process.argv.slice(2);
if(!input||!output)throw new Error('Usage: node export-cache.mjs demo-state/snapshot.json new-cache-envelope.json');
const envelope=await makeEnvelope(readJsonBounded(input));
writeFileSync(output,envelope,{flag:'wx',mode:0o600});
console.log('Prepared TESTNET2 FIXTURE envelope locally. Nothing uploaded.');
