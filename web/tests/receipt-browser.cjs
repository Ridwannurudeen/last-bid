// Browser regression for "Sign the receipt". A saved sale sits in localStorage, a mock wallet-standard
// Phantom is connected on /check, and the receipt step is mocked. Nothing real is signed or sent: the
// key is generated here, and every RPC and API call is answered by this script.
// Run against a local server: LAST_BID_TEST_URL=http://127.0.0.1:3100 node web/tests/receipt-browser.cjs
const {createRequire}=require('node:module');
const {join}=require('node:path');
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {ComputeBudgetProgram,Keypair,PublicKey,TransactionInstruction,TransactionMessage,VersionedTransaction}=createRequire(join(__dirname,'..','package.json'))('@solana/web3.js');

const base=process.env.LAST_BID_TEST_URL||'http://127.0.0.1:3000';
const MEMO=new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const b58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const fakeSignature=seed=>{let n=0n;for(const c of seed)n=n*257n+BigInt(c.charCodeAt(0));let s='';while(s.length<88){s+=b58[Number(n%58n)];n=n/58n+BigInt(s.length)*977n;}return s;};
const swapSignature=fakeSignature('swap'),evidenceHash='ab'.repeat(32);
const blockhash=new Keypair().publicKey.toBase58();

const owner=Keypair.generate(),source=Keypair.generate().publicKey,mint=Keypair.generate().publicKey;
const evidence={wallet:owner.publicKey.toBase58(),source:source.toBase58(),mint:mint.toBase58(),amount:'1000',
  quote:{at:new Date().toISOString(),outLamports:'40000',minOutLamports:'30000',networkFeeLamports:'6000',feesComplete:true,charges:[]},
  accountDepositLamports:'2039280',closeFeeLamports:'5000',burnAlternative:{feeLamports:'5000'}};
const row={address:source.toBase58(),mint:mint.toBase58(),amount:'1000',decimals:6};
const order={evidence,evidenceHash,market:null,archived:false,transaction:'AA==',outLamports:'40000',networkFeeLamports:'6000',accountDepositLamports:'2039280',
  simulation:{status:'passed',solChangeLamports:'34000',at:evidence.quote.at}};
const saved={row,order,swapSignature,wallet:owner.publicKey.toBase58()};

function receiptBase64(){
  const memo=new TransactionInstruction({programId:MEMO,keys:[{pubkey:owner.publicKey,isSigner:true,isWritable:false}],
    data:Buffer.from('last-bid:exit:v2:'+evidenceHash+':'+swapSignature+':'+source.toBase58())});
  return Buffer.from(new VersionedTransaction(new TransactionMessage({payerKey:owner.publicKey,recentBlockhash:blockhash,instructions:[memo]}).compileToV0Message()).serialize()).toString('base64');
}
function encode58(bytes){let n=0n;for(const b of bytes)n=n*256n+BigInt(b);let s='';while(n>0n){s=b58[Number(n%58n)]+s;n/=58n;}return s;}
const rpcResult=(id,result)=>({jsonrpc:'2.0',id,result});

// The mock wallet registers through the wallet-standard events, as Phantom does.
function walletScript(address,publicKey){
  return `(()=>{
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

async function scenario(browser,name,{history,devnet=false}){
  const context=await browser.newContext({viewport:{width:1280,height:900}});
  const page=await context.newPage();
  const signRequests=[],calls={receipt:0,rpc:[]},pageErrors=[];let lastSignature='';
  page.on('pageerror',e=>pageErrors.push(String(e)));
  await page.exposeFunction('__walletSign',b64=>{
    // Like Phantom, add priority-fee instructions before signing; the page must accept only that.
    const asked=TransactionMessage.decompile(VersionedTransaction.deserialize(Buffer.from(b64,'base64')).message);
    signRequests.push(asked.instructions.length);
    const tx=new VersionedTransaction(new TransactionMessage({payerKey:asked.payerKey,recentBlockhash:asked.recentBlockhash,
      instructions:[ComputeBudgetProgram.setComputeUnitLimit({units:30000}),ComputeBudgetProgram.setComputeUnitPrice({microLamports:1000}),...asked.instructions]}).compileToV0Message());
    tx.sign([owner]);
    lastSignature=encode58(tx.signatures[0]);
    return Buffer.from(tx.serialize()).toString('base64');
  });
  await page.addInitScript(walletScript(owner.publicKey.toBase58(),[...owner.publicKey.toBytes()]));
  await page.addInitScript(([key,value])=>{if(!localStorage.getItem(key))localStorage.setItem(key,value);},['last-bid:unfinished-exit',JSON.stringify(saved)]);
  await page.route('**/api/sell-tx',r=>r.fulfill({json:{clusters:{devnet:{enabled:devnet},'mainnet-beta':{enabled:false}},maxAssets:4}}));
  await page.route('**/api/exit',async r=>{calls.receipt++;await r.fulfill({json:{base64:receiptBase64(),evidenceHash}});});
  await page.route('**/api/rpc',async r=>{
    const body=r.request().postDataJSON(),one=Array.isArray(body)?body:[body];
    const answer=one.map(({id,method,params})=>{
      calls.rpc.push(method);
      if(method==='getSignatureStatuses'){
        const wanted=params[1]?.searchTransactionHistory===true;
        const known=params[0].map(s=>s===swapSignature&&(history===false||wanted)?{slot:1,confirmations:null,err:null,confirmationStatus:'finalized'}:null);
        return rpcResult(id,{context:{slot:1},value:known});
      }
      if(method==='isBlockhashValid')return rpcResult(id,{context:{slot:1},value:true});
      if(method==='getLatestBlockhash')return rpcResult(id,{context:{slot:1},value:{blockhash,lastValidBlockHeight:100}});
      if(method==='sendTransaction')return rpcResult(id,lastSignature);
      return rpcResult(id,null);
    });
    await r.fulfill({json:Array.isArray(body)?answer:answer[0]});
  });
  const connectPhantom=async()=>{
    await page.locator('.wallet-panel').getByRole('button',{name:'Phantom'}).click();
    await page.locator('.wallet-label').waitFor();
  };
  const finish=page.locator('#finish-sale').getByRole('button',{name:'Sign the receipt'});
  if(devnet){
    // Connected in the developer (devnet) panel, never switched to mainnet.
    await page.goto(base+'/check?view=vault',{waitUntil:'networkidle'});
    await page.getByRole('heading',{name:'Finish your sale: sign the receipt'}).waitFor();
    await connectPhantom();
  }else{
    await page.goto(base+'/check',{waitUntil:'networkidle'});
    await page.getByRole('heading',{name:'Finish your sale: sign the receipt'}).waitFor();
    // Connect the way the owner did: the landing button opens the mainnet wallet panel, then Phantom.
    await page.getByRole('button',{name:'Connect a wallet to sell'}).first().click();
    await connectPhantom();
  }
  await finish.waitFor();
  await page.waitForTimeout(1500);
  await finish.click({force:true,timeout:3000}).catch(()=>{});
  // The wallet must be asked, or a visible message must say why not, within 15 seconds.
  const deadline=Date.now()+15000;
  let message='';
  while(Date.now()<deadline&&!signRequests.length){
    message=(await page.locator('#finish-sale [role="alert"]').allTextContents()).join(' ').trim();
    if(message)break;
    await page.waitForTimeout(250);
  }
  const elsewhere=(await page.locator('[role="alert"]').allTextContents()).join(' ').trim();
  if(devnet&&!signRequests.length&&message){
    // The page switched to mainnet and said so. Connecting there must now reach the wallet.
    await connectPhantom();
    await finish.click({timeout:5000});
    for(let i=0;i<60&&!signRequests.length;i++)await page.waitForTimeout(250);
  }
  const result={name,signed:signRequests.length>0,message,elsewhere,receiptCalls:calls.receipt,pageErrors};
  await context.close();
  return result;
}

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true,
    args:process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox','--disable-dev-shm-usage']:[]});
  let failed=false;
  try{
    for(const [name,options] of [['recent sale, status cache has it',{history:false}],['older sale, only full history has it',{history:true}],['wallet connected in devnet mode',{history:false,devnet:true}]]){
      const r=await scenario(browser,name,options);
      console.log(JSON.stringify(r));
      try{
        assert.equal(r.signed,true,name+': the wallet was never asked to sign. Visible message: '+(r.message||'(none)'));
        assert.equal(r.pageErrors.length,0);
      }catch(e){failed=true;console.error('FAIL',e.message);}
    }
  }finally{await browser.close();}
  if(failed)process.exit(1);
  console.log('PASS receipt browser checks.');
})();
