import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {hash, SOL, TOKEN, USDC} from '../src/core.ts';
import {walletTradeWindows} from '../src/history.ts';
import {censusGate, collectCensus, projectCensusWallet, readCensusCohort} from '../scripts/census.ts';

const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const address=(n:number)=>'1'.repeat(31)+alphabet[n];
const owner=address(55);
const publicWallets=Array.from({length:50},(_,i)=>({wallet:address(i+1),evidence:{signature:'1'.repeat(64)},
  ...(i===0?{marker:{mint:USDC},stratum:'observed-decline'}:{})}));
const formalWalletHashes=[hash(owner),...publicWallets.slice(0,4).map(({wallet})=>hash(wallet))];
const manifest={schema:'last-bid-census-cohort/1',selectionRule:'A recorded public, fixed selection rule.',publicWallets,ownerWalletHash:hash(owner),formalWalletHashes};
const pinned=(value:unknown)=>{
  const bytes=Buffer.from(JSON.stringify(value)+'\n');
  return {bytes,pin:createHash('sha256').update(bytes).digest('hex')};
};

test('cohort pin, wallet uniqueness, owner binding and formal gate membership precede collection',async()=>{
  const {bytes,pin}=pinned(manifest);
  assert.equal(readCensusCohort(bytes,pin,owner).publicWallets.length,50);
  assert.throws(()=>readCensusCohort(bytes,'0'.repeat(64),owner),/SHA-256/);
  assert.throws(()=>readCensusCohort(bytes,pin,address(56)),/owner/);
  assert.throws(()=>readCensusCohort(bytes,pin),/owner/);
  for(const value of [
    {...manifest,publicWallets:publicWallets.slice(1)},
    {...manifest,publicWallets:[...publicWallets,publicWallets[0]]},
    {...manifest,publicWallets:[...publicWallets,{wallet:owner}]},
    {...manifest,formalWalletHashes:formalWalletHashes.slice(1)},
    {...manifest,formalWalletHashes:[...formalWalletHashes.slice(0,4),hash(address(56))]},
    {...manifest,formalWalletHashes:[...formalWalletHashes.slice(0,4),formalWalletHashes[0]]},
  ]){
    const frozen=pinned(value);
    assert.throws(()=>readCensusCohort(frozen.bytes,frozen.pin,owner),/cohort|formal|wallet/i);
  }
  const short={...manifest,publicWallets:publicWallets.slice(0,34)};
  const undisclosed=pinned(short);
  assert.throws(()=>readCensusCohort(undisclosed.bytes,undisclosed.pin,owner),/disclos/);
  const disclosed=pinned({...short,shortfallDisclosure:'Selection stopped at 30 of 50 screen-selected wallets.'});
  assert.equal(readCensusCohort(disclosed.bytes,disclosed.pin,owner).shortfallDisclosure,'Selection stopped at 30 of 50 screen-selected wallets.');
  const tooSmall=pinned({...short,publicWallets:publicWallets.slice(0,29),shortfallDisclosure:'Too small.'});
  assert.throws(()=>readCensusCohort(tooSmall.bytes,tooSmall.pin,owner),/30/);
  let requests=0;
  const transport:typeof fetch=async()=>{requests++;throw Error('unexpected network request');};
  await assert.rejects(collectCensus(bytes,pin,owner,{},transport),/Analyst/);
  await assert.rejects(collectCensus(bytes,'0'.repeat(64),owner,{COINGECKO_API_KEY:'synthetic'},transport),/SHA-256/);
  assert.equal(requests,0);
  const wrongGenesis:typeof fetch=async (_url,init)=>{
    requests++;
    assert.equal(JSON.parse(String(init?.body)).method,'getGenesisHash');
    return Response.json({result:'different-genesis'});
  };
  await assert.rejects(collectCensus(bytes,pin,owner,{COINGECKO_API_KEY:'synthetic'},wrongGenesis),/genesis/i);
  assert.equal(requests,1);
});

test('complete collection uses only checked reads and separates unscanned inventory from a verified empty wallet',async t=>{
  const {bytes,pin}=pinned(manifest);
  let time=Date.now();
  t.mock.method(Date,'now',()=>time+=5000);
  const requested=new Set<string>();
  const transport:typeof fetch=async (_url,init)=>{
    const request=JSON.parse(String(init?.body));
    if(request.method==='getGenesisHash')return Response.json({result:'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'});
    assert.equal(request.method,'getTokenAccountsByOwner');
    assert.equal(request.params[2].commitment,'finalized');
    requested.add(request.params[0]);
    return Response.json({result:{value:request.params[0]===publicWallets[1].wallet?undefined:[]}});
  };
  const {results}=await collectCensus(bytes,pin,owner,{COINGECKO_API_KEY:'synthetic'},transport);
  assert.equal(requested.size,51);
  assert.equal(results.formalGate.status,'INCONCLUSIVE');
  const verifiedEmpty=results.wallets.find(result=>result.wallet===publicWallets[0].wallet);
  const unscanned=results.wallets.find(result=>result.wallet===publicWallets[1].wallet);
  assert.equal(verifiedEmpty?.inventoryStatus,'complete');
  assert.equal(verifiedEmpty?.tokenAccounts,0);
  assert.equal(verifiedEmpty?.selection?.markerRetained,false);
  assert.equal(unscanned?.inventoryStatus,'unavailable');
  assert.equal(unscanned?.tokenAccounts,null);
  assert.equal(unscanned?.unscanned,null);
});

test('census records every positive balance when a wallet has more than 1000 accounts',async t=>{
  const {bytes,pin}=pinned(manifest);
  let time=Date.now();
  t.mock.method(Date,'now',()=>time+=5000);
  const wallet=publicWallets[0].wallet;
  const accounts=Array.from({length:1001},(_,i)=>{
    const n=4096+i;
    const pubkey='1'.repeat(30)+alphabet[Math.floor(n/3364)]+alphabet[Math.floor(n/58)%58]+alphabet[n%58];
    return {pubkey,account:{owner:TOKEN,lamports:2039280,data:{parsed:{info:{owner:wallet,mint:USDC,
      state:'frozen',tokenAmount:{amount:'1',decimals:6}}}}}};
  });
  const requests:string[]=[];
  const transport:typeof fetch=async (input,init)=>{
    const url=new URL(String(input));
    if(url.hostname==='pro-api.coingecko.com')return Response.json({data:[],meta:{next_cursor:null}});
    const request=JSON.parse(String(init?.body));
    if(request.method==='getGenesisHash')return Response.json({result:'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'});
    if(request.method==='getSignaturesForAddress'){
      requests.push(request.params[0]);
      return Response.json({result:[]});
    }
    assert.equal(request.method,'getTokenAccountsByOwner');
    return Response.json({result:{value:request.params[0]===wallet&&request.params[1].programId===TOKEN?accounts:[]}});
  };
  const {results}=await collectCensus(bytes,pin,owner,{COINGECKO_API_KEY:'synthetic'},transport);
  const result=results.wallets.find(item=>item.wallet===wallet);
  assert.equal(result?.tokenAccounts,1001);
  assert.equal(result?.scanned,1001);
  assert.equal(result?.inventoryStatus,'complete');
  assert.equal(result?.unscanned,0);
  assert.equal(result?.counts.blocked,1001);
  assert.deepEqual(result?.rows.map(row=>row.address),accounts.map(row=>row.pubkey).sort());
  assert.equal(new Set(requests).size,1001);
});

const observedAt='2026-12-10T12:00:00.000Z';
const stale={kind:'stale',latest:null,at:observedAt,sources:[`https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/${USDC}/trades?trading_period=7d&include_anomalous=true`]};
const low={kind:'low',observed:[],at:observedAt,sources:[`https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/${USDC}/pools?page=1`]};
const quoteSource=`https://api.jup.ag/swap/v2/order?inputMint=${USDC}&outputMint=${SOL}&amount=5`;
const price={url:'https://pro-api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd&include_last_updated_at=true',at:observedAt,micros:'100000000'};

function balance(wallet:string,i:number,kind:string,costMicros:string|null,patch:Record<string,unknown>={}){
  const addressOfAccount=address(i+1);
  const quote={kind,url:quoteSource,at:observedAt,status:kind==='no_route'?400:200,
    ...(kind==='sellable'?{outLamports:'100000',outMicros:'10000',price}:kind==='dust'?{outLamports:'1',outMicros:'0',price}:{}),providerPayload:{doNotPublish:true}};
  const evidence={schema:'last-bid-evidence/1',mode:'mainnet-readonly',wallet,mint:USDC,source:addressOfAccount,amount:'5',
    decimals:6,tokenProgram:TOKEN,transfer:{kind:'ok'},quote,pools:low,trades:stale,cost:{costMicros,costSource:costMicros===null?null:'rpc_derived'},checkedAt:observedAt,...patch};
  return {address:addressOfAccount,mint:USDC,amount:'5',evidence,evidenceHash:hash(evidence)};
}

function report(wallet:string,rows:ReturnType<typeof balance>[], completeHistory=true){
  return {wallet,mode:'mainnet-readonly',tokenAccounts:rows.length,scanned:rows.length,complete:true,rows,
    history:{complete:completeHistory,coverage:walletTradeWindows(Date.parse(observedAt),6).map(window=>({...window,complete:completeHistory,rows:1,pages:1}))}};
}

test('row commitments distinguish market states with exact micros and exclude payloads',()=>{
  const wallet=publicWallets[0].wallet;
  const malformed=balance(wallet,7,'dust','100000');
  const rows=[balance(wallet,0,'sellable','35000',{checkedAt:'2026-12-10T12:15:00.000Z'}),balance(wallet,1,'dust','50000'),balance(wallet,2,'no_route','75000'),
    balance(wallet,3,'no_route','110000',{pools:{kind:'unknown'}}),
    balance(wallet,4,'no_route','90000',{trades:{kind:'recent'}}),
    balance(wallet,5,'sellable','125000',{transfer:{kind:'blocked'}}),balance(wallet,6,'unknown',null),
    {...malformed,evidence:{...malformed.evidence,amount:'6'}}];
  const result=projectCensusWallet(report(wallet,rows),false);
  assert.deepEqual(result.rows.map(row=>row.classification),['sellable','sub_cent_route','true_no_route','unknown','unknown','blocked','unknown','unknown']);
  assert.deepEqual(result.rows.map(row=>row.costMicros),['35000','50000','75000','110000','90000','125000',null,null]);
  assert.equal(result.rows[2].poolCoverage,'all_below_100_usd');
  assert.ok(result.rows.every(row=>['all_below_100_usd','live','unknown'].includes(row.poolCoverage)));
  assert.deepEqual(result.counts,{sellable:1,sub_cent_route:1,true_no_route:1,blocked:1,unknown:4});
  assert.equal(result.knownCostDownsideProxyMicros,'475000');
  assert.deepEqual(result.downsideProxyMicros,{sellable:'25000',sub_cent_route:'50000',true_no_route:'75000',blocked:'125000',unknown:'200000'});
  assert.equal(result.rows[2].sourceUrls.includes(stale.sources[0]),true);
  assert.equal(JSON.stringify(result).includes('providerPayload'),false);
  for(const {rowHash,...row} of result.rows)assert.equal(rowHash,hash(row));
  assert.equal(result.formalCoverageComplete,false);
});

test('zero-output dust, stale prices without amounts, foreign and secret-bearing URLs remain unknown or unpublished',()=>{
  const wallet=publicWallets[0].wallet;
  const source=balance(wallet,0,'dust','1000').evidence.quote;
  const {outMicros: _proceeds, ...unpriced} = source;
  const rows=[balance(wallet,0,'dust','1000',{quote:{...source,outLamports:'0'}}),
    balance(wallet,1,'dust','1000',{quote:{...unpriced,url:'https://not-jupiter.example/'}}),
    balance(wallet,2,'no_route','1000',{quote:{kind:'no_route',url:quoteSource+'&secret=private-marker',at:observedAt,status:400}}),
    balance(wallet,3,'no_route','1000',{trades:{...stale,latest:observedAt}}),
    balance(wallet,4,'no_route','1000',{pools:{...low,observed:[{address:SOL,reserveMicros:'99000000'}]}})];
  const result=projectCensusWallet(report(wallet,rows),false);
  assert.deepEqual(result.rows.map(row=>row.classification),['unknown','unknown','unknown','unknown','unknown']);
  assert.equal(JSON.stringify(result).includes('private-marker'),false);
  assert.equal(JSON.stringify(result).includes('not-jupiter.example'),false);
});

test('private wallet data stays withheld while complete formal wallets get the original 20 percent result',()=>{
  const wallets=[owner,...publicWallets.slice(0,4).map(({wallet})=>wallet)];
  const reports=wallets.map((wallet,i)=>projectCensusWallet(report(wallet,[
    balance(wallet,6,'no_route',i<3?'20000':'19999'),balance(wallet,7,'sellable',i<3?'90000':'90001'),
  ]),wallet===owner));
  assert.equal(JSON.stringify(reports[0]).includes(owner),false);
  assert.equal(JSON.stringify(reports[0]).includes(address(7)),false);
  assert.equal(reports[0].walletHash,hash(owner));
  assert.equal(reports[0].rows.length,0);
  assert.equal(reports[0].rowHashes.length,2);
  assert.equal(censusGate(reports,formalWalletHashes).status,'PASS');
  const insufficient=projectCensusWallet(report(owner,[balance(owner,6,'no_route','19999'),balance(owner,7,'sellable','90001')]),true);
  assert.equal(censusGate([insufficient,...reports.slice(1)],formalWalletHashes).status,'FAIL');
  const incomplete=projectCensusWallet(report(owner,[balance(owner,6,'no_route','20000'),balance(owner,7,'sellable','90000')],false),true);
  assert.equal(censusGate([incomplete,...reports.slice(1)],formalWalletHashes).status,'INCONCLUSIVE');
  assert.equal(censusGate(reports.slice(1),formalWalletHashes).status,'INCONCLUSIVE');
});

test('observed marker retention stays distinct from a missing marker in a partial inventory',()=>{
  const wallet=publicWallets[0].wallet;
  const occupied=report(wallet,[balance(wallet,2,'no_route','75000')]);
  const marker={markerMint:USDC,stratum:'observed-decline'};
  assert.deepEqual(projectCensusWallet(occupied,false,marker).selection,{...marker,markerRetained:true});
  const partial={...occupied,complete:false,tokenAccounts:5};
  const absent=projectCensusWallet(partial,false,{...marker,markerMint:SOL});
  assert.equal(absent.selection?.markerRetained,null);
  assert.equal(absent.inventoryStatus,'partial');
  assert.equal(absent.unscanned,4);
  assert.equal(absent.formalCoverageComplete,false);
  assert.equal(projectCensusWallet(occupied,true,marker).selection,null);
});

test('the original formal threshold counts quote-only no-route without upgrading the buyer metric',()=>{
  const wallets=[owner,...publicWallets.slice(0,4).map(({wallet})=>wallet)];
  const reports=wallets.map(wallet=>projectCensusWallet(report(wallet,[
    balance(wallet,6,'no_route','20000',{pools:{kind:'unknown'}}),balance(wallet,7,'sellable','90000'),
  ]),wallet===owner));
  assert.equal(reports[0].counts.unknown,1);
  assert.equal(reports[0].counts.true_no_route,0);
  assert.equal(censusGate(reports,formalWalletHashes).status,'PASS');
  assert.equal(censusGate(reports,formalWalletHashes,'true_no_route').status,'INCONCLUSIVE');
  const priced=wallets.map(wallet=>projectCensusWallet(report(wallet,[
    balance(wallet,6,'dust','20000'),balance(wallet,7,'sellable','90000'),
  ]),wallet===owner));
  assert.equal(censusGate(priced,formalWalletHashes).status,'PASS');
  assert.equal(censusGate(priced,formalWalletHashes,'true_no_route').status,'FAIL');
});

test('checkpoint resumes completed wallets, checks its pin and preserves the original start time',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'lastbid-census-test-'));
  t.after(()=>rm(directory,{recursive:true}));
  const {bytes,pin}=pinned(manifest);
  let time=Date.now();
  t.mock.method(Date,'now',()=>time+=5000);
  const calls=new Set<string>();
  const transport:typeof fetch=async (_url,init)=>{
    const request=JSON.parse(String(init?.body));
    if(request.method==='getGenesisHash')return Response.json({result:'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'});
    assert.equal(request.method,'getTokenAccountsByOwner');
    calls.add(request.params[0]);
    return Response.json({result:{value:[]}});
  };
  const env={COINGECKO_API_KEY:'synthetic'};
  await assert.rejects(collectCensus(bytes,pin,owner,env,transport,finished=>{
    if(finished===4)throw Error('interrupted');
  },directory),/interrupted/);
  assert.equal(calls.has(owner),true);
  assert.equal(calls.size,4);
  const changed=pinned({...manifest,selectionRule:'A different rule.'});
  calls.clear();
  await assert.rejects(collectCensus(changed.bytes,changed.pin,owner,env,transport,undefined,directory),/checkpoint.*pin/i);
  assert.equal(calls.size,0);
  const saved=JSON.parse(await readFile(join(directory,'manifest.json'),'utf8'));
  const {results}=await collectCensus(bytes,pin,owner,env,transport,undefined,directory);
  assert.equal(calls.has(owner),false);
  assert.equal(calls.size,47);
  assert.equal(results.startedAt,saved.startedAt);
  assert.equal(results.wallets.length,51);
  assert.equal(JSON.stringify(results).includes(owner),false);
});

test('an existing census output is refused before reading inputs or touching providers',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'lastbid-census-test-'));
  t.after(()=>rm(directory,{recursive:true}));
  const out=join(directory,'results.json');
  await writeFile(out,'existing');
  const run=spawnSync(process.execPath,['scripts/census.ts','--cohort',join(directory,'absent.json'),'--sha256','0'.repeat(64),
    '--out',out],{env:{},encoding:'utf8'});
  assert.equal(run.status,1);
  assert.match(run.stderr,/output already exists/i);
  assert.equal(await readFile(out,'utf8'),'existing');
});
