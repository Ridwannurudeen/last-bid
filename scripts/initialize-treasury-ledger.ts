import {initializeTreasuryLedger} from '../web/lib/server/treasury-budget.ts';

async function main(){
  const [action,program,...extra]=process.argv.slice(2);
  if(action!=='--initialize'||!program||extra.length||program!==process.env.LAST_BID_MAINNET_PROGRAM_ID)
    throw Error('Usage: node scripts/initialize-treasury-ledger.ts --initialize CONFIGURED_MAINNET_PROGRAM_ID');
  const status=await initializeTreasuryLedger(program,AbortSignal.timeout(5000));
  console.log(status==='initialized'?'Initialized the empty Mainnet treasury ledger.':'The ledger already exists. No balances were reset.');
}

main().catch(error=>{
  console.error(error instanceof Error?error.message:'Treasury ledger initialization failed.');
  process.exitCode=1;
});
