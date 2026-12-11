import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const sdkRoot=fileURLToPath(new URL('../',import.meta.url));
const compiler=fileURLToPath(new URL('../../web/node_modules/typescript/bin/tsc',import.meta.url));
const readJson=path=>JSON.parse(readFileSync(path,'utf8'));
const npm=process.env.npm_execpath;

test('packed SDK installs outside the repository and exposes working ESM and TypeScript entry points',()=>{
  assert(npm,'Run the SDK tests with npm --prefix sdk test so the package check can use the same npm CLI.');
  const consumer=mkdtempSync(join(realpathSync(tmpdir()),'last-bid-sdk-consumer-'));
  const node=(args,cwd=consumer)=>execFileSync(process.execPath,args,{cwd,encoding:'utf8'});
  const localInstall=['--offline','--ignore-scripts','--no-audit','--no-fund'];
  try{
    const manifest=readJson(join(sdkRoot,'package.json'));
    const lock=readJson(join(sdkRoot,'package-lock.json'));
    const name='last-bid-packed-consumer';
    const root={name,version:'0.0.0',private:true,type:'module',dependencies:manifest.dependencies};
    writeFileSync(join(consumer,'package.json'),JSON.stringify(root));
    writeFileSync(join(consumer,'package-lock.json'),JSON.stringify({...lock,name,version:root.version,
      packages:{...lock.packages,'':root}}));
    const [packed]=JSON.parse(node([npm,'pack','--ignore-scripts','--json','--pack-destination',consumer],sdkRoot));
    assert.equal(packed.name,manifest.name);
    assert.equal(manifest.private,true);
    assert(packed.files.some(file=>file.path==='dist/sdk/index.d.ts'));
    node([npm,'ci',...localInstall]);
    node([npm,'install',...localInstall,'--save-exact','./'+packed.filename]);

    writeFileSync(join(consumer,'consumer.mts'),`
import * as sdk from '@last-bid/sdk';
import { Connection } from '@solana/web3.js';
import type { ReviewSaleInput, WalletScan } from '@last-bid/sdk';

const wallet = 'So11111111111111111111111111111111111111112';
const rpc: ReviewSaleInput['rpc'] = new Connection('https://rpc.example.test');
if (!rpc.rpcEndpoint.endsWith('.test')) throw Error('Expected the consumer RPC type');
if (Object.keys(sdk).sort().join(',') !== 'LastBidError,createLastBidClient') throw Error('Unexpected public entry point');

let reads = 0;
const client = sdk.createLastBidClient({ baseUrl: 'https://last-bid.example', fetch: async (url, init) => {
  const req = new URL(String(url));
  if (req.pathname !== '/api/scan' || req.searchParams.get('wallet') !== wallet || init?.method !== 'GET') throw Error('Unexpected request');
  reads++;
  return Response.json({ wallet, mode: 'mainnet-readonly', rows: [], notes: [], tokenAccounts: 0, scanned: 0, nextCursor: null });
} });
const result: WalletScan = await client.scanWallet({ wallet });
if (result.wallet !== wallet || reads !== 1) throw Error('Expected one successful scan');
`);
    node([compiler,'--strict','--noEmit','--module','NodeNext','--target','ES2022','consumer.mts']);
    node(['consumer.mts']);
  }finally{
    assert.equal(dirname(realpathSync(consumer)),realpathSync(tmpdir()));
    rmSync(consumer,{recursive:true,force:true});
  }
});
