import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtemp,unlink,rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {PublicKey} from '../web/node_modules/@solana/web3.js/lib/index.cjs.js';
import {SOL, TOKEN, USDC, hash} from '../src/core.ts';
import {archiveEvidence} from '../web/lib/server/evidence-store.ts';

const fixtureKey = n => new PublicKey(new Uint8Array(32).fill(n)).toBase58();
const owner = fixtureKey(40);
const accounts = Array.from({length: 12}, (_, i) => fixtureKey(i+2)).sort();
const target = accounts.at(-1);
const rpc = createServer(async (req, res) => {
  const {id, method, params} = JSON.parse(await Array.fromAsync(req).then(s => Buffer.concat(s)));
  res.setHeader('content-type','application/json');
  if(method === 'getSignaturesForAddress')return res.end(JSON.stringify({jsonrpc:'2.0',id,result:[]}));
  assert.equal(method, 'getTokenAccountsByOwner');
  const value = params[0] === owner && params[1].programId === TOKEN ? accounts.map(pubkey => ({
    pubkey,
    account:{owner:TOKEN,lamports:1500000,data:{parsed:{info:{
      owner,mint:USDC,state:'frozen',tokenAmount:{amount:'42',decimals:6}
    }}}}
  })) : [];
  res.end(JSON.stringify({jsonrpc:'2.0',id,result:{context:{slot:1},value}}));
});
await new Promise(resolve => rpc.listen(0,'127.0.0.1',resolve));
const reserve = createServer();
await new Promise(resolve => reserve.listen(0,'127.0.0.1',resolve));
const port = reserve.address().port;
await new Promise(resolve => reserve.close(resolve));
const directory=await mkdtemp(join(tmpdir(),'last-bid-http-evidence-'));
const fixture={schema:'last-bid-evidence/1',mode:'devnet-fixture',wallet:owner,source:target,amount:'42'};
const storage={LAST_BID_EVIDENCE_DIRECTORY:directory};
const fixtureHash=await archiveEvidence(fixture,'devnet',storage);
const env = {...process.env,...storage,LAST_BID_KV_REST_URL:'',LAST_BID_KV_REST_TOKEN:'',LAST_BID_MAINNET_RPC_URL:'http://127.0.0.1:'+rpc.address().port,COINGECKO_API_KEY:''};
const cwd = fileURLToPath(new URL('../web/',import.meta.url));
const dev = spawn(process.execPath,['node_modules/next/dist/bin/next','dev','--webpack','--hostname','127.0.0.1','--port',String(port)],{cwd,env,stdio:['ignore','pipe','pipe']});
let log='';
for(const stream of [dev.stdout,dev.stderr])stream.on('data',d=>{log=(log+d).slice(-6000)});
const origin='http://127.0.0.1:'+port;
try {
  let page;
  for(let i=0;i<30;i++){
    page=await fetch(origin+'/api/scan?wallet='+owner,{signal:AbortSignal.timeout(10_000)}).catch(()=>null);
    if(page)break;
    await delay(350);
  }
  assert.equal(page?.status,200);
  assert.equal((await page.json()).rows.some(x=>x.address===target),false,'target deliberately beyond first page');
  const lookup = (wallet,source) => fetch(origin+'/api/evidence',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({wallet,source})});
  const found=await lookup(owner,target);
  assert.equal(found.status,200);
  assert.match(found.headers.get('cache-control'), /no-store/);
  const proof=await found.json();
  assert.equal(proof.evidence.source,target);
  assert.equal(proof.hash,hash(proof.evidence));
  assert.equal(proof.attested,false);
  assert.equal(proof.eligibility.accepted,false);
  const feed=await fetch(origin+'/api/feed/mint/'+USDC);
  assert.equal(feed.status,200,'A wallet scan must populate the public mint feed');
  assert.match(feed.headers.get('cache-control'), /no-store/);
  const {observationHash,...observation}=await feed.json();
  assert.equal(observationHash,hash(observation));
  assert.deepEqual(observation.balance,{amountRaw:'42',decimals:6,tokenProgram:TOKEN});
  assert.equal(observation.route.verdict,'unknown');
  assert.equal(observation.pools.verdict,'unknown');
  assert.equal(observation.activity.verdict,'unknown');
  assert(!JSON.stringify(observation).includes(owner));
  assert.equal((await fetch(origin+'/api/feed/mint/'+SOL)).status,404);
  const archived=await fetch(origin+'/api/evidence/'+fixtureHash);
  assert.equal(archived.status,200);
  assert.match(archived.headers.get('cache-control'), /private, no-store/);
  assert.deepEqual(await archived.json(),fixture);
  // An unsigned preview is returned inline, not archived as a sale receipt.
  // Finalized receipt evidence has a separate durable-store proof suite.
  assert.equal((await lookup(fixtureKey(41),target)).status,404);
  assert.equal((await lookup(owner,SOL)).status,404);
  assert.equal((await lookup(owner,'not-a-key')).status,400);
  console.log('PASS: HTTP evidence resolves a page-two source, verifies its hash and publishes a scoped read-only mint observation. Local fixture only.');
} catch(e){console.error(log);throw e;}
finally {dev.kill();rpc.close();await unlink(join(directory,fixtureHash+'.json'));await rmdir(directory);}
