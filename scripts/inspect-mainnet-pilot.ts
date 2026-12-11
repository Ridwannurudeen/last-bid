import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {inspectMainnetTreasury} from '../web/lib/server/devnet.ts';
import {inspectTreasuryLedger,treasuryLimits} from '../web/lib/server/treasury-budget.ts';
import {inspectCoingeckoBudget} from '../web/lib/server/coingecko-budget.ts';
import {marketGateStatus} from '../web/lib/server/market-approval.ts';
import {inspectUpstreamBudget,upstreamPolicyConfigured} from '../web/lib/server/upstream-budget.ts';
import {pubkey} from '../src/core.ts';

type Observed<T extends (...args:never[])=>unknown>=Awaited<ReturnType<T>>|null;
export function pilotProblems({enabled,marketGateVerified,upstreamConfigured,treasury,limits,reservations,admission,upstreamAdmission}:{
  enabled:boolean;marketGateVerified:boolean;upstreamConfigured:boolean;
  treasury:Observed<typeof inspectMainnetTreasury>;limits:NonNullable<ReturnType<typeof treasuryLimits>>;
  reservations:Observed<typeof inspectTreasuryLedger>;admission:Observed<typeof inspectCoingeckoBudget>;
  upstreamAdmission:Observed<typeof inspectUpstreamBudget>;
}){
  const problems:string[]=[];
  if(!enabled)problems.push('issuance_disabled');
  if(!marketGateVerified)problems.push('market_gate_unverified');
  if(!upstreamConfigured)problems.push('upstream_policy_unconfigured');
  else if(!upstreamAdmission)problems.push('upstream_admissions_unavailable');
  if(!treasury)problems.push('chain_state_unavailable');
  if(!reservations)problems.push('treasury_ledger_unavailable');
  if(!admission)problems.push('coingecko_admissions_unavailable');
  if(treasury?.paused)problems.push('program_paused');
  if(treasury&&treasury.resalePrice!==0n)problems.push('pilot_resale_price_nonzero');
  if(treasury&&treasury.replay.used===treasury.replay.capacity)problems.push('sale_replay_window_full');
  if(treasury&&(treasury.price===0n||treasury.price>limits.price))problems.push('posted_price_outside_policy');
  if(treasury&&treasury.balance<treasury.existingHold)problems.push('existing_vault_liquidity_low');
  if(treasury&&treasury.balance<treasury.legacyHold)problems.push('fresh_spl_vault_liquidity_low');
  if(treasury&&treasury.balance<treasury.extendedHold)problems.push('fresh_token_2022_vault_liquidity_low');
  if(treasury&&reservations){
    const remaining=limits.debit-BigInt(reservations.debit);
    const mintsRemaining=limits.mints-BigInt(reservations.mints);
    if(remaining<treasury.price||mintsRemaining<0n)problems.push('daily_existing_sale_budget_low');
    if(remaining<treasury.price+treasury.activityRent||mintsRemaining<=0n)
      problems.push('daily_new_mint_budget_low');
  }
  if(admission)for(const lane of ['preview','sale'] as const){
    if(admission[lane].windowUsed>=admission[lane].windowLimit)problems.push(`coingecko_${lane}_window_exhausted`);
    if(admission[lane].creditsUsed>=admission[lane].creditLimit)problems.push(`coingecko_${lane}_rolling_credits_exhausted`);
  }
  if(upstreamAdmission)for(const provider of ['rpc','jupiter'] as const)for(const lane of ['preview','sale'] as const){
    const window=upstreamAdmission[provider][lane];
    if(window.windowUsed>=window.windowLimit)problems.push(`${provider}_${lane}_window_exhausted`);
  }
  return problems;
}

async function main(){
  const [action,program,...extra]=process.argv.slice(2);
  const limits=treasuryLimits();
  if(action!=='--check'||!pubkey(program)||extra.length||program!==process.env.LAST_BID_MAINNET_PROGRAM_ID)
    throw Error('Usage: node scripts/inspect-mainnet-pilot.ts --check CONFIGURED_MAINNET_PROGRAM_ID');
  if(!limits)throw Error('Configure the approved Mainnet treasury policy and program.');
  const signal=AbortSignal.timeout(12000);
  const upstreamConfigured=upstreamPolicyConfigured('mainnet-beta',{...process.env,NODE_ENV:'production'});
  const [chain,ledger,credits,gate,upstream]=await Promise.allSettled([
    inspectMainnetTreasury(signal),inspectTreasuryLedger(program,signal),inspectCoingeckoBudget(signal),marketGateStatus(),
    upstreamConfigured?inspectUpstreamBudget(signal):null,
  ]);
  const treasury=chain.status==='fulfilled'?chain.value:null;
  const reservations=ledger.status==='fulfilled'?ledger.value:null;
  const admission=credits.status==='fulfilled'?credits.value:null;
  const marketGateVerified=gate.status==='fulfilled'&&gate.value;
  const upstreamAdmission=upstream.status==='fulfilled'?upstream.value:null;
  const enabled=process.env.LAST_BID_ENABLE_MAINNET==='true';
  const observations={enabled,marketGateVerified,upstreamConfigured,treasury,limits,reservations,admission,upstreamAdmission};
  const problems=pilotProblems(observations);
  console.log(JSON.stringify({schema:'last-bid-pilot-inspection/1',program,...observations,problems},
    (_key,value:unknown)=>typeof value==='bigint'?String(value):value));
  if(problems.length)process.exitCode=2;
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main().catch(error=>{
  console.error(error instanceof Error?error.message:'Mainnet pilot inspection failed.');
  process.exitCode=1;
});
