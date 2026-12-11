import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmdirSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {SOL,TOKEN,USDC,TOKEN22} from '../src/core.ts';
import {Net} from '../src/providers.ts';
import {scan} from '../src/probe.ts';
import {gateReceiptFromProbe} from '../src/gate-receipt.ts';

const wallet='11111111111111111111111111111111';
const account={address:USDC,mint:TOKEN22,amount:'1',program:TOKEN,decimals:6,state:'initialized',
  lamports:2039280,delegate:null,closeAuthority:null};

test('expanded RPC history checks only the exact owned source and asks for one extra signature',async()=>{
  const reads:unknown[]=[];
  const net=new Net({},async (_url,req)=>{
    const body=JSON.parse(String(req?.body));
    assert.equal(body.method,'getSignaturesForAddress');
    reads.push(body.params);
    return Response.json({result:[]});
  });
  net.accounts=async()=>[account,{...account,address:TOKEN}];
  net.quote=async()=>({kind:'unknown',reason:'fixture ambiguous quote'});
  const report=await scan(net,wallet,{source:USDC,publicMode:'estimates',fallback:true,rpcHistoryLimit:64});
  assert.deepEqual(reads,[[USDC,{commitment:'finalized',limit:65}]]);
  assert.equal(report.rows.length,1);
  assert.equal(report.rows[0].address,USDC);
  assert.equal(report.rows[0].costMicros,null);
  assert.equal(report.complete,false);
  assert.deepEqual(report.history.sourceRpc?.coverage,{limit:64,listed:0,examined:0,truncated:false});
  assert.equal((await scan(net,wallet,{source:SOL,publicMode:'estimates',fallback:true,rpcHistoryLimit:60})).scanned,0);
  assert.equal(reads.length,1);
  for(const scope of [{rpcHistoryLimit:64},{source:USDC,rpcHistoryLimit:65},{source:USDC,rpcHistoryLimit:0}]){
    await assert.rejects(scan(net,wallet,{publicMode:'estimates',fallback:true,...scope}),/exact source account/);
  }
});

test('CLI source diagnostics have a private report type and cannot enter commissioning',t=>{
  const dir=mkdtempSync(join(tmpdir(),'last-bid-source-'));
  const paths=['wallet-1.json','probe.json'].map(file=>join(dir,file));
  t.after(()=>{
    for(const path of paths){
      try{unlinkSync(path);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
    }
    rmdirSync(dir);
  });
  const RPC_URL='data:application/json,'+encodeURIComponent(JSON.stringify({result:{value:[]}}));
  const run=spawnSync(process.execPath,['scripts/probe.ts','--public-diagnostic','--source',USDC,'--rpc-history-limit','64',
    '--out',dir,wallet],{env:{RPC_URL},encoding:'utf8'});
  assert.equal(run.status,4,run.stderr);
  assert.equal(run.stdout.includes(wallet),false);
  assert.equal(run.stdout.includes(USDC),false);
  const report=JSON.parse(readFileSync(paths[1],'utf8'));
  assert.equal(report.schema,'last-bid-source-diagnostic/1');
  assert.equal(report.summary.scope,'token-account');
  assert.equal(report.summary.diagnosticOnly,true);
  assert.deepEqual(report.selection,{source:USDC,rpcHistoryLimit:64});
  assert.equal(report.summary.wallets[0].wallet,wallet);
  assert.equal(report.report[0].complete,false);
  assert.throws(()=>gateReceiptFromProbe(report,wallet),/complete, current five-wallet/);
});

test('CLI rejects a broad, conflicting or uncredentialed source history request before probing',()=>{
  const RPC_URL='data:application/json,'+encodeURIComponent('{}');
  for(const flags of [
    ['--rpc-history-limit','64',wallet],
    ['--source',USDC,'--rpc-history-limit','65',wallet],
    ['--source',USDC,'--rpc-history-limit','1e1',wallet],
    ['--source',USDC,'--source',SOL,wallet],
    ['--source',USDC,wallet,SOL],
    ['--source',USDC,'--owner',wallet,wallet],
    ['--source',USDC,wallet],
  ]){
    const run=spawnSync(process.execPath,['scripts/probe.ts',...flags],{env:{RPC_URL},encoding:'utf8'});
    assert.equal(run.status,2,run.stderr);
    assert.equal(run.stdout,'');
  }
});
