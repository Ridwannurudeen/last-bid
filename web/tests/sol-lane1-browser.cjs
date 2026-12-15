// Run against `npm run build` output. All browser requests are fulfilled locally or blocked.
const assert=require('node:assert/strict');
const {after,before,test}=require('node:test');
const {join,resolve,sep}=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {ComputeBudgetProgram,PublicKey,TransactionInstruction,TransactionMessage,VersionedTransaction}=require('@solana/web3.js');
const {LIGHTHOUSE}=require('../lib/wallet-overhead.ts');
const {signatureId}=require('../ui/wallet.ts');
const {EXIT_KEY}=require('../ui/journey.ts');
const {hash}=require('../../src/core.ts');
const recording=require('../ui/recorded-check.json');

const server=process.env.LAST_BID_TEST_URL;
const origin=server||'http://127.0.0.1';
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

async function openPage(t,{width=Number(process.env.LAST_BID_TEST_WIDTH||1440),api,storage,fixtureWallet=false}={}){
  const page=await browser.newPage({viewport:{width,height:1000},reducedMotion:'reduce',serviceWorkers:'block'});
  t.after(()=>page.close());
  const calls=[],errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/check')return server?route.continue():route.fulfill({path:join(build,'server/app/check.html'),contentType:'text/html'});
    if(url.pathname.startsWith('/_next/static/')){
      if(server)return route.continue();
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
        window.approvalBlockhash=tx.message.recentBlockhash;
        if(window.cancelApproval)throw Object.assign(new Error('User rejected the request'),{code:4001});
        if(window.adjustedBurn)tx=tx.constructor.deserialize(Uint8Array.from(atob(window.adjustedBurn),c=>c.charCodeAt(0)));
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
  const resultHeading=example.getByRole('heading',{name:'Same market signals, different decisions'});
  await page.waitForFunction(()=>document.activeElement?.matches('#example .result h3'));
  const close=example.getByRole('button',{name:'Close example'});
  for(const element of [example.getByRole('heading',{name:'What the check found'}),close,resultHeading]){
    const box=await element.boundingBox();
    assert.ok(box&&box.y>=0&&box.y+box.height<=page.viewportSize().height,`${await element.innerText()} must be in the entry viewport`);
  }
  const rows=example.locator('.result-row');
  assert.equal(await rows.count(),2);
  for(const [name,reserve,advantage] of [['Stockcat','$442.04','+0.000807865 SOL'],['people out of resources','$494.64','−0.000005068 SOL']]){
    const row=rows.filter({hasText:name});
    assert.equal(await row.isVisible(),true);
    await row.getByText('Why this result?',{exact:true}).click();
    const text=await row.innerText();
    for(const fact of [reserve,advantage,'no reported price','Gross Jupiter offer','0.000682375 SOL','separate account','0.00074649 SOL'])assert.ok(text.includes(fact),fact);
  }
  assert.match(await example.locator('.result-tag').innerText(),/13 December 2026.*accounts loaded.*Unsigned/i);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(process.env.SCREENSHOT_OUT)await example.screenshot({path:join(process.env.SCREENSHOT_OUT,`sol-lane1-example-${width}.png`)});
  await example.locator('.result-body > details').getByText('Why this result?',{exact:true}).click();
  await example.getByRole('button',{name:/All with a buyer/}).click();
  assert.equal(await rows.count(),7);
  await example.getByRole('button',{name:'$0.10',exact:true}).click();
  await example.getByRole('heading',{name:/1 balance was worth a second look at your \$0.10 minimum/}).waitFor();
  await example.getByRole('button',{name:/Small markets/}).click();
  assert.equal(await rows.count(),2);
  const stockcat=rows.filter({hasText:'Stockcat'});
  if(!await stockcat.locator('details[open]').count())await stockcat.getByText('Why this result?',{exact:true}).click();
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

test('a live no-route fixture leads with a warning and explains the CoinGecko estimate',async t=>{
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
  const rowResult=page.locator('.result-row').filter({hasText:'Check again before burning'});
  await rowResult.getByText('Check again before burning',{exact:true}).waitFor();
  await rowResult.getByText('Why this result?',{exact:true}).click();
  await rowResult.getByText(/CoinGecko estimates this balance at \$2\.00/).waitFor();
  assert.match(await rowResult.innerText(),/keep it and check again later/);
});

function burnFixture(row,payer=owner,accountDepositLamports='1513840',recentBlockhash=blockhash){
  const source=row.address,wallet=payer.toBase58();
  const amount=row.amount,mint=row.mint,decimals=row.decimals;
  const burnFeeLamports='5000';
  const evidence={schema:'last-bid-burn/1',mode:'mainnet-readonly',wallet,source,amount,mint,decimals,tokenProgram:token.toBase58(),accountDepositLamports,burnFeeLamports};
  const evidenceHash=hash(evidence);
  const meta=(key,isSigner,isWritable)=>({pubkey:new PublicKey(key),isSigner,isWritable});
  const burnData=Buffer.alloc(9);burnData[0]=8;burnData.writeBigUInt64LE(BigInt(amount),1);
  const instructions=[
    new TransactionInstruction({programId:token,data:burnData,keys:[meta(source,false,true),meta(mint,false,true),meta(payer,true,false)]}),
    new TransactionInstruction({programId:token,data:Buffer.from([9]),keys:[meta(source,false,true),meta(payer,false,true),meta(payer,true,false)]}),
    new TransactionInstruction({programId:memo,data:Buffer.from(`last-bid:burn:v1:${evidenceHash}:${source}`),keys:[meta(payer,true,false)]}),
  ];
  const packet=new VersionedTransaction(new TransactionMessage({payerKey:payer,recentBlockhash,instructions}).compileToV0Message());
  const order={...evidence,evidence,evidenceHash,blockhash:recentBlockhash,base64:encode(packet),lastValidBlockHeight:50,market:null};
  const receipt={kind:'last-bid-burn',cluster:'mainnet-beta',signature:sig,wallet,source,mint,amount,evidenceHash,
    depositReturnedLamports:'1515840',burn:{feeLamports:'5000',solChangeLamports:'1510840',at:null},netSolChangeLamports:'1510840'};
  return {order,packet,receipt};
}

for(const scenario of ['open review','late order','override retry'])test('unsigned Jupiter sale: '+scenario,async t=>{
  const other=new PublicKey(new Uint8Array(32).fill(43)).toBase58();
  const requested=Promise.withResolvers(),release=Promise.withResolvers();
  t.after(()=>release.resolve());
  const evidence={...old.preview.terms,wallet,quote:{...old.preview.terms.quote,at:new Date().toISOString(),
    messageHash:require('node:crypto').createHash('sha256').update(wire([]).message.serialize()).digest('hex')}};
  const order={evidence,evidenceHash:hash(evidence),market:null,simulation:{status:'unavailable'},transaction:encode(wire([]))};
  const {page}=await openPage(t,{fixtureWallet:true,api:async(route,url)=>{
    switch(url.pathname){
      case '/api/sell-tx':return route.fulfill({json:{clusters:{'mainnet-beta':{enabled:false}},maxAssets:1}});
      case '/api/scan':{
        const who=url.searchParams.get('wallet');
        const rows=who===wallet?[old.row]:[];
        return route.fulfill({json:{wallet:who,mode:'mainnet-readonly',rows,notes:[],tokenAccounts:rows.length}});
      }
      case '/api/reclaim':return route.fulfill({status:503});
      case '/api/exit':
        assert.deepEqual(route.request().postDataJSON(),{step:'order',wallet,source:old.row.address});
        requested.resolve();
        if(scenario==='late order')await release.promise;
        return route.fulfill({json:order});
      case '/api/rpc':
        assert.equal(route.request().postDataJSON().method,'isBlockhashValid');
        return route.fulfill({status:503});
      default:assert.fail(url.pathname);
    }
  }});
  await page.goto(origin+'/check');
  await page.locator('.hero-actions').getByRole('button',{name:/Connect wallet|Check my wallet/}).click();
  const phantom=page.getByRole('button',{name:'Phantom',exact:true});
  await phantom.click();
  await page.locator('.holding-row').click();
  await page.getByRole('button',{name:'Check the last bid',exact:true}).click();
  await requested.promise;
  const review=page.getByRole('region',{name:'Mainnet sale review'});
  if(scenario!=='late order')await review.getByRole('button',{name:'Review sale',exact:true}).click();
  if(scenario==='override retry'){
    const override=review.getByRole('button',{name:'Sell anyway',exact:true});
    await override.click();
    await review.getByText(/Couldn’t refresh this transaction/).waitFor();
    assert.equal(await override.count(),1);
  }else{
    await page.evaluate(next=>window.changeFixtureWallet(next),other);
    await phantom.click();
    await page.getByText('No positive-balance holdings were returned.').waitFor();
    if(scenario==='late order'){
      const delivered=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/exit');
      release.resolve();
      await (await delivered).finished();
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    }
    assert.equal(await review.count(),0);
  }
  assert.equal(await page.evaluate(()=>window.approvals),0);
});

for(const scenario of ['Stop','Start over','deadline','throttle'])test('live preview: '+scenario,async t=>{
  const rows=[old.row,{...old.row,address:blockhash}];
  const {page,calls}=await openPage(t,{api:(route,url)=>{
    if(url.pathname==='/api/scan')return route.fulfill({json:{wallet,mode:'mainnet-readonly',rows,notes:[],tokenAccounts:2}});
    if(url.pathname==='/api/reclaim')return route.fulfill({status:503});
    assert.equal(url.pathname,'/api/exit');
    return route.fulfill({status:429,json:{error:'Try again later.'}});
  }});
  if(scenario!=='throttle')await page.addInitScript(scenario=>{
    const fetch=window.fetch,timeout=AbortSignal.timeout.bind(AbortSignal);
    if(scenario==='deadline')AbortSignal.timeout=ms=>timeout(ms===30000?100:ms);
    window.fetch=(input,init)=>{
      if(input!=='/api/exit')return fetch(input,init);
      window.previewRequests=(window.previewRequests||0)+1;
      window.previewSignal=init.signal;
      return new Promise((resolve,reject)=>{
        window.finishPreview=()=>resolve(Response.json({error:'Late preview'},{status:409}));
        if(scenario==='deadline')init.signal?.addEventListener('abort',()=>reject(init.signal.reason));
      });
    };
  },scenario);
  await page.goto(origin+'/check');
  await page.getByRole('textbox',{name:'Public wallet address'}).fill(wallet);
  await page.getByRole('button',{name:'Check',exact:true}).click();
  if(scenario==='throttle'){
    await page.getByText(/Checks stopped\. 1 of 2 checks attempted/).waitFor();
    assert.equal(calls.filter(path=>path==='/api/exit').length,1);
    return;
  }
  await page.waitForFunction(()=>window.previewRequests===1);
  if(scenario==='deadline'){
    await page.getByText(/timed out/i).first().waitFor({state:'attached',timeout:2500});
  }else await page.getByRole('button',{name:scenario,exact:true}).click();
  assert.equal(await page.evaluate(()=>window.previewSignal?.aborted),true);
  await page.evaluate(()=>window.finishPreview());
  if(scenario==='Stop')await page.getByText(/Checks stopped\. 0 of 2 checks attempted/).waitFor();
  assert.equal(await page.getByText(/Late preview/).count(),0);
  assert.equal(await page.evaluate(()=>window.previewRequests),1);
});

test('native sale recovery survives reload and rechecks only the saved devnet signature',async t=>{
  const summary={priceLamports:'10000',feeLamports:'10',rentRefundLamports:'1513840',networkFeeLamports:'5000'};
  const storage={kind:'sale',signature:sig,wallet,cluster:'devnet',lastValidBlockHeight:100,
    items:[{row:old.row,summary,evidenceHash:'af'.repeat(32)}],remaining:[]};
  const {page}=await openPage(t,{storage,api:(route,url)=>{
    assert.equal(url.pathname,'/api/sell-tx');
    return route.fulfill({json:{clusters:{devnet:{enabled:false}},maxAssets:1}});
  }});
  let checks=0;
  await page.route('https://api.devnet.solana.com/**',route=>{
    const {id,method,params}=route.request().postDataJSON();
    assert.equal(method,'getSignatureStatuses');assert.deepEqual(params[0],[sig]);
    checks++;
    return route.fulfill({json:{jsonrpc:'2.0',id,result:{context:{slot:1},value:[status('processed')]}}});
  });
  await page.goto(origin+'/check');
  const resume=page.getByRole('link',{name:'Finish your sale'});
  await page.locator('.hero-actions').waitFor();
  await resume.waitFor({timeout:3000});
  await page.goto(origin+await resume.getAttribute('href'));
  await page.reload();
  await page.getByRole('button',{name:'Recheck finalization'}).click();
  await page.getByText(/Not finalized/).waitFor();
  assert.equal(checks,1);
  assert.equal(await page.evaluate(()=>window.approvals),0);
  assert.deepEqual(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),EXIT_KEY),storage);
});

for(const variant of ['limit and price','price only','with Lighthouse','fee mismatch','relay error'])test('Phantom burn: '+variant,async t=>{
  const row={...old.row,amount:'1000',decimals:0,mint:'AdehkZm6uMeCFuKyL7HNGfXh3oN3BQ1VuwF3B4A6f2Rg',address:'4Q2TrSkgREa2fderM7z5EkyQZyACRsf24AX2QDGg5pWX'};
  const {order,packet}=burnFixture(row,owner,'754475');
  const {instructions}=TransactionMessage.decompile(packet.message);
  instructions.unshift(ComputeBudgetProgram.setComputeUnitPrice({microLamports:50000}));
  if(variant!=='price only')instructions.unshift(ComputeBudgetProgram.setComputeUnitLimit({units:200000}));
  if(variant==='with Lighthouse')instructions.push(new TransactionInstruction({programId:new PublicKey(LIGHTHOUSE),keys:[],data:Buffer.from([1])}));
  const adjusted=wire(instructions),signedMessage=Buffer.from(adjusted.message.serialize()).toString('base64');
  const fee=variant==='price only'?35000:variant==='fee mismatch'?15001:15000;
  let sends=0;
  const {page}=await openPage(t,{fixtureWallet:true,api:(route,url)=>{
    if(url.pathname==='/api/sell-tx')return route.fulfill({json:{clusters:{'mainnet-beta':{enabled:false}},maxAssets:1}});
    if(url.pathname==='/api/scan')return route.fulfill({json:{wallet,mode:'mainnet-readonly',rows:[row],notes:[],tokenAccounts:1}});
    if(url.pathname==='/api/reclaim')return route.fulfill({status:503});
    if(url.pathname==='/api/exit')return route.fulfill({json:order});
    assert.equal(url.pathname,'/api/rpc');
    const {id,method,params}=route.request().postDataJSON();
    if(method==='sendTransaction'){
      sends++;
      adjusted.signatures[0].fill(7);
      assert.equal(params[0],encode(adjusted));
      if(variant==='relay error')return route.fulfill({status:503,json:{error:'RPC response unavailable.'}});
      return route.fulfill({json:{jsonrpc:'2.0',id,result:sig}});
    }
    const values={isBlockhashValid:true,simulateTransaction:{err:null,logs:[]},getFeeForMessage:params[0]===signedMessage?fee:5000,getSignatureStatuses:[null]};
    assert.ok(Object.hasOwn(values,method),method);
    return route.fulfill({json:{jsonrpc:'2.0',id,result:{context:{slot:1},value:values[method]}}});
  }});
  await page.goto(origin+'/check');
  await page.evaluate(bytes=>{window.adjustedBurn=bytes;},encode(adjusted));
  await page.locator('.hero-actions').getByRole('button',{name:/Connect wallet|Check my wallet/}).click();
  await page.getByRole('button',{name:'Phantom',exact:true}).click();
  await page.locator('.holding-row').click();
  await page.getByRole('button',{name:'Review burn and close',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Review burn and close'});
  await dialog.getByRole('button',{name:'Approve burn in wallet'}).click();
  if(variant==='fee mismatch'){
    await dialog.getByRole('alert').filter({hasText:'network fee differs from the signed burn'}).waitFor();
    assert.equal(sends,0);
    assert.equal(await dialog.getByRole('button',{name:'Try again'}).isEnabled(),true);
  }else{
    if(variant==='relay error'){
      await dialog.getByRole('alert').filter({hasText:'RPC response unavailable'}).waitFor();
      assert.equal(await dialog.getByRole('button',{name:/Approve|Try again/}).count(),0);
      await dialog.getByRole('button',{name:'Check burn status'}).click();
    }else{
      await page.getByRole('link',{name:'View burn signature'}).waitFor();
      const net=variant==='price only'?'0.000719475':'0.000739475';
      await page.getByText('Expected after fees +'+net+' SOL').waitFor();
    }
    assert.equal(sends,1);
  }
  assert.equal(await page.evaluate(()=>window.approvals),1);
});

for(const expired of [false,true])test(expired?'an invalid burn blockhash refreshes the transaction before wallet approval':'a submitted burn clears the earlier unsigned sale review',async t=>{
  const row=old.row,source=row.address;
  const {order:burn,receipt}=burnFixture(row);
  const replacement=burnFixture(row,owner,burn.accountDepositLamports,new PublicKey(new Uint8Array(32).fill(49)).toBase58());
  const expected=expired?replacement.order:burn;
  let burnRequests=0;
  const at=new Date().toISOString(),evidence={...old.preview.terms,wallet,quote:{...old.preview.terms.quote,at,messageHash:require("node:crypto").createHash("sha256").update(wire([]).message.serialize()).digest("hex")}};
  const preview={...old.preview,terms:evidence};
  const sale={evidence,evidenceHash:hash(evidence),market:preview.market,simulation:preview.simulation,transaction:encode(wire([]))};
  const receiptRequested=Promise.withResolvers(),releaseReceipt=Promise.withResolvers();
  t.after(()=>releaseReceipt.resolve());
  const {page}=await openPage(t,{fixtureWallet:true,api:(route,url)=>{
    switch(url.pathname){
      case '/api/sell-tx':return route.fulfill({json:{clusters:{'mainnet-beta':{enabled:false}},maxAssets:1}});
      case '/api/scan':return route.fulfill({json:{wallet,mode:'mainnet-readonly',rows:[row],notes:[],tokenAccounts:1}});
      case '/api/reclaim':return route.fulfill({status:503});
      case '/api/exit':{
        const request=route.request().postDataJSON();
        assert.deepEqual(request,{step:request.step,wallet,source});
        assert.ok(['preview','order','burn'].includes(request.step));
        if(request.step==='burn')return route.fulfill({json:++burnRequests===1?burn:expected});
        return route.fulfill({json:request.step==='preview'?preview:sale});
      }
      case '/api/receipt':
        assert.equal(url.searchParams.get('signature'),sig);
        receiptRequested.resolve();
        return releaseReceipt.promise.then(()=>route.fulfill({json:receipt}));
      case '/api/rpc':{
        const {id,method,params}=route.request().postDataJSON();
        if(method==='simulateTransaction')assert.equal(params[0],expected.base64);
        if(method==='sendTransaction')assert.equal(VersionedTransaction.deserialize(Buffer.from(params[0],'base64')).message.recentBlockhash,expected.blockhash);
        const results={isBlockhashValid:{context:{slot:1},value:params[0]===expected.blockhash},
          simulateTransaction:{context:{slot:1},value:{err:null,logs:[]}},getFeeForMessage:{context:{slot:1},value:5000},
          sendTransaction:sig,getSignatureStatuses:{context:{slot:1},value:[status()]}};
        assert.ok(Object.hasOwn(results,method),method);
        return route.fulfill({json:{jsonrpc:'2.0',id,result:results[method]}});
      }
      default:assert.fail(url.pathname);
    }
  }});
  await page.goto(origin+'/check');
  await page.getByRole('textbox',{name:'Public wallet address'}).fill(wallet);
  await page.getByRole('button',{name:'Check',exact:true}).click();
  await page.getByRole('button',{name:'Sell this balance',exact:true}).click();
  await page.getByRole('button',{name:'Phantom',exact:true}).click();
  const target=page.getByRole('region',{name:'Your earlier check'});
  await target.waitFor();
  const saleReview=page.getByRole('region',{name:'Mainnet sale review'});
  await saleReview.getByRole('button',{name:'Review sale',exact:true}).click();
  await saleReview.getByRole('group',{name:'Review this sale'}).waitFor();
  const openBurn=page.getByRole('button',{name:'Review burn and close',exact:true});
  const approve=page.getByRole('button',{name:'Approve burn in wallet'});
  await openBurn.click();
  await page.evaluate(()=>{window.cancelApproval=true;});
  await approve.click();
  const burnDialog=page.getByRole('dialog',{name:'Review burn and close'});
  await burnDialog.getByText('Burn approval cancelled. Nothing was sent.').waitFor();
  await burnDialog.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal(burnRequests,expired?2:1);
  assert.equal(await page.evaluate(()=>window.approvalBlockhash),expected.blockhash);
  assert.equal(await saleReview.count(),1,'cancelling the burn preserves the unsigned sale review');
  await page.evaluate(()=>{window.cancelApproval=false;});
  await openBurn.click();
  await approve.click();
  await page.getByRole('link',{name:'View burn signature'}).waitFor();
  await receiptRequested.promise;
  const prepare=page.getByRole('button',{name:'Check the last bid',exact:true});
  const whilePending={sale:await saleReview.count(),target:await target.count(),canPrepare:await prepare.count()>0&&await prepare.isEnabled()};
  releaseReceipt.resolve();
  await page.getByText('Burn receipt verified').waitFor();
  assert.equal(await saleReview.count(),0,'finalized burn leaves no sale panel');
  assert.equal(await page.getByRole('heading',{name:'Unfinished sale',exact:true}).count(),0);
  assert.equal(await target.count(),0,'finalized burn leaves no earlier review target');
  assert.deepEqual(whilePending,{sale:0,target:0,canPrepare:false});
});

test('burn requires an explicit review and only a verified finalized receipt renders success',async t=>{
  const row=old.row,source=row.address;
  const original=burnFixture(row);
  const fresh=new PublicKey(new Uint8Array(32).fill(49)).toBase58();
  const {order,packet,receipt}=burnFixture(row,owner,'1515840',fresh);
  let sends=0,receiptReads=0,failed=true,requests=0;
  const {page}=await openPage(t,{fixtureWallet:true,api:(route,url)=>{
    switch(url.pathname){
      case '/api/sell-tx':return route.fulfill({json:{clusters:{'mainnet-beta':{enabled:false}},maxAssets:1}});
      case '/api/scan':return route.fulfill({json:{wallet,mode:'mainnet-readonly',rows:[row],notes:[],tokenAccounts:1}});
      case '/api/reclaim':return route.fulfill({status:503});
      case '/api/exit':
        assert.deepEqual(route.request().postDataJSON(),{step:'burn',wallet,source});
        requests++;
        if(requests===1)return route.fulfill({json:original.order});
        if(requests===2)return route.fulfill({status:503});
        if(requests===3)return route.fulfill({json:burnFixture({...row,amount:'2000000'}).order});
        return route.fulfill({json:order});
      case '/api/receipt':
        receiptReads++;
        assert.equal(url.searchParams.get('signature'),sig);
        return route.fulfill({json:receipt});
      case '/api/rpc':{
        const {id,method,params}=route.request().postDataJSON();
        let result;
        if(method==='isBlockhashValid')result={context:{slot:1},value:params[0]===fresh};
        else if(method==='simulateTransaction'){
          assert.equal(params[0],order.base64);
          result={context:{slot:1},value:{err:null,logs:[]}};
        }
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
  await page.locator('.hero-actions').getByRole('button',{name:/Connect wallet|Check my wallet/}).click();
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
  await approve.click();
  await dialog.getByText('Couldn’t refresh this transaction. Nothing was sent. No burn transaction could be prepared for this balance.',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Try again'}).click();
  await dialog.getByText(/The full balance changed from 10968\.659163 to 2\./).waitFor();
  assert.equal(await page.evaluate(()=>window.approvals),0);
  await dialog.getByRole('button',{name:'Try again'}).click();
  await dialog.getByText(/The amounts changed/).waitFor();
  assert.match(await dialog.innerText(),/0\.00151384 SOL.*0\.00151584 SOL/s);
  assert.equal(await page.evaluate(()=>window.approvals),0);
  assert.equal(sends,0);
  await page.evaluate(()=>{window.cancelApproval=true;});
  await approve.click();await dialog.getByText('Burn approval cancelled. Nothing was sent.').waitFor();
  assert.equal(sends,0);assert.equal(receiptReads,0);
  await page.evaluate(()=>{window.cancelApproval=false;});
  await dialog.getByRole('button',{name:'Try again'}).click();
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
        if(method==='isBlockhashValid')result={context:{slot:1},value:params[0]===blockhash};
        else if(method==='simulateTransaction')result={context:{slot:1},value:{err:null,logs:[]}};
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
  await page.locator('.hero-actions').getByRole('button',{name:/Connect wallet|Check my wallet/}).click();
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
  await page.locator('.hero-actions').getByRole('button',{name:/Connect wallet|Check my wallet/}).click();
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

test('an older tab finishing a receipt cannot clear another wallet’s new sale',async t=>{
  const row=old.row,order={evidence:{...old.preview.terms,wallet},evidenceHash:'af'.repeat(32),market:null,transaction:encode(wire([]))};
  const storage={row,order,swapSignature:sig,wallet,receiptSignature:receiptSig,receiptBlockhash:blockhash};
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  t.after(()=>release.resolve());
  const {page}=await openPage(t,{storage,api:async(route,url)=>{
    assert.equal(url.pathname,'/api/rpc');
    const {id,method}=route.request().postDataJSON();
    assert.equal(method,'getSignatureStatuses');
    started.resolve();
    await release.promise;
    return route.fulfill({json:{jsonrpc:'2.0',id,result:{context:{slot:1},value:[status()]}}});
  }});
  await page.goto(origin+'/check');
  const popup=page.waitForEvent('popup');
  await page.evaluate(()=>{window.open('about:blank');});
  const second=await popup;
  await page.getByRole('button',{name:'Check receipt status'}).click();
  await started.promise;
  const next={row,order:{...order,evidence:{...order.evidence,wallet:blockhash}},wallet:blockhash,swapSignature:receiptSig};
  await second.evaluate(({key,next})=>navigator.locks.request(key,()=>localStorage.setItem(key,JSON.stringify(next))),{key:EXIT_KEY,next});
  release.resolve();
  await page.getByRole('button',{name:'Check sale status',disabled:false}).waitFor({timeout:4000});
  assert.deepEqual(await second.evaluate(key=>JSON.parse(localStorage.getItem(key)),EXIT_KEY),next);
  assert.equal(await page.evaluate(()=>window.approvals),0);
  await second.close();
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
      const fallback=page.getByRole('region',{name:'Confirmed receipt',exact:true});
      assert.equal(await fallback.getByRole('heading',{name:'Receipt confirmed',exact:true}).count(),1);
      assert.equal(await page.evaluate(key=>localStorage.getItem(key),EXIT_KEY),null);
    }else await page.getByRole('button',{name:'Open Mainnet wallet panel'}).waitFor();
    assert.deepEqual(methods,['getSignatureStatuses','getSignatureStatuses']);
    assert.equal(await page.evaluate(()=>window.approvals),0);
  }
});

for(const [description,proceeds,closedBySwap,expected] of [
  ['unknown',null,true,'Receipt confirmed'],
  ['omitted',undefined,false,'Receipt confirmed'],
  ['verified','40000',true,'Sale confirmed. Token account closed by the swap.'],
  ['verified zero','0',false,'Sold and closed, confirmed on Mainnet.'],
])test(`completed workbench uses finalized evidence for ${description} proceeds`,async t=>{
  const row=old.row,at='2026-12-14T12:00:00.000Z';
  const order={evidence:{...old.preview.terms,wallet},evidenceHash:'af'.repeat(32),market:null,transaction:encode(wire([]))};
  const storage={row,order,swapSignature:sig,wallet,receiptSignature:receiptSig,receiptBlockhash:blockhash};
  const record={kind:'jupiter-exit',cluster:'mainnet-beta',wallet,source:row.address,mint:row.mint,amount:row.amount,decimals:row.decimals,
    signature:receiptSig,swapSignature:sig,evidenceHash:order.evidenceHash,netSolChangeLamports:'2069280',
    ...(closedBySwap?{closeStatus:'closed-by-swap'}:{}),
    swap:{at,feeLamports:'5000',solChangeLamports:closedBySwap?'2074280':'35000',proceedsLamports:proceeds,
      otherRefundLamports:'0',otherRefundPump:false,otherDepositLamports:'0',...(closedBySwap?{sourceDepositLamports:'2039280'}:{})},
    close:{at,feeLamports:'5000',solChangeLamports:closedBySwap?'-5000':'2034280',...(closedBySwap?{}:{sourceDepositLamports:'2039280'})}};
  const releaseReceipt=Promise.withResolvers();
  t.after(()=>releaseReceipt.resolve());
  const {page}=await openPage(t,{storage,fixtureWallet:true,api:(route,url)=>{
    if(url.pathname==='/api/sell-tx')return route.fulfill({json:{clusters:{'mainnet-beta':{enabled:false}},maxAssets:1}});
    if(url.pathname==='/api/receipt'){
      assert.equal(url.searchParams.get('signature'),receiptSig);
      return releaseReceipt.promise.then(()=>route.fulfill({json:record}));
    }
    assert.equal(url.pathname,'/api/rpc');
    const {id,method,params}=route.request().postDataJSON();
    assert.equal(method,'getSignatureStatuses');
    assert.ok(params[0][0]===sig||params[0][0]===receiptSig);
    return route.fulfill({json:{jsonrpc:'2.0',id,result:{context:{slot:1},value:[status()]}}});
  }});
  await page.goto(origin+'/check?resume=1');
  await page.getByRole('button',{name:'Phantom',exact:true}).click();
  const panel=page.getByRole('region',{name:'Mainnet sale review'});
  const check=panel.getByRole('button',{name:'Check receipt status',exact:true});
  await check.waitFor();
  assert.equal(await page.getByRole('heading',{name:'Unfinished transaction',exact:true}).count(),1);
  await check.click();
  const banner=panel.getByRole('link',{name:'Open it in the receipt lookup'}).locator('..');
  await banner.waitFor();
  assert.equal(await page.getByRole('heading',{level:3,name:'Receipt confirmed',exact:true}).count(),1);
  const confirmation=()=>banner.evaluate(element=>Array.from(element.childNodes)
    .filter(node=>node.nodeType===Node.TEXT_NODE).map(node=>node.textContent.trim()).find(Boolean));
  const waiting=await confirmation();
  releaseReceipt.resolve();
  const detail=panel.getByRole('region',{name:proceeds==null?'Finalized receipt':'Sale receipt'});
  await detail.waitFor();
  assert.equal(await confirmation(),expected,'the parent and receipt detail must agree');
  assert.equal(waiting,'Receipt confirmed','confirmation alone only establishes the receipt');
  assert.equal(await page.evaluate(()=>window.approvals),0);
});

test('the workbench explains the separate Jupiter receipt approval',async t=>{
  const {page}=await openPage(t,{api:(route,url)=>{
    assert.equal(url.pathname,'/api/sell-tx');
    return route.fulfill({json:{clusters:{'mainnet-beta':{enabled:false}},maxAssets:1}});
  }});
  await page.goto(origin+'/check');
  await page.locator('.hero-actions').getByRole('button',{name:/Connect wallet|Check my wallet/}).click();
  assert.match(await page.locator('.transaction-note').innerText(),/Jupiter sales require a second approval to create the receipt\./);
});
