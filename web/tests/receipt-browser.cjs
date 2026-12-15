// Browser regression for "Sign the receipt". A saved sale sits in localStorage, a mock wallet-standard
// Phantom is connected on /check, and the receipt step is mocked. The wallet returns sentinel bytes
// and every RPC and API call is answered by this script.
// Run against a local server: LAST_BID_TEST_URL=http://127.0.0.1:3100 node web/tests/receipt-browser.cjs
const {createRequire}=require('node:module');
const {join}=require('node:path');
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {ComputeBudgetProgram,PublicKey,TransactionInstruction,TransactionMessage,VersionedTransaction}=createRequire(join(__dirname,'..','package.json'))('@solana/web3.js');
const {signatureId}=require('../ui/wallet.ts');

const base=process.env.LAST_BID_TEST_URL||'http://127.0.0.1:3000';
const MEMO=new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const swapSignature=signatureId(new Uint8Array(64).fill(7)),evidenceHash='ab'.repeat(32);
const blockhash=new PublicKey(new Uint8Array(32).fill(42)).toBase58();

const owner=new PublicKey(new Uint8Array(32).fill(41)),source=new PublicKey(new Uint8Array(32).fill(43)),mint=new PublicKey(new Uint8Array(32).fill(44));
const evidence={wallet:owner.toBase58(),source:source.toBase58(),mint:mint.toBase58(),amount:'1000',
  quote:{at:new Date().toISOString(),outLamports:'40000',minOutLamports:'30000',networkFeeLamports:'6000',feesComplete:true,charges:[]},
  accountDepositLamports:'2039280',closeFeeLamports:'5000',burnAlternative:{feeLamports:'5000'}};
const row={address:source.toBase58(),mint:mint.toBase58(),amount:'1000',decimals:6};
const order={evidence,evidenceHash,market:null,archived:false,transaction:'AA==',outLamports:'40000',networkFeeLamports:'6000',accountDepositLamports:'2039280',
  simulation:{status:'passed',solChangeLamports:'34000',at:evidence.quote.at}};
const saved={row,order,swapSignature,wallet:owner.toBase58()};

function receiptBase64(){
  const memo=new TransactionInstruction({programId:MEMO,keys:[{pubkey:owner,isSigner:true,isWritable:false}],
    data:Buffer.from('last-bid:exit:v2:'+evidenceHash+':'+swapSignature+':'+source.toBase58())});
  return Buffer.from(new VersionedTransaction(new TransactionMessage({payerKey:owner,recentBlockhash:blockhash,instructions:[memo]}).compileToV0Message()).serialize()).toString('base64');
}
const rpcResult=(id,result)=>({jsonrpc:'2.0',id,result});

// The mock wallet registers through the wallet-standard events, as Phantom does.
function walletScript(address,publicKey){
  return `(()=>{
    Object.defineProperty(SubtleCrypto.prototype,'verify',{value:async(_algorithm,_key,signature)=>new Uint8Array(signature).every(byte=>byte===8)});
    const account={address:${JSON.stringify(address)},publicKey:new Uint8Array(${JSON.stringify(publicKey)}),chains:['solana:mainnet','solana:devnet'],features:['solana:signTransaction']};
    const features={
      'standard:connect':{version:'1.0.0',connect:async()=>({accounts:[account]})},
      'standard:disconnect':{version:'1.0.0',disconnect:async()=>{}},
      'standard:events':{version:'1.0.0',on:()=>()=>{}},
      'solana:signTransaction':{version:'1.0.0',supportedTransactionVersions:['legacy',0],signTransaction:async(...inputs)=>{
        const out=[];
        for(const input of inputs){
          const b64=await window.__walletSign(btoa(String.fromCharCode(...input.transaction)));
          out.push({signedTransaction:Uint8Array.from(atob(b64),c=>c.charCodeAt(0))});
        }
        return out;}},
    };
    const wallet={version:'1.0.0',name:'Phantom',icon:'data:image/svg+xml;base64,PHN2Zy8+',chains:['solana:mainnet','solana:devnet'],features,accounts:[account]};
    const register=api=>api.register(wallet);
    window.addEventListener('wallet-standard:app-ready',e=>register(e.detail));
    window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet',{detail:register}));
  })();`;
}

async function scenario(browser,width,name,{history,devnet=false}){
  const context=await browser.newContext({viewport:{width,height:width===375?812:1000},isMobile:width===375,hasTouch:width===375,serviceWorkers:'block'});
  const page=await context.newPage();
  page.setDefaultTimeout(5000);
  const signRequests=[],calls={receipt:0,send:0,history:[]},pageErrors=[],unexpected=[];
  let lastSignature='',walletResponse='';
  page.on('pageerror',e=>pageErrors.push(String(e)));
  await context.route('**/*',r=>{
    const url=new URL(r.request().url());
    if(url.origin===new URL(base).origin&&!url.pathname.startsWith('/api/'))return r.continue();
    unexpected.push(url.origin+url.pathname);return r.abort();
  });
  await page.exposeFunction('__walletSign',b64=>{
    // Like Phantom, add priority-fee instructions. The sent wire must retain the reviewed memo.
    const asked=TransactionMessage.decompile(VersionedTransaction.deserialize(Buffer.from(b64,'base64')).message);
    signRequests.push(asked.instructions.length);
    const tx=new VersionedTransaction(new TransactionMessage({payerKey:asked.payerKey,recentBlockhash:asked.recentBlockhash,
      instructions:[ComputeBudgetProgram.setComputeUnitLimit({units:30000}),ComputeBudgetProgram.setComputeUnitPrice({microLamports:1000}),...asked.instructions]}).compileToV0Message());
    tx.signatures[0].fill(8);
    lastSignature=signatureId(tx.signatures[0]);
    walletResponse=Buffer.from(tx.serialize()).toString('base64');
    return walletResponse;
  });
  await page.addInitScript(walletScript(owner.toBase58(),[...owner.toBytes()]));
  await page.addInitScript(([key,value])=>{if(!localStorage.getItem(key))localStorage.setItem(key,value);},['last-bid:unfinished-exit',JSON.stringify(saved)]);
  await page.route('**/api/sell-tx',r=>r.fulfill({json:{clusters:{devnet:{enabled:devnet},'mainnet-beta':{enabled:false}},maxAssets:4}}));
  await page.route('**/api/exit',r=>{
    calls.receipt++;
    assert.deepEqual(r.request().postDataJSON(),{step:'receipt',wallet:saved.wallet,source:row.address,evidence,swapSignature});
    return r.fulfill({json:{base64:receiptBase64(),evidenceHash}});
  });
  await page.route('**/api/receipt?*',r=>{
    const url=new URL(r.request().url());
    assert.equal(url.searchParams.get('signature'),lastSignature);
    const at='2026-12-15T08:00:00.000Z';
    return r.fulfill({json:{kind:'jupiter-exit',cluster:'mainnet-beta',signature:lastSignature,swapSignature,wallet:saved.wallet,source:row.address,mint:row.mint,amount:row.amount,
      evidenceHash,closeStatus:'closed-by-swap',closeDestination:saved.wallet,netSolChangeLamports:'2068280',
      swap:{at,feeLamports:'6000',solChangeLamports:'2073280',proceedsLamports:'40000',sourceDepositLamports:'2039280',otherRefundLamports:'0',otherRefundPump:false,otherDepositLamports:'0'},
      close:{at,feeLamports:'5000',solChangeLamports:'-5000'}}});
  });
  await page.route('**/api/rpc',async r=>{
    const body=r.request().postDataJSON(),one=Array.isArray(body)?body:[body];
    const answer=one.map(({id,method,params})=>{
      if(method==='getSignatureStatuses'){
        const wanted=params[1]?.searchTransactionHistory===true;
        const known=params[0].map(s=>{
          if(s===swapSignature)calls.history.push(wanted);
          return (s===swapSignature&&(!history||wanted))||(s===lastSignature&&calls.send===1)?{slot:1,confirmations:null,err:null,confirmationStatus:'finalized'}:null;
        });
        return rpcResult(id,{context:{slot:1},value:known});
      }
      if(method==='sendTransaction'){
        assert.ok(walletResponse);
        assert.equal(params[0],walletResponse);
        calls.send++;
        return rpcResult(id,lastSignature);
      }
      assert.fail('Unexpected RPC method '+method);
    });
    await r.fulfill({json:Array.isArray(body)?answer:answer[0]});
  });
  try{
    await page.goto(base+'/check'+(devnet?'?view=vault':''));
    const finish=page.locator('#finish-sale');
    await finish.getByRole('heading',{name:'Sale status pending'}).waitFor();
    assert.equal(await finish.getByRole('button',{name:'Sign the receipt'}).count(),0);
    if(devnet){
      await page.locator('.wallet-panel').getByRole('button',{name:'Phantom',exact:true}).click();
      await page.locator('.wallet-label').waitFor();
    }
    await finish.getByRole('button',{name:'Check sale status'}).click();
    await finish.getByRole('button',{name:'Open Mainnet wallet panel'}).click();
    assert.deepEqual(signRequests,[]);
    await finish.getByRole('button',{name:'Phantom',exact:true}).click();
    await finish.getByRole('button',{name:'Sign the receipt'}).click();
    const receipt=page.getByRole('region',{name:'Sale receipt'});
    await receipt.getByText('Sale confirmed',{exact:true}).waitFor();
    await receipt.getByText('0.00004 SOL',{exact:true}).waitFor();
    assert.deepEqual(signRequests,[1],name+' asks the wallet for only the receipt');
    assert.equal(calls.receipt,1);
    assert.equal(calls.send,1);
    assert.ok(calls.history.length>=2&&calls.history.every(Boolean),'recovery reads full sale history');
    assert.deepEqual(pageErrors,[]);
    assert.deepEqual(unexpected,[]);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    console.log(name+' passed at '+width+'px');
  }finally{
    await context.close();
  }
}

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true,
    args:process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox','--disable-dev-shm-usage']:[]});
  try{
    for(const width of [1440,375]){
      for(const [name,options] of [['recent sale, status cache has it',{history:false}],['older sale, only full history has it',{history:true}],['wallet connected in devnet mode',{history:false,devnet:true}]]){
        await scenario(browser,width,name,options);
      }
    }
  }finally{await browser.close();}
  console.log('PASS receipt browser checks.');
})().catch(error=>{console.error(error);process.exitCode=1;});
