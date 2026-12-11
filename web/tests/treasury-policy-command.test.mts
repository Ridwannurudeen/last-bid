import assert from 'node:assert/strict';
import {test} from 'node:test';
import {treasuryPolicyCommand} from '../../scripts/change-treasury-policy.ts';

type Operations=NonNullable<Parameters<typeof treasuryPolicyCommand>[2]>;
const program='1'.repeat(31)+'4';
const env={LAST_BID_MAINNET_PROGRAM_ID:program,LAST_BID_MAX_SALE_PRICE_LAMPORTS:'5000',
  LAST_BID_DAILY_TREASURY_DEBIT_LAMPORTS:'50000',LAST_BID_DAILY_NEW_MINTS:'4'};
const proposal=[program,'8000','70000','5'];
const chain={slot:500,paused:true,price:2000n,resalePrice:0n,configVersion:7n,finalizedSales:1n,balance:10000000n,
  activityRent:1000000n,existingHold:1002000n,legacyHold:4000000n,extendedHold:4100000n,replay:{used:1,capacity:64}};
const totals={day:21000,debit:5500,mints:1,nextDebit:5500,nextMints:1};

test('treasury policy tool checks read-only, then verifies a separate apply under the proposed caps',async()=>{
  const calls:string[]=[];
  const ops:Operations={
    inspectMainnetTreasury:async()=>{calls.push('chain');return chain;},
    changeTreasuryPolicy:async(target,limits,apply,_signal,original)=>{
      assert.equal(target,program);
      assert.equal(original,env);
      assert.deepEqual(limits,{price:8000n,debit:70000n,mints:5n});
      calls.push(apply?'apply':'check');
      return {...totals,status:apply?'applied':'checked'};
    },
    inspectTreasuryLedger:async(target,_signal,newEnv)=>{
      calls.push('ledger');
      assert.equal(target,program);
      assert.equal(newEnv?.LAST_BID_DAILY_TREASURY_DEBIT_LAMPORTS,'70000');
      return totals;
    },
  };
  const reviewed=await treasuryPolicyCommand(['--check',...proposal],env,ops);
  assert.deepEqual(calls,['chain','check']);
  assert.equal(reviewed.configVersion,7n);
  assert.equal(reviewed.readback,null);
  assert.deepEqual(reviewed.result,{...totals,status:'checked'});
  calls.length=0;
  const updated=await treasuryPolicyCommand(['--apply',...proposal,String(reviewed.configVersion)],env,ops);
  assert.deepEqual(calls,['chain','apply','chain','ledger']);
  assert.deepEqual(updated.result,{...totals,status:'applied'});
  assert.deepEqual(updated.readback,totals);
});

test('treasury policy apply cannot write with a different program, stale version, unpaused config or excess posted price',async()=>{
  const ops:Operations={
    inspectMainnetTreasury:async()=>chain,
    changeTreasuryPolicy:async()=>assert.fail('unexpected ledger change'),
    inspectTreasuryLedger:async()=>assert.fail('unexpected ledger readback'),
  };
  await assert.rejects(treasuryPolicyCommand(['--apply',...proposal],env,ops),/Usage/);
  await assert.rejects(treasuryPolicyCommand(['--apply',...proposal,'7'],{...env,LAST_BID_MAINNET_PROGRAM_ID:undefined},ops),/Usage/);
  await assert.rejects(treasuryPolicyCommand(['--apply',...proposal,'6'],env,ops),/version changed/);
  for(const changed of [{paused:false},{price:8001n}]){
    await assert.rejects(treasuryPolicyCommand(['--apply',...proposal,'7'],env,
      {...ops,inspectMainnetTreasury:async()=>({...chain,...changed})}),/finalized paused program/);
  }
});

test('treasury policy tool reports an uncertain result without retrying a write',async()=>{
  let writes=0,reads=0;
  const ops:Operations={
    inspectMainnetTreasury:async()=>++reads===1?chain:{...chain,configVersion:8n},
    changeTreasuryPolicy:async()=>{writes++;return {...totals,status:'applied'};},
    inspectTreasuryLedger:async()=>totals,
  };
  await assert.rejects(treasuryPolicyCommand(['--apply',...proposal,'7'],env,ops),/not confirmed/);
  assert.equal(writes,1);
  reads=0;
  await assert.rejects(treasuryPolicyCommand(['--apply',...proposal,'7'],env,
    {...ops,changeTreasuryPolicy:async()=>{writes++;throw Error('transport stopped');}}),/not confirmed/);
  assert.equal(writes,2);
  assert.equal(reads,1);
});

test('treasury policy readback must preserve the applied reservations, including carry at midnight',async()=>{
  const ops:Operations={
    inspectMainnetTreasury:async()=>chain,
    changeTreasuryPolicy:async()=>({...totals,status:'applied'}),
    inspectTreasuryLedger:async()=>({...totals,debit:0,mints:0,nextDebit:0,nextMints:0}),
  };
  await assert.rejects(treasuryPolicyCommand(['--apply',...proposal,'7'],env,ops),/not confirmed/);
  const crossed={day:totals.day+1,debit:totals.nextDebit,mints:totals.nextMints,nextDebit:0,nextMints:0};
  const result=await treasuryPolicyCommand(['--apply',...proposal,'7'],env,{...ops,inspectTreasuryLedger:async()=>crossed});
  assert.deepEqual(result.readback,crossed);
  for(const changed of [{...crossed,day:totals.day+2},{...crossed,nextDebit:2},{...crossed,debit:0,mints:0}]){
    await assert.rejects(treasuryPolicyCommand(['--apply',...proposal,'7'],env,
      {...ops,inspectTreasuryLedger:async()=>changed}),/not confirmed/);
  }
});

test('dry-run operator errors preserve known policy messages and redact transport details',async()=>{
  const ops:Operations={
    inspectMainnetTreasury:async()=>chain,
    changeTreasuryPolicy:async()=>{throw Error('transport detail containing a fixture credential marker');},
    inspectTreasuryLedger:async()=>assert.fail('unexpected ledger readback'),
  };
  await assert.rejects(treasuryPolicyCommand(['--check',...proposal],env,ops),
    {message:'Treasury policy check could not be verified.'});
  await assert.rejects(treasuryPolicyCommand(['--check',...proposal],env,
    {...ops,changeTreasuryPolicy:async()=>{throw Error('Proposed treasury limits are below active reservations.');}}),
    {message:'Proposed treasury limits are below active reservations.'});
});
