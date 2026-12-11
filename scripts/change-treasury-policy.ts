import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {pubkey,raw} from '../src/core.ts';
import {inspectMainnetTreasury} from '../web/lib/server/devnet.ts';
import type {Env} from '../web/lib/server/evidence-store.ts';
import {changeTreasuryPolicy,inspectTreasuryLedger,treasuryLimits} from '../web/lib/server/treasury-budget.ts';

const real={inspectMainnetTreasury,changeTreasuryPolicy,inspectTreasuryLedger};
const policyErrors=new Set(['Invalid proposed treasury policy.','Proposed treasury policy is unchanged.',
  'Proposed treasury limits are below active reservations.']);
export async function treasuryPolicyCommand(args:string[],env:Env=process.env,operations=real){
  const [mode,program,price,debit,mints,configVersion,...extra]=args;
  const apply=mode==='--apply';
  if((!apply&&mode!=='--check')||!pubkey(program)||program!==env.LAST_BID_MAINNET_PROGRAM_ID||
    extra.length||(apply?typeof configVersion!=='string'||!raw(configVersion):configVersion!==undefined))
    throw Error('Usage: node scripts/change-treasury-policy.ts --check PROGRAM NEW_PRICE NEW_DAILY_DEBIT NEW_DAILY_MINTS, or --apply with the same arguments followed by CHECKED_CONFIG_VERSION.');
  const current=treasuryLimits(env);
  const proposedEnv={...env,LAST_BID_MAX_SALE_PRICE_LAMPORTS:price,LAST_BID_DAILY_TREASURY_DEBIT_LAMPORTS:debit,LAST_BID_DAILY_NEW_MINTS:mints};
  const proposed=treasuryLimits(proposedEnv);
  if(!current||!proposed)throw Error('Provide valid current and proposed treasury limits.');
  const signal=AbortSignal.timeout(25000);
  const before=await operations.inspectMainnetTreasury(signal).catch(()=>null);
  if(!before||!before.paused||before.price<=0n||before.price>proposed.price)
    throw Error('A finalized paused program with a positive posted price within the proposed cap is required.');
  if(apply&&String(before.configVersion)!==configVersion)throw Error('The finalized config version changed after review.');
  const unconfirmed='The policy update was not confirmed. Check the ledger under the proposed caps and reverify the pause before retrying or resuming.';
  const result=await operations.changeTreasuryPolicy(program,proposed,apply,signal,env).catch(error=>{
    if(apply)throw Error(unconfirmed);
    throw Error(error instanceof Error&&policyErrors.has(error.message)?error.message:'Treasury policy check could not be verified.');
  });
  let readback:null|Awaited<ReturnType<typeof inspectTreasuryLedger>>=null;
  if(apply){
    const [chain,ledger]=await Promise.allSettled([
      operations.inspectMainnetTreasury(signal),operations.inspectTreasuryLedger(program,signal,proposedEnv),
    ]);
    if(chain.status!=='fulfilled'||ledger.status!=='fulfilled'||chain.value.slot<before.slot||
      !chain.value.paused||chain.value.configVersion!==before.configVersion||chain.value.price!==before.price)
      throw Error(unconfirmed);
    readback=ledger.value;
    const expected=readback.day===result.day?result:readback.day===result.day+1?
      {debit:result.nextDebit,mints:result.nextMints,nextDebit:0,nextMints:0}:null;
    if(!expected||readback.debit!==expected.debit||readback.mints!==expected.mints||
      readback.nextDebit!==expected.nextDebit||readback.nextMints!==expected.nextMints)throw Error(unconfirmed);
  }
  return {schema:'last-bid-treasury-policy-change/1',program,current,proposed,pausedSlot:before.slot,
    configVersion:before.configVersion,postedPrice:before.price,result,readback};
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  treasuryPolicyCommand(process.argv.slice(2)).then(result=>{
    console.log(JSON.stringify(result,(_key,value:unknown)=>typeof value==='bigint'?String(value):value));
  }).catch(error=>{
    console.error(error instanceof Error?error.message:'Treasury policy change could not be verified.');
    process.exitCode=1;
  });
}
