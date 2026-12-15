import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PublicKey} from '@solana/web3.js';
import {adaptRegistered} from '../ui/wallet-standard.ts';

test('restore uses only a currently authorized matching account without connecting or signing',()=>{
  const key=new PublicKey('11111111111111111111111111111111');
  const account={address:key.toBase58(),publicKey:key.toBytes(),chains:['solana:mainnet'],features:['solana:signTransaction']};
  const entry={chains:account.chains,accounts:[account],features:{
    'standard:connect':{connect:()=>assert.fail('no prompt during restore')},
    'standard:events':{on:()=>()=>{}},
    'solana:signTransaction':{supportedTransactionVersions:['legacy'],signTransaction:()=>assert.fail('no signature during restore')},
  }};
  const restore=()=>adaptRegistered(entry as never,'mainnet-beta',true);
  assert.equal(restore()?.publicKey?.toString(),account.address);
  assert.equal(adaptRegistered(entry as never,'devnet',true),undefined);
  entry.accounts=[{...account,address:'different'}];
  assert.equal(restore(),undefined);
  entry.accounts=[];
  assert.equal(restore(),undefined);
});

test('one wallet provider covers the shared header, checks and site navigation',()=>{
  const read=(file:string)=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
  assert.match(read('app/layout.tsx'),/<WalletProvider>.*<SiteHeader\/>\{children\}.*<\/WalletProvider>/);
  for(const file of ['ui/chrome.tsx','ui/workbench.tsx'])assert.match(read(file),/useWallet\(\)/);
  for(const label of ['Connect wallet','Copy address','Check my wallet','Disconnect','Finish your sale'])assert.ok(read('ui/chrome.tsx').includes(label));
});
