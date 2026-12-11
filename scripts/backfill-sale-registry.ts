import {backfillSaleRegistry,clusterOf} from '../web/lib/server/devnet.ts';
import {hasDurableEvidence} from '../web/lib/server/evidence-store.ts';
import {pubkey} from '../src/core.ts';

async function main(){
  const [action,network,mint,duration='180',...extra]=process.argv.slice(2);
  const cluster=clusterOf(network);
  const timeout=Number(duration)*1000;
  if(action!=='--apply'||!cluster||!pubkey(mint)||extra.length||!/^[1-9][0-9]{0,6}$/.test(duration)||timeout>2147483647)
    throw Error('Usage: node scripts/backfill-sale-registry.ts --apply mainnet-beta|devnet MINT [DEADLINE_SECONDS]');
  if(!hasDurableEvidence())throw Error('Configure the approved durable registry destination before backfill.');
  const checkpoint=await backfillSaleRegistry(cluster,mint,AbortSignal.timeout(timeout));
  console.log(JSON.stringify(checkpoint));
}

main().catch(error=>{
  console.error(error instanceof Error?error.message:'Registry backfill failed.');
  process.exitCode=1;
});
