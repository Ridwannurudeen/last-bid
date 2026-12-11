import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {getTransactionDecoder} from '@solana/kit';
import {Keypair,PublicKey} from '@solana/web3.js';
import {LiteSVM} from 'litesvm';
import {CONFIG_PAUSED_OFFSET,CONFIG_SIZE,CONFIG_VERSION_OFFSET} from '../../src/chain-layout.ts';
import {discriminator,pda} from '../../web/lib/server/abi.ts';
import {GENESIS} from '../../web/lib/server/devnet.ts';
import {preparePause} from '../../web/lib/server/program-pause.ts';

test('the exact operator packet pauses the local SBPF binary in unsigned simulation',async()=>{
  const source=readFileSync(new URL('../programs/last-bid/src/lib.rs',import.meta.url),'utf8');
  const declaration=source.match(/^declare_id!\("([1-9A-HJ-NP-Za-km-z]{32,44})"\);\r?$/m);
  assert(declaration,'Expected the exact program declaration for the simulation binary');
  const program=new PublicKey(process.env.LAST_BID_TEST_PROGRAM??declaration[1]);
  const loader='BPFLoaderUpgradeab1e11111111111111111111111';
  const elf=readFileSync(process.env.LAST_BID_TEST_ELF??new URL('../target/deploy/last_bid.so',import.meta.url));
  const svm=new LiteSVM().withSigverify(false);
  svm.addProgramWithLoader(program.toBase58(),elf,loader);
  const config=pda(program,'config'),admin=Keypair.generate().publicKey;
  const initial=Buffer.alloc(CONFIG_SIZE);
  discriminator('account:Config').copy(initial);
  admin.toBuffer().copy(initial,8);
  initial.writeBigUInt64LE(31n,CONFIG_VERSION_OFFSET);
  svm.setAccount({address:config.toBase58(),programAddress:program.toBase58(),data:initial,space:BigInt(initial.length),
    lamports:svm.minimumBalanceForRentExemption(BigInt(initial.length)),executable:false});
  svm.airdrop(admin.toBase58(),10_000_000n);
  const slot=Number(svm.getClock().slot),context={slot};
  const cluster=Object.hasOwn(GENESIS,'devnet')?'devnet':'localnet',genesis=GENESIS[cluster];
  assert(genesis,'Expected the genesis for the fixture environment');
  const decoder=getTransactionDecoder();
  const rpc={
    getGenesisHash:async()=>genesis,
    getMultipleAccountsInfoAndContext:async keys=>({context,value:keys.map(key=>{
      const account=svm.getAccount(key.toBase58());
      assert.equal(account.exists,true,`Missing simulated account ${key.toBase58()}`);
      const {programAddress,executable,data,lamports}=account;
      return {owner:new PublicKey(programAddress),executable,data:Buffer.from(data),lamports:Number(lamports)};
    })}),
    getLatestBlockhashAndContext:async()=>({context,value:{blockhash:svm.latestBlockhash(),lastValidBlockHeight:150}}),
    getFeeForMessage:async()=>({context,value:5000}),
    simulateTransaction:async transaction=>{
      assert(transaction.signatures[0].every(byte=>byte===0));
      const result=svm.simulateTransaction(decoder.decode(transaction.serialize()));
      assert.equal(typeof result.err,'undefined',typeof result.err==='function'?result.meta().logs().join('\n'):'');
      const account=result.postAccounts().find(entry=>entry.address===config.toBase58());
      assert(account);
      return {context,value:{err:null,accounts:[{owner:account.programAddress,executable:account.executable,
        lamports:Number(account.lamports),data:[Buffer.from(account.data).toString('base64'),'base64']}]}};
    },
    getBlockHeight:async()=>0,
    isBlockhashValid:async()=>({context,value:true}),
  };
  const reviewed=await preparePause(rpc,{cluster,program,config,admin,genesis});
  assert.equal(reviewed.status,'prepared');
  assert.equal(reviewed.expectedConfigVersion,'32');
  assert.equal(svm.getAccount(config.toBase58()).data[CONFIG_PAUSED_OFFSET],0);
});
