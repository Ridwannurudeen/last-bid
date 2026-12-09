import {readFile} from 'node:fs/promises';
import {gateReceiptFromProbe,validateGateReceipt} from '../src/gate-receipt.ts';
import {stable,hash} from '../src/core.ts';
const [file,owner]=process.argv.slice(2);
if(!file||!owner){console.error('Usage: npm run verify-gate -- PRIVATE-PROBE.JSON OWNER_PUBLIC_ADDRESS');process.exit(2);}
try{
  const result=JSON.parse(await readFile(file,'utf8'));
  const receipt=gateReceiptFromProbe(result,owner);
  const digest=hash(receipt);
  if(!validateGateReceipt(receipt,digest,owner))throw Error('Report gate did not validate.');
  console.log('LAST_BID_GATE_RECEIPT_BASE64='+Buffer.from(stable(receipt)).toString('base64'));
  console.log('LAST_BID_GATE_SHA256='+digest);
  console.log('LAST_BID_GATE_OWNER='+owner);
}catch(e){console.error(e instanceof Error?e.message:'Unverified gate.');process.exitCode=1;}
