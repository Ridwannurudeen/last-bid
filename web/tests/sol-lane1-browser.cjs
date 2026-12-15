// Run against `npm run build` output. All browser requests are fulfilled locally or blocked.
const assert=require('node:assert/strict');
const {after,before,test}=require('node:test');
const {join,resolve,sep}=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {PublicKey,TransactionInstruction,TransactionMessage,VersionedTransaction}=require('@solana/web3.js');
const {signatureId}=require('../ui/wallet.ts');
const {EXIT_KEY}=require('../ui/journey.ts');
const {hash}=require('../../src/core.ts');
const recording=require('../ui/recorded-check.json');

const origin='http://127.0.0.1';
const build=resolve(__dirname,'../.next');
const old=recording.rows[0];
const owner=new PublicKey(new Uint8Array(32).fill(41));
const wallet=owner.toBase58();
const blockhash=new PublicKey(new Uint8Array(32).fill(42)).toBase58();
const sig=signatureId(new Uint8Array(64).fill(7));
const receiptSig=signatureId(new Uint8Array(64).fill(8));
const token=new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const memo=new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const wire=instructions=>new VersionedTransaction(new TransactionMessage({payerKey:owner,recentBlockhash:blockhash,instructions}).compileToV0Message());
const encode=tx=>Buffer.from(tx.serialize()).toString('base64');
const status=(confirmationStatus='finalized',err=null)=>({slot:1,confirmations:null,confirmationStatus,err});

let browser;
before(async()=>{browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH});});
after(async()=>{await browser?.close();});

async function openPage(t,{width=1440,api,storage,fixtureWallet=false}={}){
  const page=await browser.newPage({viewport:{width,height:1000},reducedMotion:'reduce',serviceWorkers:'block'});
  t.after(()=>page.close());
  const calls=[],errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/check')return route.fulfill({path:join(build,'server/app/check.html'),contentType:'text/html'});
    if(url.pathname.startsWith('/_next/static/')){
      const path=resolve(build,url.pathname.slice('/_next/'.length));
      assert.ok(path.startsWith(join(build,'static')+sep));
      return route.fulfill({path});
    }
    if(url.pathname.startsWith('/api/')){
      calls.push(url.pathname);
      if(api)return api(route,url);
    }
    return route.abort();
  });
  await page.addInitScript(({wallet,exitKey,storage,fixtureWallet})=>{
    if(storage&&!sessionStorage.getItem('sol-lane1-seeded')){
      sessionStorage.setItem('sol-lane1-seeded','yes');localStorage.setItem(exitKey,JSON.stringify(storage));
    }
    window.approvals=0;
    if(fixtureWallet){
      // No signing key is created. Sentinel bytes travel only as far as the intercepted RPC.
      Object.defineProperty(SubtleCrypto.prototype,'verify',{value:async()=>true});
      let currentWallet=wallet;
      const publicKey={toString:()=>currentWallet},listeners=new Set();
      window.changeFixtureWallet=next=>{currentWallet=next;for(const listener of listeners)listener();};
      window.phantom={solana:{publicKey,connect:async()=>({publicKey}),
        on:(event,listener)=>{if(event==='accountChanged')listeners.add(listener);},
        off:(event,listener)=>{if(event==='accountChanged')listeners.delete(listener);},
        signVersionedTransaction:async tx=>{
        window.approvals++;
        if(window.cancelApproval)throw Object.assign(new Error('User rejected the request'),{code:4001});
        tx.signatures[0].fill(7);return tx;
      }}};
    }
  },{wallet,exitKey:EXIT_KEY,storage,fixtureWallet});
  return {page,calls,errors};
}

for(const width of [1440,375])test(`the recorded pair is unsigned, readable and closable at ${width}px`,async t=>{
  const {page,calls,errors}=await openPage(t,{width});
  await page.goto(origin+'/check?example=1&keep=1');
  const example=page.locator('#example');
  await example.getByRole('heading',{name:'Same market signals, different decisions'}).waitFor();
  const rows=example.locator('.result-row');
  assert.equal(await rows.count(),2);
  for(const [name,reserve,advantage] of [['Stockcat','$442.04','+0.000807865 SOL'],['people out of resources','$494.64','−0.000005068 SOL']]){
    const row=rows.filter({hasText:name});
    assert.equal(await row.isVisible(),true);
    const text=await row.innerText();
    for(const fact of [reserve,advantage,'no reported price','Gross Jupiter offer','0.000682375 SOL','separate account','0.00074649 SOL'])assert.ok(text.includes(fact),fact);
  }
  assert.match(await example.locator('.result-tag').innerText(),/13 December 2026.*accounts loaded.*Unsigned/i);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(process.env.SCREENSHOT_OUT)await example.screenshot({path:join(process.env.SCREENSHOT_OUT,`sol-lane1-example-${width}.png`)});
  await example.getByRole('button',{name:/All with a buyer/}).click();
  assert.equal(await rows.count(),7);
  await example.getByRole('button',{name:'$0.10',exact:true}).click();
  await example.getByRole('heading',{name:/1 balance was worth a second look at your \$0.10 minimum/}).waitFor();
  await example.getByRole('button',{name:/Small markets/}).click();
  assert.equal(await rows.count(),2);
  const stockcat=rows.filter({hasText:'Stockcat'});
  await stockcat.getByText(/Below your \$0\.10 minimum/i).waitFor();
  assert.match(await stockcat.innerText(),/\+0\.000807865 SOL/);
  assert.equal(await rows.filter({hasText:'people out of resources'}).isVisible(),true);
  assert.equal(await example.locator('.result-sol').count(),0);
  await example.getByRole('button',{name:'Any',exact:true}).click();
  assert.match(await example.locator('.result-sol').innerText(),/0\.000807865 SOL/);
  await example.getByRole('button',{name:'Close example'}).click();
  assert.equal(new URL(page.url()).search,'?keep=1');
  await page.reload();
  await page.getByRole('button',{name:'Try a real example'}).waitFor();
  assert.equal(await example.count(),0);
  assert.deepEqual(calls,[]);
  assert.equal(await page.evaluate(()=>window.approvals),0);
  assert.deepEqual(errors,[]);
});

test('a live no-route fixture shows the CoinGecko estimate above the details',async t=>{
  const address=old.row.address;
  const row={...old.row,quote:{kind:'no_route'},marketComparison:{...old.row.marketComparison,markUsd:'2',market:{...old.row.marketComparison.market,priceUsd:'1'}}};
  const {page}=await openPage(t,{api:(route,url)=>{
    if(url.pathname==='/api/scan')return route.fulfill({json:{wallet,mode:'mainnet-readonly',rows:[row],notes:[],tokenAccounts:1}});
    if(url.pathname==='/api/reclaim')return route.fulfill({status:503});
    assert.equal(url.pathname,'/api/exit');
    assert.deepEqual(route.request().postDataJSON(),{step:'preview',wallet,source:address});
    return route.fulfill({status:409,json:{code:'NO_SALE_ROUTE',error:'No sale route was returned for this full balance.'}});
  }});
  await page.goto(origin+'/check');
  await page.getByRole('textbox',{name:'Public wallet address'}).fill(wallet);
  await page.getByRole('button',{name:'Check',exact:true}).click();
  await page.getByRole('button',{name:'Check 1 balance',exact:true}).click();
  const rowResult=page.locator('.result-row').filter({hasText:'Check again before burning'});
  await rowResult.getByText(/CoinGecko estimates this balance at \$2\.00/).waitFor();
  assert.match(await rowResult.innerText(),/keep it and check again later/);
});

function burnFixture(row,payer=owner){
  const source=row.address,wallet=payer.toBase58();
  const amount=row.amount,mint=row.mint,decimals=row.decimals;
  const accountDepositLamports='1513840',burnFeeLamports='5000';
  const evidence={schema:'last-bid-burn/1',mode:'mainnet-readonly',wallet,source,amount,mint,decimals,tokenProgram:token.toBase58(),accountDepositLamports,burnFeeLamports};
  const evidenceHash=hash(evidence);
  const meta=(key,isSigner,isWritable)=>({pubkey:new PublicKey(key),isSigner,isWritable});
  const burnData=Buffer.alloc(9);burnData[0]=8;burnData.writeBigUInt64LE(BigInt(amount),1);
  const instructions=[
    new TransactionInstruction({programId:token,data:burnData,keys:[meta(source,false,true),meta(mint,false,true),meta(payer,true,false)]}),
    new TransactionInstruction({programId:token,data:Buffer.from([9]),keys:[meta(source,false,true),meta(payer,false,true),meta(payer,true,false)]}),
    new TransactionInstruction({programId:memo,data:Buffer.from(`last-bid:burn:v1:${evidenceHash}:${source}`),keys:[meta(payer,true,false)]}),
  ];
  const packet=new VersionedTransaction(new TransactionMessage({payerKey:payer,recentBlockhash:blockhash,instructions}).compileToV0Message());
  const order={...evidence,evidence,evidenceHash,blockhash,base64:encode(packet),lastValidBlockHeight:50,market:null};
  const receipt={kind:'last-bid-burn',cluster:'mainnet-beta',signature:sig,wallet,source,mint,amount,evidenceHash,
    depositReturnedLamports:'1515840',burn:{feeLamports:'5000',solChangeLamports:'1510840',at:null},netSolChangeLamports:'1510840'};
  return {order,packet,receipt};
}

test('burn requires an explicit review and only a verified finalized receipt renders success',async t=>{
  const row=old.row,source=row.address;
  const {order,packet,receipt}=burnFixture(row);
  let sends=0,receiptReads=0,failed=true;
  const {page}=await openPage(t,{fixtureWallet:true,api:(route,url)=>{
    switch(url.pathname){
      case '/api/sell-tx':return route.fulfill({json:{clusters:{'mainnet-beta':{enabled:false}},maxAssets:1}});
      case '/api/scan':return route.fulfill({json:{wallet,mode:'mainnet-readonly',rows:[row],notes:[],tokenAccounts:1}});
      case '/api/reclaim':return route.fulfill({status:503});
      case '/api/exit':
        assert.deepEqual(route.request().postDataJSON(),{step:'burn',wallet,source});
        return route.fulfill({json:order});
      case '/api/receipt':
        receiptReads++;
        assert.equal(url.searchParams.get('signature'),sig);
        return route.fulfill({json:receipt});
      case '/api/rpc':{
        const {id,method,params}=route.request().postDataJSON();
        let result;
        if(method==='simulateTransaction')result={context:{slot:1},value:{err:null,logs:[]}};
        else if(method==='getFeeForMessage')result={context:{slot:1},value:5000};
        else if(method==='sendTransaction'){
          const actual=VersionedTransaction.deserialize(Buffer.from(params[0],'base64'));
          assert.deepEqual(actual.message.serialize(),packet.message.serialize());
          assert.equal(signatureId(actual.signatures[0]),sig);sends++;result=sig;
        }else{
          assert.equal(method,'getSignatureStatuses');
          assert.deepEqual(params[0],[sig]);
          result={context:{slot:1},value:[status('finalized',failed?{InstructionError:[0,'InvalidArgument']}:null)]};
        }
        return route.fulfill({json:{jsonrpc:'2.0',id,result}});
      }
      default:assert.fail(url.pathname);
    }
  }});
  await page.goto(origin+'/check');
  await page.getByRole('button',{name:'Connect a wallet to sell'}).click();
  await page.getByRole('button',{name:'Phantom',exact:true}).click();
  await page.locator('.holding-row').click();
  const review=page.getByRole('button',{name:'Review burn and close',exact:true});
  const dialog=page.getByRole('dialog',{name:'Review burn and close'});
  const approve=dialog.getByRole('button',{name:'Approve burn in wallet'});
  await review.click();await dialog.waitFor();
  assert.match(await dialog.innerText(),/irreversible.*full balance/s);
  assert.match(await dialog.innerText(),/0\.00151384 SOL.*0\.000005 SOL/s);
  assert.equal(await page.evaluate(()=>window.approvals),0);
  if(process.env.SCREENSHOT_OUT)await dialog.screenshot({path:join(process.env.SCREENSHOT_OUT,'sol-lane1-burn-review.png')});
  await page.evaluate(()=>{window.cancelApproval=true;});
  await approve.click();await page.getByText('Burn approval cancelled. Nothing was sent.').waitFor();
  assert.equal(sends,0);assert.equal(receiptReads,0);
  await page.evaluate(()=>{window.cancelApproval=false;});
  await review.click();await approve.click();
  await page.getByText(/The burn failed on Solana/).waitFor();
  assert.equal(sends,1);assert.equal(receiptReads,0);
  assert.equal(await page.getByText('Burn receipt verified').count(),0);
  failed=false;
  await review.click();await approve.click();
  await page.getByText('Burn receipt verified').waitFor();
  assert.equal(sends,2);assert.equal(receiptReads,1);
  await page.getByText(/0\.00151584 SOL deposit returned/).waitFor();
  assert.equal(await page.getByRole('link',{name:'View disposal receipt & exports'}).getAttribute('href'),'/receipts?signature='+sig);
});

test('a pending burn stays with its wallet when another wallet connects',async t=>{
  const otherOwner=new PublicKey(new Uint8Array(32).fill(43)),otherWallet=otherOwner.toBase58();
  const otherRow={...old.row,address:new PublicKey(new Uint8Array(32).fill(44)).toBase58()};
  const a=burnFixture(old.row),b=burnFixture(otherRow,otherOwner);
  const receiptRequested=Promise.withResolvers(),releaseReceipt=Promise.withResolvers();
  t.after(()=>releaseReceipt.resolve());
  let receiptReads=0;
  const {page}=await openPage(t,{fixtureWallet:true,api:(route,url)=>{
    switch(url.pathname){
      case '/api/sell-tx':return route.fulfill({json:{clusters:{'mainnet-beta':{enabled:false}},maxAssets:1}});
      case '/api/scan':{
        const who=url.searchParams.get('wallet');
        assert.ok(who===wallet||who===otherWallet);
        return route.fulfill({json:{wallet:who,mode:'mainnet-readonly',rows:[who===wallet?old.row:otherRow],notes:[],tokenAccounts:1}});
      }
      case '/api/reclaim':return route.fulfill({status:503});
      case '/api/exit':{
        const request=route.request().postDataJSON();
        const {order}=request.wallet===wallet?a:b;
        assert.deepEqual(request,{step:'burn',wallet:order.wallet,source:order.source});
        return route.fulfill({json:order});
      }
      case '/api/receipt':
        receiptReads++;
        receiptRequested.resolve();
        return releaseReceipt.promise.then(()=>route.fulfill({json:a.receipt}));
      case '/api/rpc':{
        const {id,method,params}=route.request().postDataJSON();
        let result;
        if(method==='simulateTransaction')result={context:{slot:1},value:{err:null,logs:[]}};
        else if(method==='getFeeForMessage')result={context:{slot:1},value:5000};
        else if(method==='sendTransaction')result=sig;
        else{
          assert.equal(method,'getSignatureStatuses');
          assert.deepEqual(params[0],[sig]);
          result={context:{slot:1},value:[status()]};
        }
        return route.fulfill({json:{jsonrpc:'2.0',id,result}});
      }
      default:assert.fail(url.pathname);
    }
  }});
  await page.goto(origin+'/check');
  await page.getByRole('button',{name:'Connect a wallet to sell'}).click();
  const phantom=page.getByRole('button',{name:'Phantom',exact:true});
  const pending=page.getByRole('link',{name:'View burn signature'});
  const verified=page.getByText('Burn receipt verified');
  async function openHolding(){
    await phantom.click();
    await page.locator('.holding-row').click();
    return page.getByRole('button',{name:'Review burn and close',exact:true});
  }
  const review=await openHolding();
  await review.click();
  await page.getByRole('button',{name:'Approve burn in wallet'}).click();
  await pending.waitFor();
  await receiptRequested.promise;
  await page.evaluate(next=>window.changeFixtureWallet(next),otherWallet);
  await phantom.waitFor();
  assert.equal(await pending.count(),0,'disconnect hides the previous wallet’s burn');
  const otherReview=await openHolding();
  assert.equal(await pending.count(),0,'wallet B cannot see wallet A’s pending signature');
  assert.equal(await otherReview.isEnabled(),true,'wallet B can prepare its own burn');
  const delivered=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/receipt');
  releaseReceipt.resolve();
  await delivered;
  await otherReview.click();
  const dialog=page.getByRole('dialog',{name:'Review burn and close'});
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal(await verified.count(),0,'wallet B cannot see wallet A’s receipt');
  await page.evaluate(next=>window.changeFixtureWallet(next),wallet);
  await phantom.click();
  await verified.waitFor();
  await page.getByText(/0\.00151584 SOL deposit returned/).waitFor();
  assert.equal(receiptReads,2,'wallet A can recover the receipt after its earlier request completed during the switch');
  assert.equal(await page.evaluate(()=>window.approvals),1);
});

for(const decimals of [25,256])test(`burn review at ${decimals} decimals requires a verified full balance`,async t=>{
  const row={...old.row,amount:'100',decimals},{order}=burnFixture(row);
  const {page}=await openPage(t,{fixtureWallet:true,api:(route,url)=>{
    switch(url.pathname){
      case '/api/sell-tx':return route.fulfill({json:{clusters:{'mainnet-beta':{enabled:false}},maxAssets:1}});
      case '/api/scan':return route.fulfill({json:{wallet,mode:'mainnet-readonly',rows:[row],notes:[],tokenAccounts:1}});
      case '/api/reclaim':return route.fulfill({status:503});
      case '/api/exit':return route.fulfill({json:order});
      default:assert.fail(url.pathname);
    }
  }});
  await page.goto(origin+'/check');
  await page.getByRole('button',{name:'Connect a wallet to sell'}).click();
  await page.getByRole('button',{name:'Phantom',exact:true}).click();
  await page.locator('.holding-row').click();
  await page.getByRole('button',{name:'Review burn and close',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Review burn and close'});
  await dialog.waitFor();
  const approve=dialog.getByRole('button',{name:'Approve burn in wallet'});
  if(decimals===25){
    assert.match(await dialog.innerText(),/Full balance\s+100 raw units \(25 decimals\)/);
    assert.equal(await approve.isEnabled(),true);
  }else{
    assert.match(await dialog.innerText(),/Full balance\s+Could not verify/);
    assert.equal(await approve.isDisabled(),true);
  }
  assert.equal(await page.evaluate(()=>window.approvals),0);
});

for(const state of ['sale','receipt after reload','receipt after sale confirmation'])test(`progress highlights checking the saved ${state}`,async t=>{
  const row=old.row,order={evidence:{...old.preview.terms,wallet},evidenceHash:'af'.repeat(32),market:null,transaction:encode(wire([]))};
  const storage={row,order,swapSignature:sig,wallet,...(state==='sale'?{}:{receiptSignature:receiptSig,receiptBlockhash:blockhash})};
  const {page}=await openPage(t,{storage,fixtureWallet:true,api:(route,url)=>{
    if(url.pathname==='/api/sell-tx')return route.fulfill({json:{clusters:{'mainnet-beta':{enabled:false}},maxAssets:1}});
    assert.equal(url.pathname,'/api/rpc');
    const {id,method,params}=route.request().postDataJSON();
    assert.equal(method,'getSignatureStatuses');
    assert.deepEqual(params[0],[sig]);
    const confirmation=state==='receipt after sale confirmation'?'confirmed':'processed';
    return route.fulfill({json:{jsonrpc:'2.0',id,result:{context:{slot:1},value:[status(confirmation)]}}});
  }});
  await page.goto(origin+'/check?resume=1');
  const restored=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/rpc');
  await page.getByRole('button',{name:'Phantom',exact:true}).click();
  await restored;
  const review=page.getByRole('region',{name:'Mainnet sale review'});
  const progress=review.getByRole('list',{name:'Sale progress'}).locator('[aria-current="step"]');
  const label=state==='sale'?'Check sale status':'Check receipt status';
  await review.getByRole('button',{name:label,exact:true}).waitFor();
  assert.equal(await progress.locator('span').last().innerText(),label);
  assert.equal(await page.evaluate(()=>window.approvals),0);
});

test('saved sale and receipt status checks never ask the wallet to sign',async t=>{
  const row=old.row,order={evidence:{...old.preview.terms,wallet},evidenceHash:'af'.repeat(32),market:null,transaction:encode(wire([]))};
  for(const withReceipt of [false,true]){
    const storage={row,order,swapSignature:sig,wallet,...(withReceipt?{receiptSignature:receiptSig,receiptBlockhash:blockhash}:{})};
    const methods=[];
    let settled=false;
    const {page}=await openPage(t,{storage,api:(route,url)=>{
      if(url.pathname==='/api/receipt')return route.fulfill({status:202});
      assert.equal(url.pathname,'/api/rpc');
      const {id,method,params}=route.request().postDataJSON();methods.push(method);
      assert.equal(method,'getSignatureStatuses');assert.deepEqual(params[0],[withReceipt?receiptSig:sig]);
      return route.fulfill({json:{jsonrpc:'2.0',id,result:{context:{slot:1},value:[status(settled?'finalized':'processed')]}}});
    }});
    await page.goto(origin+'/check');
    const label=withReceipt?'Check receipt status':'Check sale status';
    const check=page.getByRole('button',{name:label,exact:true});
    await check.click();await page.getByText(/confirmation is still pending/).waitFor();
    assert.equal(await page.getByRole('button',{name:'Sign the receipt'}).count(),0);
    settled=true;await check.click();
    if(withReceipt){
      const link=page.getByRole('link',{name:'Open receipt lookup'});
      await link.waitFor();assert.equal(await link.getAttribute('href'),'/receipts?signature='+receiptSig);
      assert.equal(await page.evaluate(key=>localStorage.getItem(key),EXIT_KEY),null);
    }else await page.getByRole('button',{name:'Open Mainnet wallet panel'}).waitFor();
    assert.deepEqual(methods,['getSignatureStatuses','getSignatureStatuses']);
    assert.equal(await page.evaluate(()=>window.approvals),0);
  }
});
