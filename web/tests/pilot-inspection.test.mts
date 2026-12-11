import assert from 'node:assert/strict';
import {test} from 'node:test';
import {pilotProblems} from '../../scripts/inspect-mainnet-pilot.ts';

const window=(windowUsed=0,windowLimit=10)=>({windowUsed,windowLimit,windowMs:61000});
const credits={windowUsed:0,windowLimit:100,windowResetMs:null,creditsUsed:0,creditLimit:200000,creditsObserved:false};
const healthy={
  enabled:true,marketGateVerified:true,upstreamConfigured:true,
  treasury:{slot:1,paused:false,price:25000n,resalePrice:0n,configVersion:0n,finalizedSales:0n,
    balance:10000000n,activityRent:1000000n,existingHold:1000000n,legacyHold:4000000n,extendedHold:4100000n,
    replay:{used:0,capacity:64}},
  limits:{price:25000n,debit:10000000n,mints:3n},
  reservations:{day:21000,debit:0,mints:0,nextDebit:0,nextMints:0},
  admission:{preview:credits,sale:credits},
  upstreamAdmission:{rpc:{preview:window(),sale:window()},jupiter:{preview:window(),sale:window()}},
};

test('pilot inspection distinguishes a full lane from an unavailable or unconfigured provider budget',()=>{
  assert.deepEqual(pilotProblems(healthy),[]);
  assert.deepEqual(pilotProblems({...healthy,upstreamAdmission:{rpc:{preview:window(9),sale:window(10)},
    jupiter:{preview:window(6,5),sale:window()}}}),['rpc_sale_window_exhausted','jupiter_preview_window_exhausted']);
  assert.deepEqual(pilotProblems({...healthy,upstreamAdmission:null}),['upstream_admissions_unavailable']);
  assert.deepEqual(pilotProblems({...healthy,upstreamConfigured:false,upstreamAdmission:null}),['upstream_policy_unconfigured']);
});

test('pilot inspection flags finalized resale configuration even while the issuer or program is paused',()=>{
  assert.deepEqual(pilotProblems({...healthy,enabled:false,treasury:{...healthy.treasury,paused:true,resalePrice:21000n}}),
    ['issuance_disabled','program_paused','pilot_resale_price_nonzero']);
  assert.deepEqual(pilotProblems({...healthy,treasury:null,reservations:null}),['chain_state_unavailable','treasury_ledger_unavailable']);
});
