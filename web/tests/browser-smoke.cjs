const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {mkdirSync}=require('node:fs');
const {join}=require('node:path');
const assert=require('node:assert/strict');
const {checkCurrentRoutes}=require('./current-routes-browser.cjs');
(async()=>{
  const output=process.env.SCREENSHOT_OUT;
  if(output)mkdirSync(output,{recursive:true});
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true,
    args:process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox','--disable-dev-shm-usage']:[]});
  try {
    const base=process.env.LAST_BID_TEST_URL||'http://127.0.0.1:3000';
    if(process.argv.includes('--current-routes')){
      await checkCurrentRoutes(browser,base,output);
      return;
    }
    const apis=[], errors=[];
    const origin=new URL(base).origin;
    const newContext=async options=>{
      const context=await browser.newContext({...options,serviceWorkers:'block'});
      // Browser fixtures register more specific handlers after this default route.
      await context.route('**/*',route=>{
        const url=new URL(route.request().url());
        if(url.origin!==origin||url.pathname.startsWith('/api/')){
          errors.push('Unexpected request '+url.origin+url.pathname);
          return route.abort();
        }
        return route.continue();
      });
      return context;
    };
    const newPage=async options=>(await newContext(options)).newPage();
    const desktop=await newPage({viewport:{width:1440,height:1000}});
    desktop.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/'))apis.push(r.url())});
    desktop.on('pageerror',e=>errors.push(String(e)));
    await desktop.goto(base,{waitUntil:'networkidle'});
    assert.equal(await desktop.getByRole('heading',{name:'Wallet holdings'}).count(),0);
    if(output)await desktop.screenshot({path:join(output,'desktop.png'),fullPage:true});
    const developer=desktop.getByText('Developer',{exact:true});
    const enabledDevnet=route=>route.fulfill({json:{clusters:{devnet:{enabled:true},'mainnet-beta':{enabled:false}},maxAssets:4}});
    assert.equal(await developer.count(),0,'Developer stays hidden before config loads');
    await desktop.route('**/api/sell-tx',enabledDevnet);
    await desktop.getByRole('navigation',{name:'Pages'}).getByRole('link',{name:'Check a wallet'}).click();
    await desktop.locator('.hero-actions').getByRole('button',{name:/Connect wallet|Check my wallet/}).click();
    await developer.waitFor();
    assert.deepEqual(apis.map(u=>new URL(u).pathname),['/api/sell-tx']);
    apis.length=0;
    await developer.focus();await desktop.keyboard.press('Enter');
    await desktop.getByRole('button',{name:'Synthetic portfolio'}).click();
    assert.equal(await desktop.getByRole('heading',{name:'Matches the purchase and market checks'}).count(),1);
    assert.equal(await desktop.getByText('Worth a look first',{exact:true}).isVisible(),true);
    assert.deepEqual(await desktop.locator('.stat strong').allTextContents(),['2','1','2']);
    assert.equal(await desktop.getByText('What you paid',{exact:true}).isVisible(),true);
    assert.equal(await desktop.locator('.holding-row .cost').count(),5);
    await desktop.getByRole('button',{name:/Rust Club/}).click();
    assert.equal(await desktop.getByText('No route returned',{exact:true}).isVisible(),true);
    if(output)await desktop.locator('.table-card').first().screenshot({path:join(output,'evidence.png')});
    assert.equal(await desktop.getByText('Synthetic example. No live sources',{exact:false}).isVisible(),true);
    await desktop.getByLabel('Filter',{exact:false}).selectOption('unknown');
    assert.equal(await desktop.getByRole('button',{name:/Rust Club/}).count(),0);
    assert.equal(await desktop.getByRole('button',{name:/Orbital Unit/}).count(),1);
    assert.equal(await desktop.getByText('What you paid',{exact:true}).count(),0);
    assert.equal(await desktop.locator('.holding-row .cost').count(),0);
    assert.equal(await desktop.locator('.table-columns').evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),4);
    assert.equal(apis.length,0);
    assert.equal(await desktop.getByRole('button',{name:/Approve in wallet|CSV|Print/}).count(),0);
    await desktop.getByLabel('Public wallet address').fill('bad-wallet');
    await desktop.getByRole('button',{name:'Check',exact:true}).click();
    await desktop.getByRole('alert').getByText(/Enter a valid Solana address/).waitFor();
    assert.equal(apis.length,0);
    const wallet='11111111111111111111111111111111';
    const reclaimAction='Get SOL back and keep my tokens';
    const reclaimFixture=async route=>{
      const source='So11111111111111111111111111111111111111112',program='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
      const at=new Date().toISOString();
      if(route.request().method()==='GET')return route.fulfill({json:{
        accounts:1,nativeAccounts:0,positions:[{address:source,program,depositLamports:'1488440',surplusLamports:'733965'}],
        depositLamports:'1488440',surplusLamports:'733965',accountsWithSurplus:1,minimumBySize:{165:'754475'},at,pumpAccumulator:{exists:false,lamports:'0'}}});
      assert.deepEqual(route.request().postDataJSON(),{wallet,cursor:0,maxTransactions:6});
      const {ComputeBudgetProgram,PublicKey,TransactionInstruction,TransactionMessage,VersionedTransaction}=require('@solana/web3.js');
      const payerKey=new PublicKey(wallet),blockhash='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
      const ix=new TransactionInstruction({programId:new PublicKey(program),data:Buffer.from([38]),
        keys:[new PublicKey(source),payerKey,payerKey].map((pubkey,i)=>({pubkey,isWritable:i<2,isSigner:i===2}))});
      const unsigned=new VersionedTransaction(new TransactionMessage({payerKey,recentBlockhash:blockhash,
        instructions:[ComputeBudgetProgram.setComputeUnitLimit({units:13000}),ix]}).compileToV0Message());
      const figures={expectedChangeLamports:'728965',feeLamports:'5000'};
      return route.fulfill({json:{wallet,at,...figures,excludedAccounts:0,nextCursor:null,blockhash,lastValidBlockHeight:120,
        transactions:[{kind:'withdraw',accounts:[source],transaction:Buffer.from(unsigned.serialize()).toString('base64'),...figures,unitsConsumed:270}]}});
    };
    await desktop.route('**/api/reclaim**',reclaimFixture);
    const recordedWalletFull='Be24Gbf5KisDk1LcWWZsBn8dvB816By7YzYF5zWZnRR6';
    await desktop.route('**/api/scan?wallet=*',async route=>{
      assert.equal(new URL(route.request().url()).searchParams.get('wallet'),wallet);
      await route.fulfill({json:{wallet,mode:'mainnet-readonly',rows:[],notes:['Smoke test: bounded, mocked read-only response.']}});
    });
    await desktop.getByLabel('Public wallet address').fill(wallet);
    await desktop.getByRole('button',{name:'Check',exact:true}).click();
    await desktop.getByText('No positive-balance holdings were returned.').waitFor();
    await desktop.getByText(/This wallet holds 0\.00148844 SOL/).waitFor();
    await desktop.getByRole('button',{name:reclaimAction}).waitFor();
    assert.equal(await desktop.getByRole('button',{name:'Approve in wallet on Mainnet'}).count(),0,'no signing a pasted address');
    assert.deepEqual(apis.map(u=>new URL(u).pathname),['/api/scan','/api/reclaim']);
    assert.deepEqual(await desktop.locator('.stat strong').allTextContents(),['0','0','0']);
    await desktop.route('**/api/sell-tx',route=>route.fulfill({json:{clusters:{devnet:{enabled:false},'mainnet-beta':{enabled:false}},maxAssets:4}}));
    await Promise.all([
      desktop.waitForResponse(r=>new URL(r.url()).pathname==='/api/sell-tx'&&r.ok()),
      desktop.goto(base+'/check?view=vault',{waitUntil:'networkidle'}),
    ]);
    assert.equal(await desktop.locator('.developer-wrap,#vault,option[value="devnet"]').count(),0,'disabled vault link exposes no devnet UI');
    await desktop.goto(base+'/check',{waitUntil:'networkidle'});
    await desktop.locator('.hero-actions').getByRole('button',{name:/Connect wallet|Check my wallet/}).click();
    await desktop.getByText(/Last Bid program sales are not live/).waitFor();
    assert.equal(await developer.count(),0,'mainnet wallet mode cannot reveal disabled devnet tools');
    assert.equal(apis.some(u=>u.includes('/api/sell-tx')&&!u.endsWith('/api/sell-tx')),false);
    const signature='2'.repeat(64);
    const secondSource='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    const finalizedRows=[{signature,cluster:'mainnet-beta',source:wallet,mint:wallet,evidenceHash:'a'.repeat(64)},
      {signature,cluster:'mainnet-beta',source:secondSource,mint:secondSource,evidenceHash:'b'.repeat(64)}];
    await desktop.route('**/api/receipt?*',async route=>{
      const params=new URL(route.request().url()).searchParams;
      assert.equal(params.get('signature'),signature);assert.equal(params.get('cluster'),'mainnet-beta');
      await route.fulfill({json:{signature,cluster:'mainnet-beta',receipts:finalizedRows}});
    });
    await desktop.getByRole('navigation',{name:'Pages'}).getByRole('link',{name:'Receipts'}).click();
    await desktop.getByRole('heading',{name:'Find a receipt',exact:true}).waitFor({timeout:5000});
    await desktop.getByRole('button',{name:'View a real receipt',exact:true}).waitFor();
    const taxRecords=desktop.locator('summary',{hasText:'Tax records and downloads'});
    assert.equal(await desktop.locator('#year-end-packet').isVisible(),false);
    await desktop.getByLabel('Transaction signature').fill(signature);
    await desktop.getByRole('button',{name:'Find record',exact:true}).click();
    const download=desktop.getByRole('link',{name:'Disposal PDF'});
    await desktop.locator('a',{hasText:'Disposal PDF'}).waitFor({state:'attached'});
    assert.equal(await download.isVisible(),false);
    await taxRecords.focus();await desktop.keyboard.press('Enter');
    await desktop.locator('#year-end-packet').waitFor();
    await download.waitFor();
    assert.equal(new URL(await download.getAttribute('href'),base).searchParams.get('format'),'pdf');
    await desktop.route('**/api/report?*',async route=>{
      const q=new URL(route.request().url()).searchParams;
      assert.equal(q.get('cluster'),'mainnet-beta');assert.equal(q.get('format'),'json');assert.equal(q.get('signature'),signature);
      assert.equal(q.get('source'),null);
      const cluster='mainnet-beta',currency='usd';
      await route.fulfill({json:{schema:'last-bid-export/1',cluster,currency,records:finalizedRows.map((receipt,i)=>({signature,cluster,receipt,evidenceStatus:'hash and scope verified',
        rows:[{amount:'50',acquisitionDate:'2025-01-01',saleDate:'2026-12-10',holdingPeriod:'long estimate',costMicros:i?'8000000':'9000000',grossProceedsMicros:'5000000',gainLossBeforeFeesMicros:i?'-3000000':'-4000000'}]}))}});
    });
    await desktop.getByRole('button',{name:'Show lot details'}).click();
    await desktop.getByRole('cell',{name:'−$4.00'}).waitFor();
    assert.equal(await desktop.getByRole('region',{name:'Lot breakdown'}).count(),2);
    await desktop.getByRole('button',{name:'Hide lot details'}).click();
    assert.deepEqual(errors,[]);
    const configured=await newPage({viewport:{width:1440,height:950}});
    const holdings=['So11111111111111111111111111111111111111112','EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'];
    const readOnlyRow=(address,i)=>({mint:holdings[1-i],address,amount:'1250',decimals:2,status:'eligible',
      transfer:{kind:'ok'},quote:{kind:'no_route'},pools:{kind:'low'},trades:{kind:'stale'},purchase:{kind:'purchased'},costMicros:null,label:'Test row '+(i+1)});
    await configured.addInitScript(wallet=>{
      window.lastBidSignCalls=0;
      window.phantom={solana:{publicKey:{toString:()=>wallet},connect:async()=>({publicKey:{toString:()=>wallet}}),
        signTransaction:async()=>{window.lastBidSignCalls++;throw Error('test must not sign');},
        signAllTransactions:async()=>{window.lastBidSignCalls++;throw Error('test must not sign');}}};
    },wallet);
    await configured.route('**/api/sell-tx',async route=>{
      if(route.request().method()==='GET')return route.fulfill({json:{clusters:{devnet:{enabled:false},'mainnet-beta':{enabled:true}},maxAssets:4}});
      const body=route.request().postDataJSON();
      assert.equal(body.wallet,wallet);assert.equal(body.cluster,'mainnet-beta');assert.equal(body.versioned,false);assert.equal(body.assets.length,2);
      assert.deepEqual(body.assets.map(r=>r.source),holdings);
      return route.fulfill({status:409,json:{error:'Test: stale batch, must not prompt for a signature.'}});
    });
    await configured.route('**/api/reclaim**',reclaimFixture);
    await configured.route('**/api/scan?*',async route=>{
      const cursor=new URL(route.request().url()).searchParams.get('cursor');
      if(cursor)assert.equal(cursor,holdings[0]);
      const i=cursor?1:0;
      return route.fulfill({json:{wallet,mode:'mainnet-readonly',tokenAccounts:2,nextCursor:cursor?null:holdings[0],rows:[readOnlyRow(holdings[i],i)],notes:[]}});
    });
    await configured.goto(base+'/check',{waitUntil:'networkidle'});
    await configured.getByLabel('Public wallet address').fill(wallet);
    await configured.getByRole('button',{name:'Check',exact:true}).click();
    await configured.getByRole('button',{name:reclaimAction}).click();
    await configured.getByRole('button',{name:'Phantom',exact:true}).click();
    const reclaimReview=configured.getByRole('region',{name:'Review reclaim',exact:true});
    await reclaimReview.getByText('Your tokens stay where they are.').waitFor();
    assert.match(await reclaimReview.innerText(),/0\.000728965 SOL/);
    await reclaimReview.getByRole('button',{name:'Cancel'}).click();
    assert.equal(await configured.evaluate(()=>window.lastBidSignCalls),0);
    await configured.getByRole('button',{name:/Test row 1/}).click();
    await configured.getByRole('checkbox',{name:/Select holding/}).check();
    await configured.getByRole('button',{name:'Load more holdings'}).click();
    await configured.getByRole('button',{name:/Test row 2/}).click();
    await configured.getByRole('checkbox',{name:/Select holding/}).check();
    await configured.getByRole('button',{name:'Review 2 sales'}).click();
    await configured.getByRole('alert').getByText(/Test: stale batch/).waitFor();
    assert.equal(await configured.evaluate(()=>window.lastBidSignCalls),0);
    assert.equal(await configured.locator('#vault').count(),0,'no vault block in Mainnet mode');
    // Review an unsigned fixture through the connected flow without requesting a signature.
    const {PublicKey,SystemProgram,TransactionMessage,VersionedTransaction}=require('@solana/web3.js');
    const {hash}=require('../../src/core.ts');
    const payer=new PublicKey(wallet),recipient=new PublicKey(holdings[1]);
    const instruction=SystemProgram.transfer({fromPubkey:payer,toPubkey:recipient,lamports:1});
    const message=new TransactionMessage({payerKey:payer,recentBlockhash:holdings[0],instructions:[instruction]}).compileToV0Message();
    const transaction=Buffer.from(new VersionedTransaction(message).serialize()).toString('base64');
    const quote={messageHash:require('node:crypto').createHash('sha256').update(message.serialize()).digest('hex'),kind:'dust',outLamports:'40000',at:'2026-12-12T10:21:00.000Z',minOutLamports:'30000',networkFeeLamports:'6000',feesComplete:true,charges:[]};
    const sellRow={...readOnlyRow(holdings[0],0),status:'market_signal',quote:{kind:'unknown',outLamports:quote.outLamports}};
    const evidence={wallet,source:sellRow.address,mint:sellRow.mint,amount:sellRow.amount,quote,accountDepositLamports:'2039280',closeFeeLamports:'5000',burnAlternative:{feeLamports:'5000'}};
    await configured.unroute('**/api/scan?*');
    await configured.route('**/api/scan?*',route=>route.fulfill({json:{wallet,mode:'mainnet-readonly',rows:[sellRow],notes:[]}}));
    let orderEvidence=evidence,orderSimulation={status:'passed',solChangeLamports:'-1200'};
    await configured.route('**/api/exit',route=>{
      assert.deepEqual(route.request().postDataJSON(),{step:'order',wallet,source:sellRow.address});
      return route.fulfill({json:{transaction,evidence:orderEvidence,evidenceHash:hash(orderEvidence),market:null,simulation:orderSimulation}});
    });
    await configured.getByRole('button',{name:'Check holdings'}).click();
    await configured.getByRole('button',{name:/Test row 1/}).click();
    await configured.getByRole('button',{name:'Check the last bid',exact:true}).click();
    const signing=configured.getByRole('region',{name:'Mainnet sale review'});
    await signing.getByText('Burning was estimated to return more.',{exact:true}).waitFor();
    await signing.getByText('0.0000012 SOL ahead of selling.',{exact:true}).waitFor();
    await signing.getByText('The unsigned simulation passed. No sale has been made.',{exact:true}).waitFor();
    assert.equal(await signing.getByText('Quoted proceeds',{exact:true}).isVisible(),false);
    await signing.getByText('Show exact figures and comparison details').click();
    await signing.getByText('Quoted proceeds',{exact:true}).waitFor();
    assert.equal(await configured.evaluate(()=>window.lastBidSignCalls),0);
    // The explanation comes first: both sides, the deposit once, and the market reason. Nothing signable is offered yet.
    for(const text of ['If you burn','If you sell','Account deposit, back either way','What the market showed'])await signing.getByText(text,{exact:true}).first().waitFor();
    assert.equal(await signing.getByRole('button',{name:/Sell anyway|Continue to wallet/}).count(),0,'no signing step before the review');
    const reviewButton=signing.getByRole('button',{name:'Review sale',exact:true});
    assert.equal(await reviewButton.count(),1);
    assert.equal(await reviewButton.getAttribute('class'),'secondary','a burn verdict is a quiet button');
    await reviewButton.click();
    const sellAnyway=signing.getByRole('button',{name:'Sell anyway',exact:true});
    assert.equal(await sellAnyway.count(),1,'a burn verdict requires an explicit override');
    assert.equal(await sellAnyway.getAttribute('class'),'secondary');
    await signing.getByText('Two wallet approvals follow.',{exact:true}).waitFor();
    assert.equal(await signing.getByRole('button',{name:/Sell in wallet/}).count(),0);
    await signing.getByRole('button',{name:'Back',exact:true}).click();
    for(const [feesComplete,simulation,minimum,reason] of [
      [false,{status:'passed',solChangeLamports:'34000'},'30000',/Fees are incomplete/],
      [true,{status:'passed',solChangeLamports:null},'30000',/did not report.*SOL change/],
      [true,{status:'passed',solChangeLamports:'34000'},'5000',/The final price could change the answer/],
      [true,{status:'failed',solChangeLamports:null},'30000',/This sale failed simulation/],
    ]){
      await signing.getByRole('button',{name:'Leave it alone'}).click();
      orderEvidence={...evidence,quote:{...quote,feesComplete,minOutLamports:minimum}};
      orderSimulation=simulation;
      await configured.getByRole('button',{name:'Check the last bid',exact:true}).click();
      await signing.getByText(reason).waitFor();
      assert.equal(await signing.getByRole('button',{name:/Sell in wallet/}).count(),0);
      if(simulation.status==='failed'){
        assert.equal(await reviewButton.count(),0);
        assert.equal(await signing.getByRole('button',{name:'Sale unavailable'}).isDisabled(),true);
        await signing.getByText(/cannot be approved as a normal sale/).waitFor();
      }else{
        assert.equal(await reviewButton.getAttribute('class'),'secondary');
        assert.equal(await reviewButton.isEnabled(),true);
        await reviewButton.click();
        assert.equal(await sellAnyway.getAttribute('class'),'secondary');
        assert.equal(await sellAnyway.isEnabled(),true);
        await signing.getByRole('button',{name:'Back',exact:true}).click();
      }
    }
    assert.equal(await configured.evaluate(()=>window.lastBidSignCalls),0);
    // A previous receipt still inside its validity window must not be signed or submitted again.
    const swapSignature='3'.repeat(64),receiptSignature='4'.repeat(64);
    let receiptStatus=null;
    await configured.route('**/api/rpc',route=>{
      const {id,method,params}=route.request().postDataJSON();
      const landed={slot:100,confirmations:1,err:null,confirmationStatus:'confirmed'};
      assert.ok(method==='getSignatureStatuses'||method==='isBlockhashValid',method);
      if(method==='isBlockhashValid')assert.equal(params[0],holdings[0]);
      const value=method==='isBlockhashValid'?true:params[0].map(sig=>sig===swapSignature?landed:sig===receiptSignature?receiptStatus:null);
      return route.fulfill({json:{jsonrpc:'2.0',id,result:{context:{slot:101},value}}});
    });
    await configured.evaluate(record=>localStorage.setItem('last-bid:unfinished-exit',JSON.stringify(record)),{
      wallet,row:sellRow,order:{evidence,evidenceHash:hash(evidence),transaction,market:null},swapSignature,
      receiptSignature,receiptBlockhash:holdings[0],closeStatus:'closed-by-swap',
    });
    await configured.route('**/api/receipt?*',route=>route.fulfill({status:202,json:{status:'pending'}}));
    await configured.reload({waitUntil:'networkidle'});
    await configured.locator('.hero-actions').getByRole('button',{name:/Connect wallet|Check my wallet/}).click();
    await configured.locator('.wallet-panel').getByRole('button',{name:'Phantom',exact:true}).click();
    const checkReceipt=signing.getByRole('button',{name:'Check receipt status'});
    await checkReceipt.waitFor({timeout:5000});
    assert.equal(await signing.getByText('Token account closed by the swap.',{exact:false}).count(),0);
    await checkReceipt.click();
    await signing.getByText('Receipt confirmation is still pending. Check again shortly.',{exact:true}).waitFor();
    receiptStatus={slot:101,confirmations:1,err:null,confirmationStatus:'confirmed'};
    await checkReceipt.click();
    await signing.getByText('Receipt confirmed',{exact:false}).waitFor();
    assert.equal(await configured.evaluate(()=>window.lastBidSignCalls),0);
    assert.equal(await configured.evaluate(()=>localStorage.length),0);
    await configured.close();
    const standard=await newPage({viewport:{width:1440,height:950}});
    await standard.addInitScript(wallet=>{
      const chain='solana:devnet';
      const account={address:wallet,publicKey:new Uint8Array(32),chains:[chain],features:['solana:signTransaction']};
      let active=[];
      window.standardRequests=0;window.signRequests=0;
      const provider={name:'Backpack',version:'1.0.0',icon:'data:image/svg+xml;base64,',chains:[chain],get accounts(){return active;},
        features:{
          'standard:connect':{connect:async()=>{window.standardRequests++;return {accounts:active=[account]};}},
          'standard:events':{on:()=>()=>{}},
          'solana:signTransaction':{supportedTransactionVersions:['legacy'],signTransaction:async()=>{window.signRequests++;throw Error('test must not sign');}}
        }};
      window.addEventListener('wallet-standard:app-ready',event=>event.detail.register(provider));
    },wallet);
    await standard.route('**/api/sell-tx',route=>route.fulfill({json:{clusters:{devnet:{enabled:true},'mainnet-beta':{enabled:false}},maxAssets:4}}));
    await standard.route('**/api/devnet?*',route=>route.fulfill({json:{wallet,mode:'devnet',rows:[],notes:['Mocked devnet wallet fixture.']}}));
    await standard.goto(base+'/check',{waitUntil:'networkidle'});
    await standard.locator('.hero-actions').getByRole('button',{name:/Connect wallet|Check my wallet/}).click();
    await standard.getByText('Developer',{exact:true}).click();
    await standard.getByRole('button',{name:'Devnet',exact:true}).click();
    await standard.route('**/api/vault?*',route=>route.fulfill({status:503,json:{error:'This vault could not be read.'}}));
    await standard.getByRole('button',{name:'Read vault'}).click();
    await standard.getByText('This vault could not be read.').waitFor();
    await standard.getByRole('button',{name:'Backpack',exact:true}).click();
    await standard.getByText('Mocked devnet wallet fixture.').waitFor();
    assert.deepEqual(await standard.evaluate(()=>[window.standardRequests,window.signRequests]),[1,0]);
    await standard.close();
    const mobile=await newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
    await mobile.goto(base,{waitUntil:'networkidle'});
    if(output)await mobile.screenshot({path:join(output,'mobile.png'),fullPage:true});
    assert.equal(await mobile.evaluate(()=>document.documentElement.scrollWidth===window.innerWidth),true);
    await mobile.route('**/api/sell-tx',enabledDevnet);
    await mobile.getByRole('navigation',{name:'Pages'}).getByRole('link',{name:'Check',exact:true}).click();
    await mobile.locator('.hero-actions').getByRole('button',{name:/Connect wallet|Check my wallet/}).click();
    await mobile.getByText('Developer',{exact:true}).click();
    await mobile.getByRole('button',{name:'Synthetic portfolio'}).click();
    await mobile.getByRole('button',{name:/Rust Club/}).click();
    assert.equal(await mobile.getByText('No route returned',{exact:true}).isVisible(),true);
    // Cold entry: a fresh context lands on the fee question with no wallet, storage or API calls.
    const cold=await newContext({viewport:{width:1280,height:900}});
    const entry=await cold.newPage(),coldApis=[];
    entry.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/'))coldApis.push(r.url())});
    await entry.goto(base+'/how-it-works',{waitUntil:'networkidle'});
    await entry.getByRole('heading',{name:'Would this bid cover the fees?'}).waitFor();
    for(const t of ['Recorded 10–11 Dec · unsigned','Selling was estimated to return more.','0.000041544 SOL ahead of burning.','Burning was estimated to return more.','0.000006663 SOL ahead of selling.','This sale failed simulation.'])
      assert.equal(await entry.getByText(t,{exact:true}).isVisible(),true,t);
    const firstCase=entry.locator('.recorded-case').first();
    assert.equal(await firstCase.getByText('Recorded purchase cost').isVisible(),false);
    await firstCase.getByText('Show comparison details').focus();await entry.keyboard.press('Enter');
    await firstCase.getByText('Recorded purchase cost').waitFor();
    await firstCase.getByText('Show comparison details').click();
    const [first,second]=await entry.locator('.recorded-pair .recorded-case').evaluateAll(els=>els.map(e=>e.getBoundingClientRect().toJSON()));
    assert.ok(Math.abs(first.top-second.top)<2&&second.left>first.right,'pair side by side on desktop');
    assert.match(await entry.locator('.recorded-case').nth(2).innerText(),/WarHound/);
    // First screen: the product line, the address form and the real example, all without a wallet or an API call.
    await entry.getByRole('navigation',{name:'Pages'}).getByRole('link',{name:'Check a wallet'}).click();
    await entry.getByRole('heading',{level:1,name:'Check a wallet before you burn anything.'}).waitFor();
    const input=entry.getByLabel('Public wallet address'),checkButton=entry.getByRole('button',{name:'Check',exact:true});
    const inBox=await input.boundingBox(),buttonBox=await checkButton.boundingBox();
    assert.ok(inBox.y+inBox.height<900&&buttonBox.y+buttonBox.height<900,'the address form is inside the first viewport');
    assert.equal(await entry.getByText('No connection or signature needed.',{exact:true}).isVisible(),true);
    assert.equal(await entry.getByRole('link',{name:'CoinGecko API'}).first().isVisible(),true);
    await entry.getByText(/Where do I find my wallet address/).focus();await entry.keyboard.press('Enter');
    await entry.getByText(/Never paste a seed phrase/).waitFor();
    assert.equal(await entry.getByRole('navigation',{name:'Pages'}).getByRole('link',{name:'Receipts'}).getAttribute('href'),'/receipts');
    await entry.getByRole('button',{name:/Try a real example/}).focus();await entry.keyboard.press('Enter');
    const exampleHeading=entry.getByRole('heading',{name:'Same market signals, different decisions'});
    await exampleHeading.and(entry.locator(':focus')).waitFor();
    const example=entry.locator('#example');
    const dot='\u00b7';
    const chips=example.getByRole('group',{name:'What should we check?'});
    const all=chips.getByRole('button',{name:'All with a buyer '+dot+' 7',exact:true});
    assert.equal(await example.locator('.result-row').count(),2);
    assert.equal(await chips.isVisible(),false);
    await example.locator('.result-body > details.verdict-details > summary').click();
    await all.focus();await entry.keyboard.press('Enter');
    await example.getByRole('heading',{name:'4 balances were worth a second look.'}).waitFor();
    for(const text of ['Selling them was estimated to return about $0.66 more than burning.','0.011497297 SOL','7 checked · 0 uncertain · 3 where selling wasn\'t ahead · Nothing sold','The one to look at first','Selling could earn you $0.58 more than burning.','87.6% of the estimated total.','Also worth checking','earn you $0.05','earn you $0.03','earn you $0.01','3 results where selling wasn\'t ahead','Why this result?'])
      await example.getByText(text,{exact:false}).first().waitFor();
    assert.match(await example.innerText(),/Recorded check · 13 December 2026 · 8 of 6,280 accounts loaded · Unsigned/i);
    assert.match(await example.innerText(),/recording from 13 December 2026, not a live check/);
    assert.match(await example.innerText(),/measured 14 Dec 2026\.\s+This wallet holds 9\.54934083 SOL[^\n]*in token-account deposits\. 4\.685379555 SOL/);
    const firstResult=example.locator('.result-row').first();
    assert.equal(await firstResult.getByText(/Keep it and reclaim/).isVisible(),false);
    await firstResult.getByText('Why this result?').click();
    assert.match(await firstResult.innerText(),/Keep it and reclaim the surplus: 0\.00074649 SOL before fees\. Burn and close returns the full 0\.00151384 SOL/);
    assert.equal(await example.getByRole('button',{name:reclaimAction}).count(),0);
    assert.equal(await example.getByText('Sell this balance').count(),0,'a recording cannot start a sale');
    assert.equal(await example.getByText(recordedWalletFull,{exact:false}).count(),0,'the wallet shows only in shortened form');
    assert.equal(await entry.getByText(recordedWalletFull,{exact:false}).count(),0);
    assert.equal(await example.getByText("Couldn't find a buyer",{exact:true}).count(),0);
    const show=example.locator('.result-more > summary');
    assert.equal(await show.count(),1,'only the not-ahead results are behind a disclosure');
    for(let k=0;k<1;k++){await show.nth(k).focus();await entry.keyboard.press('Enter');}
    assert.equal(await example.locator('h3[id]').count(),1);
    await example.getByText(/less than burning\./).first().waitFor();
    assert.equal(await example.getByText(/worthless|fill-dependent/i).count(),0);
    assert.deepEqual(coldApis,[],'the example starts no network request');
    // Market questions on the recorded rows only: chips come from the stored evidence, and the threshold uses the stored rate.
    for(const label of ['All with a buyer '+dot+' 7','No reported price '+dot+' 7','Small markets (under $500 in pools) '+dot+' 2'])await chips.getByRole('button',{name:label,exact:true}).waitFor();
    assert.equal(await chips.getByRole('button',{name:/Price differs|Previously bought/}).count(),0,'a question with no evidence is not offered');
    await chips.getByRole('button',{name:'Small markets (under $500 in pools) '+dot+' 2',exact:true}).click();
    await exampleHeading.waitFor();
    for(const detail of await example.locator('.result-row details').all())if(!await detail.evaluate(el=>el.open))await detail.locator('summary').click();
    await example.getByText('0.000807865 SOL',{exact:false}).first().waitFor();
    await example.getByText('CoinGecko showed under $500 in pools.',{exact:false}).first().waitFor();
    assert.equal(await example.getByText('UpsidedownAnsem').count(),0,'the small-market question leaves out the larger balance');
    const personalMinimum=example.getByRole('group',{name:'Personal minimum'});
    await personalMinimum.getByRole('button',{name:'$0.10',exact:true}).click();
    const stockcat=example.locator('.result-row').filter({hasText:'Stockcat'});
    await stockcat.getByText('Below your $0.10 minimum',{exact:true}).waitFor();
    assert.match(await stockcat.innerText(),/\+0\.000807865 SOL/);
    await example.locator('.result-row').filter({hasText:'people out of resources'}).waitFor();
    assert.equal(await example.locator('.result-sol').count(),0,'the filtered total excludes Stockcat');
    await personalMinimum.getByRole('button',{name:'Any',exact:true}).click();
    await chips.getByRole('button',{name:'No reported price '+dot+' 7',exact:true}).click();
    await example.getByRole('heading',{name:'Of 7 balances with no reported price, 4 were worth a second look.'}).waitFor();
    await all.click();
    await example.getByRole('heading',{name:'4 balances were worth a second look.'}).waitFor();
    const minimum=example.getByRole('group',{name:'Only show differences of at least:'});
    await minimum.getByRole('button',{name:'$0.50',exact:true}).click();
    await example.getByRole('heading',{name:'1 balance was worth a second look at your $0.50 minimum.'}).waitFor();
    await example.getByText('3 clear results are hidden.',{exact:false}).waitFor();
    assert.equal(await example.getByText('3 results where selling wasn\'t ahead').count(),1,'groups other than clear sells are not filtered');
    await minimum.getByRole('button',{name:'Any',exact:true}).click();
    await example.getByRole('heading',{name:'4 balances were worth a second look.'}).waitFor();
    assert.equal(await example.getByText('Sell this balance').count(),0,'a recording still cannot start a sale');
    assert.deepEqual(coldApis,[],'choosing a question or a minimum starts no network request');
    await entry.getByRole('button',{name:'Close example'}).click();
    assert.equal(await entry.locator('#example').count(),0);
    assert.deepEqual(coldApis,[]);    assert.equal(coldApis.length,0);
    // Keyboard: the main actions are reachable with Tab alone and work with Enter.
    const reached=new Set();
    for(let i=0;i<80;i++){await entry.keyboard.press('Tab');reached.add(await entry.evaluate(()=>(document.activeElement?.textContent||'').trim()));}
    for(const name of ['Receipts','Connect wallet','Check','Where do I find','Try a real example'])assert.ok([...reached].some(t=>t.startsWith(name)),'Tab reaches '+name);
    await cold.close();
    // 375px, Live scan, wallet-free preview: no horizontal scroll, the pair stacks, provider failure and refusal are labeled.
    const phone=await newPage({viewport:{width:375,height:812},isMobile:true,hasTouch:true,deviceScaleFactor:1});
    const phoneErrors=[];phone.on('pageerror',e=>phoneErrors.push(String(e)));
    await phone.goto(base,{waitUntil:'networkidle'});
    const fits=()=>phone.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth);
    assert.equal(await fits(),true,'375px landing');
    await phone.getByRole('navigation',{name:'Pages'}).getByRole('link',{name:'How it works'}).click();
    const pair=phone.locator('.recorded-pair .recorded-case');
    await pair.nth(1).waitFor();
    const [top,bottom]=await pair.evaluateAll(els=>els.map(e=>e.getBoundingClientRect().toJSON()));
    assert.ok(bottom.top>=top.bottom,'pair stacks on a phone');
    await phone.getByRole('navigation',{name:'Pages'}).getByRole('link',{name:'Check',exact:true}).click();
    await phone.getByLabel('Public wallet address').waitFor();
    assert.equal(await phone.locator('.hero-form input').evaluate(el=>parseFloat(getComputedStyle(el).fontSize)>=16),true,'the address input is at least 16px');
    assert.equal(await phone.getByRole('navigation',{name:'Pages'}).getByRole('link',{name:'Check',exact:true}).getAttribute('aria-current'),'page');
    await phone.locator('.hero-help summary').waitFor();
    for(const sel of ['.hero-help summary','.head-nav a[href="/receipts"]'])assert.ok((await phone.locator(sel).first().boundingBox()).height>=44,sel+' is at least 44px tall');
    assert.equal(await phone.evaluate(()=>[...document.querySelectorAll('[id]')].length===new Set([...document.querySelectorAll('[id]')].map(e=>e.id)).size),true,'element ids are unique');
    assert.equal(await phone.locator('.hero-actions').evaluate(el=>Array.from(el.children).every(button=>button.getBoundingClientRect().right<=el.getBoundingClientRect().right)),true,'375px hero actions fit without clipping');
    await phone.route('**/api/reclaim**',reclaimFixture);
    const holder=wallet,account=holdings[1],dustMint=holdings[0];
    await phone.route('**/api/scan?*',route=>route.fulfill({json:{wallet:holder,mode:'mainnet-readonly',notes:[],rows:[{mint:dustMint,address:account,amount:'22782531489555220',decimals:9,status:'market_signal',
      transfer:{kind:'ok'},quote:{kind:'unknown',reason:'Jupiter returned a SOL route, but a fresh CoinGecko SOL/USD conversion is unavailable.',outLamports:'47682'},pools:{kind:'low',observed:[]},trades:{kind:'stale',latest:null},purchase:{kind:'unknown'},costMicros:null,label:'Dust fixture'}]}}));
    const replies=[{status:503,json:{error:'Jupiter did not answer in time.'}},{status:409,json:{error:'No sale route was returned for this full balance.'}},
      {status:200,json:{terms:{schema:'last-bid-exit/1',mode:'mainnet-readonly',wallet:holder,source:account,mint:dustMint,amount:'22782531489555220',
        quote:{at:'2026-12-12T10:21:00.000Z',outLamports:'47682',minOutLamports:null,networkFeeLamports:'5198',feesComplete:false,charges:[{kind:'signature',lamports:'5000',payer:holder},{kind:'priority',lamports:null,payer:null}]},
        accountDepositLamports:'2039280',closeFeeLamports:'5000',burnAlternative:{proceedsLamports:'0',feeLamports:'5000',saleRecord:false}},
        market:{available:false,source:'geckoterminal',url:'https://api.geckoterminal.com/api/v2/networks/solana/tokens/'+dustMint,reason:'Market data did not arrive in time.',at:'2026-12-12T10:21:01.000Z'},
        simulation:{status:'unavailable',reason:'Solana RPC unavailable.',at:'2026-12-12T10:21:01.000Z'}}}];
    // Complete fees and a winning quote, but the simulation failed: never shown as a sale that pays.
    const complete=JSON.parse(JSON.stringify(replies[2].json));
    complete.terms.quote={...complete.terms.quote,minOutLamports:'47205',feesComplete:true,charges:[{kind:'signature',lamports:'5000',payer:holder},{kind:'priority',lamports:'198',payer:holder}]};
    complete.market={available:true,source:'coingecko',url:'https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/'+dustMint,priceUsd:null,reserveUsd:'2.01',volume24hUsd:'0',markMicros:null,bidMicros:'7',at:'2026-12-12T10:21:01.000Z'};
    complete.simulation={status:'failed',reason:'{"InstructionError":[3,{"Custom":6001}]}',logs:['Program log: slippage tolerance exceeded'],at:'2026-12-12T10:21:01.000Z'};
    replies.push({status:200,json:{...complete,market:{...complete.market,symbol:'DUST'}}});
    const previewBodies=[];
    await phone.route('**/api/exit',route=>{previewBodies.push(route.request().postDataJSON());const r=replies.shift();return route.fulfill({status:r.status,json:r.json});});
    await phone.getByLabel('Public wallet address').fill(holder);
    const phoneCheck=phone.getByRole('button',{name:'Check',exact:true}),phoneInput=phone.getByLabel('Public wallet address');
    const [inputBox,formButton]=[await phoneInput.boundingBox(),await phoneCheck.boundingBox()];
    assert.ok(formButton.width>=inputBox.width-2&&formButton.y>inputBox.y,'the Check button is full width on a phone');
    await phoneCheck.click();
    await phone.getByRole('button',{name:/Dust fixture/}).click();
    assert.equal(await phone.locator('.table-columns').getByText('Market status',{exact:true}).isVisible(),true,'cost-free mobile rows retain the status heading');
    assert.equal(await phone.locator('.holding-row .cost').count(),0);
    const check=phone.getByRole('button',{name:'Check the last bid (no wallet)'});
    const panel=phone.getByRole('region',{name:'Live comparison, no wallet'});
    await panel.getByText('Not available',{exact:true}).waitFor();
    await panel.getByText(/Jupiter did not answer in time\./).waitFor();
    await check.click();
    await panel.getByText('Refusal',{exact:true}).waitFor();
    await panel.getByText(/No sale route was returned.*Nothing was quoted for signing\./).waitFor();
    await check.focus();await phone.keyboard.press('Enter');
    await panel.getByText('The difference is unknown.',{exact:true}).waitFor();
    await panel.getByText(/Fees are incomplete, so the better choice is unknown/).waitFor();
    const keep=panel.getByText('Keep it and reclaim the surplus:',{exact:true});
    assert.equal(await keep.isVisible(),false);
    await panel.getByText('Show comparison details').focus();await phone.keyboard.press('Enter');
    for(const label of ['Quote','Simulation','Missing evidence'])await panel.getByText(label,{exact:true}).waitFor();
    await panel.getByText(/Not run: Solana RPC unavailable\./).waitFor();
    await keep.waitFor();
    await panel.getByText(/provisional difference is \+0\.000042484 SOL/).waitFor();
    assert.equal(await panel.getByText(/Selling stays ahead/).count(),0);
    for(const gap of ['Jupiter did not state every fee or who pays it.','Jupiter stated no minimum output.','Simulation unavailable: Solana RPC unavailable.','Market data unavailable: Market data did not arrive in time.'])await panel.getByText(gap,{exact:true}).waitFor();
    assert.equal(await panel.getByRole('button',{name:/sign|approve/i}).count(),0);
    await check.click();
    await panel.getByText('This sale failed simulation.',{exact:true}).waitFor();
    assert.equal(await phone.locator('.holding-row .token-name strong').innerText(),'DUST');
    assert.equal(await phone.locator('.holding-row .token-name small').innerText(),dustMint.slice(0,6)+'\u2026'+dustMint.slice(-5));
    assert.equal(await phone.locator('.pick-list').isVisible(),false);
    await phone.getByText('Choose balances',{exact:true}).click();
    assert.equal(await phone.locator('.pick-list strong').first().innerText(),'DUST');
    if(!await panel.locator('details').getAttribute('open').then(value=>value!==null))await panel.getByText('Show comparison details').click();
    await panel.getByText(/Failed, unsigned/).waitFor();
    await panel.getByText(/The sale failed simulation, so it would not go through as quoted/).waitFor();
    assert.equal(await panel.getByText(/Selling returns more than burning|selling still pays/).count(),0);
    assert.deepEqual(previewBodies.map(b=>[b.step,b.wallet,b.source]),Array(4).fill(['preview',holder,account]));
    await phone.route('**/api/evidence',route=>{
      assert.deepEqual(route.request().postDataJSON(),{wallet:holder,source:account});
      return route.fulfill({json:{evidence:{},hash:'0'.repeat(64),marketComparison:{sourceAccount:account,mint:dustMint,amountRaw:'22782531489555220',decimals:9,
        market:{source:'geckoterminal',url:'https://api.geckoterminal.com/api/v2/networks/solana/tokens/'+dustMint,at:'2026-12-12T10:21:02.000Z',available:true,status:200,priceUsd:null,indexedPoolReservesUsd:'2.01',volume24hUsd:null,lastTradeAt:null},
        bid:{kind:'quoted',source:'jupiter',outLamports:'90000',url:null,at:'2026-12-12T10:21:00.000Z',status:200},solUsd:null,observationGapMs:2000,markUsd:null,bidUsd:null,agreement:'unavailable',relation:null},
        costBasis:{walletEstimate:null,confirmedPurchase:null,remainingLots:null}}});
    });
    await phone.getByRole('button',{name:'Compare the market price and what you paid'}).click();
    await phone.getByText('Comparison unavailable: a mark or a SOL rate is missing.',{exact:true}).waitFor();
    for(const kind of ['Wallet estimate','Confirmed buy','Remaining lots'])await phone.locator('.market-evidence dt',{hasText:kind}).waitFor();
    await phone.getByText(/Holder’s Jupiter bid/).waitFor();
    await phone.locator('.market-evidence').getByText(/0\.000047682 SOL/).waitFor();
    assert.equal(await phone.locator('.market-evidence').getByText(/0\.00009 SOL/).count(),0);
    assert.equal(await phone.evaluate(()=>localStorage.length),0);
    assert.equal(await fits(),true,'375px with the preview open');
    if(output)await phone.screenshot({path:join(output,'mobile-375-preview.png'),fullPage:true});
    await phone.unroute('**/api/scan?*');await phone.unroute('**/api/exit');
    const batchRows=[account,holdings[0],wallet,'7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKjVbZyHmB1F'].map((source,i)=>{
      const row={...readOnlyRow(source,i%2),label:'Batch fixture '+(i+1),quote:i===2?{kind:'no_route'}:{kind:'unknown',outLamports:'47682'}};
      return {...row,marketComparison:{sourceAccount:source,mint:row.mint,amountRaw:row.amount,
        market:{available:true,priceUsd:i===0?null:'1',indexedPoolReservesUsd:'700'},
        markUsd:i===0?null:'2',bidUsd:i===1?'0.50':i===2?null:'2'}};
    });
    await phone.route('**/api/scan?*',route=>route.fulfill({json:{wallet:holder,mode:'mainnet-readonly',notes:[],rows:batchRows}}));
    const batchOrder=[2,0,1,3,0,2],batchStarts=[];
    let releaseSecond,releaseStop;
    const secondReply=new Promise(resolve=>{releaseSecond=resolve;});
    const stoppedReply=new Promise(resolve=>{releaseStop=resolve;});
    await phone.route('**/api/exit',async route=>{
      const request=route.request().postDataJSON(),n=batchStarts.length,i=batchOrder[n],row=batchRows[i];
      batchStarts.push({source:request.source,at:Date.now()});
      assert.deepEqual(request,{step:'preview',wallet:holder,source:row.address});
      if(n===1)await secondReply;
      if(n===5)await stoppedReply;
      if(i===2||n===4)return route.fulfill({status:409,json:{code:'NO_SALE_ROUTE',error:'No sale route was returned for this full balance.'}});
      if(i===3)return route.fulfill({status:429,json:{error:'Try again in a few seconds.'}});
      return route.fulfill({json:{terms:{...complete.terms,source:row.address,mint:row.mint,amount:row.amount},
        market:i?{...complete.market,name:'Verified market name',source:'geckoterminal',priceUsd:'1',reserveUsd:'700',markMicros:'2000000'}:{...complete.market,solUsdMicros:'150000000',solUsdAt:new Date().toISOString()},
        simulation:i?complete.simulation:{...complete.simulation,status:'passed',solChangeLamports:'42484'}}});
    });
    await phoneCheck.click();
    const batch=phone.getByRole('region',{name:'Balances worth checking'});
    const batchButton=batch.getByRole('button',{name:'Check 4 balances'});
    await batch.getByText('Checking 2 of 4 balances…',{exact:true}).waitFor({timeout:5000});
    assert.equal(await batchButton.isVisible(),false);
    await phone.getByText(/1 of 4 balances done/).waitFor();
    for(const line of ['Reading token accounts ✓','Checking market prices and buyers','Comparing the sale with burning'])await phone.getByText(line,{exact:false}).first().waitFor();
    await phone.getByText('Nothing will be signed.',{exact:true}).waitFor();
    assert.equal(await phone.locator('.result').count(),0,'no result is claimed while checks are running');
    releaseSecond();
    await batch.getByText('4 of 4 checks attempted').waitFor();
    await batch.getByText('Choose balances',{exact:true}).click();
    assert.equal(await batch.getByRole('checkbox',{checked:true}).count(),4,'the ranked balances start ticked');
    await batch.getByRole('checkbox').first().uncheck();
    await batch.getByRole('button',{name:'Check 3 balances'}).waitFor();
    await batch.getByRole('checkbox').first().check();
    await batchButton.waitFor();
    const result=phone.locator('.result');
    await result.getByRole('heading',{name:'1 balance was worth a second look.'}).waitFor();
    await result.getByText('Selling it was estimated to return about $0.01 more than burning.',{exact:true}).waitFor();
    await result.getByText('0.000042484 SOL',{exact:false}).first().waitFor();
    await result.getByText('4 checked · 1 uncertain · 2 balances to check again · Nothing sold',{exact:true}).waitFor();
    await result.getByText('Sell this balance',{exact:true}).waitFor();
    // The live batch: a threshold hides only clear sells and keeps the other groups visible, and it never needs a request.
    const liveMinimum=result.getByRole('group',{name:'Only show differences of at least:'});
    assert.equal(await liveMinimum.isVisible(),false);
    await result.locator('.result-body > details.verdict-details > summary').click();
    await liveMinimum.getByRole('button',{name:'$0.10',exact:true}).click();
    await result.getByRole('heading',{name:'No balance met your $0.10 minimum.'}).waitFor();
    await result.getByText('1 clear result is hidden.',{exact:false}).waitFor();
    assert.equal(await result.getByText('Sell this balance',{exact:true}).count(),0);
    await result.getByText('Check unavailable',{exact:true}).waitFor();
    await liveMinimum.getByRole('button',{name:'Any',exact:true}).click();
    await result.getByRole('heading',{name:'1 balance was worth a second look.'}).waitFor();
    const uncertain=result.getByText('Check unavailable',{exact:true});
    await uncertain.waitFor({state:'hidden'});
    await result.getByText('Show',{exact:true}).click();
    await uncertain.waitFor();
    for(const detail of await result.locator('.result-row details').all())if(!await detail.evaluate(el=>el.open))await detail.locator('summary').click();
    await result.getByText('We could not find a buyer for your full balance.',{exact:false}).waitFor();
    await result.getByText('The quoted sale failed simulation.',{exact:false}).waitFor();
    await phone.getByText('Every check, one by one').click();
    await phone.locator('.batch-details').getByText('Verified market name',{exact:true}).first().waitFor();
    await phone.getByText(/2 apparently valuable balances cannot sell now/).waitFor();
    await phone.getByText(/1 balance could not be checked/).waitFor();
    assert.deepEqual(batchStarts.map(x=>x.source),batchOrder.slice(0,4).map(i=>batchRows[i].address));
    assert.ok(batchStarts[1].at-batchStarts[0].at<4000,'the next ranked check does not wait for the old four-second cooldown');
    assert.equal(await fits(),true,'375px with batch summary');
    if(output)await phone.screenshot({path:join(output,'mobile-375-batch.png'),fullPage:true});
    await phone.getByRole('button',{name:/Batch fixture 1/}).click();
    await panel.getByText('0.000042484 SOL ahead of burning (about $0.0064).',{exact:true}).waitFor();
    assert.equal(batchStarts.length,4,'opening a batch holding reuses the check');
    assert.equal(await phone.getByText('Transfer check passed',{exact:false}).isVisible(),false);
    await phone.getByText('Technical scan evidence',{exact:true}).click();
    await phone.getByText(/Transfer check passed/).waitFor();
    await check.click();
    await panel.getByText('This balance could not be checked.',{exact:true}).waitFor();
    await phone.getByRole('heading',{name:'No balance showed a clear benefit from selling.'}).waitFor();
    await batchButton.click();
    await batch.getByRole('button',{name:'Stop',exact:true}).click();
    releaseStop();
    await batch.getByText(/Checks stopped/).waitFor();
    assert.equal(batchStarts.length,6,'stopping lets the current request finish without starting another');
    // Market questions before a check: each one changes which balances are ticked, why, and in what order.
    const dotMark='\u00b7',questions=batch.getByRole('group',{name:'What should we check?'});
    for(const label of ['All worth a look '+dotMark+' 4','No reported price '+dotMark+' 1','Price differs from offer '+dotMark+' 1'])await questions.getByRole('button',{name:label,exact:true}).waitFor();
    await questions.getByRole('button',{name:'No reported price '+dotMark+' 1',exact:true}).click();
    await batch.getByRole('button',{name:'Check 1 balance',exact:true}).waitFor();
    assert.equal(await batch.getByRole('checkbox').count(),1);
    await batch.getByText('The token has a record but no reported price.',{exact:false}).waitFor();
    await questions.getByRole('button',{name:'Price differs from offer '+dotMark+' 1',exact:true}).click();
    await batch.getByText('The bid is at least double or at most half the market estimate.',{exact:false}).waitFor();
    assert.equal(await batch.getByText('The token has a record but no reported price.',{exact:false}).count(),0);
    await questions.getByRole('button',{name:'All worth a look '+dotMark+' 4',exact:true}).click();
    await batch.getByRole('button',{name:'Check 4 balances',exact:true}).waitFor();
    assert.equal(batchStarts.length,6,'choosing a question starts no check');
    // Purchase discovery is a separate read. Its rows join the question list; no account is called purchased without reconciliation.
    const extraAccount='ExtraAccount1111111111111111111111111111111',discoverUrls=[];
    const extra={...batchRows[3],address:extraAccount,label:'Discovered fixture',purchase:{kind:'unknown'},marketComparison:{...batchRows[3].marketComparison,sourceAccount:extraAccount}};
    await phone.unroute('**/api/scan?*');
    await phone.route('**/api/scan?*',route=>{
      const url=new URL(route.request().url());discoverUrls.push(url.search);
      return route.fulfill({json:{wallet:holder,mode:'mainnet-readonly',notes:[],rows:[extra],tokenAccounts:6280,nextCursor:null,complete:false,
        discovery:{kind:'purchased',windowDays:90,accountsTotal:6280,accountsMatched:1,accountsReturned:1,historyComplete:true,unavailable:null,reconciledAccounts:[],
          purchasedMints:[{mint:batchRows[3].mint,latestAt:'2026-12-10T00:00:00Z',trades:1}]}}});
    });
    await questions.getByRole('button',{name:'Previously bought '+dotMark+' 3',exact:true}).waitFor();
    await batch.getByRole('button',{name:'Look for tokens you bought before'}).click();
    await batch.getByText(/No account's purchase was confirmed/).waitFor();
    assert.equal(discoverUrls.length,1);
    assert.equal(new URLSearchParams(discoverUrls[0]).get('discover'),'purchased');
    assert.equal(new URLSearchParams(discoverUrls[0]).has('cursor'),false,'discovery never uses the page cursor');
    await batch.getByText(/not at every account in the wallet/).waitFor();
    await batch.getByRole('button',{name:'Previously bought '+dotMark+' 4',exact:true}).waitFor();
    assert.equal(await batch.getByRole('checkbox',{checked:true}).count(),4);
    await batch.getByText("This account's purchase is not confirmed.",{exact:false}).first().waitFor();
    await batch.getByText('A purchase into this exact account was confirmed.',{exact:false}).first().waitFor();
    assert.equal(await batch.getByText(/not confirmed/).count(),1,'only the discovered account carries the unconfirmed wording');
    await batch.getByRole('button',{name:'Check 4 balances',exact:true}).waitFor();
    assert.equal(batchStarts.length,6,'discovery starts no check');
    await phone.unroute('**/api/scan?*');await phone.unroute('**/api/exit');
    const many=Array.from({length:10},(_,i)=>({...readOnlyRow('Account'+i,0),quote:{kind:'dust',outLamports:'47682'}}));
    const requested=[];
    await phone.route('**/api/scan?*',route=>route.fulfill({json:{wallet:holder,mode:'mainnet-readonly',notes:[],rows:[readOnlyRow('Skipped',0),...many]}}));
    await phone.route('**/api/exit',route=>{
      const body=route.request().postDataJSON();
      assert.equal(body.step,'preview');
      requested.push(body.source);
      return route.fulfill({status:requested.length===10?429:409,json:{code:'NO_SALE_ROUTE'}});
    });
    await phoneCheck.click();
    await batch.getByText('8 of 8 checks attempted',{exact:true}).waitFor();
    assert.deepEqual(requested,many.slice(0,8).map(row=>row.address));
    await phoneCheck.click();
    await batch.getByText(/Checks stopped\. 2 of 8 checks attempted/).waitFor();
    assert.equal(requested.length,10,'a rate limit stops automatic checks immediately');
    assert.deepEqual(phoneErrors,[]);
    await phone.close();
    // The full fixture journey: result, review, wallet checks, explanation, review panel, cancel, reload, receipt, share card and a wallet-free receipt lookup.
    // A mock Wallet Standard wallet rejects every signature. No key signs anything and no mainnet request is made.
    const journeyRuns=[];
    const journey=async(width,height,mobile)=>{
      const {Transaction,TransactionInstruction}=require('@solana/web3.js');
      const holder=wallet,account=holdings[0],jmint=holdings[1],otherWallet=holdings[1];
      const nowIso=new Date().toISOString(),stamp='2026-12-13T10:00:00.000Z';
      const swapSig='3'.repeat(64),receiptSig='4'.repeat(64);
      const ctx=await newContext({viewport:{width,height},isMobile:mobile,hasTouch:mobile,acceptDownloads:true});
      const exitBodies=[],scanUrls=[],unexpected=[];
      const state={scanAmount:'1250',orderVariant:'changed',receiptStatus:null,receiptRecord:true,record:null};
      await ctx.addInitScript(({address,bytes})=>{
        window.walletIdentity={address,bytes};window.signs={sale:0,receipt:0};window.connects=0;
        const reject=()=>{const e=new Error('User rejected the request.');e.code=4001;throw e;};
        const make=()=>{
          const {address,bytes}=window.walletIdentity;
          return {address,publicKey:new Uint8Array(bytes),chains:['solana:mainnet'],features:['solana:signTransaction']};
        };
        let active=[];
        const provider={name:'Phantom',version:'1.0.0',icon:'data:image/svg+xml;base64,',chains:['solana:mainnet'],get accounts(){return active;},
          features:{
            'standard:connect':{connect:async()=>{window.connects++;return {accounts:active=[make()]};}},
            'standard:disconnect':{disconnect:async()=>{active=[];}},
            'standard:events':{on:()=>()=>{}},
            'solana:signTransaction':{supportedTransactionVersions:['legacy',0],signTransaction:async(...inputs)=>{
              const t=inputs[0].transaction;const m=window.memoProgram;const hasMemo=t.some((_,i)=>m.every((b,j)=>t[i+j]===b));window.signs[hasMemo?'receipt':'sale']++;return reject();}}
          }};
        window.addEventListener('wallet-standard:app-ready',event=>event.detail.register(provider));
      },{address:holder,bytes:Array.from(new PublicKey(holder).toBytes())});
      await ctx.addInitScript(memo=>{window.memoProgram=memo;},Array.from(new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr').toBytes()));
      const payer=new PublicKey(holder);
      const swapTx=Buffer.from(new VersionedTransaction(new TransactionMessage({payerKey:payer,recentBlockhash:holdings[0],instructions:[SystemProgram.transfer({fromPubkey:payer,toPubkey:new PublicKey(holdings[1]),lamports:1})]}).compileToV0Message()).serialize()).toString('base64');
      const terms={schema:'last-bid-exit/1',mode:'mainnet-readonly',wallet:holder,source:account,mint:jmint,amount:'1250',
        quote:{messageHash:require('node:crypto').createHash('sha256').update(VersionedTransaction.deserialize(Buffer.from(swapTx,'base64')).message.serialize()).digest('hex'),at:nowIso,outLamports:'40000',minOutLamports:'30000',networkFeeLamports:'6000',feesComplete:true,charges:[{kind:'signature',lamports:'5000',payer:holder},{kind:'priority',lamports:'1000',payer:holder}]},
        accountDepositLamports:'2039280',closeFeeLamports:'5000',burnAlternative:{proceedsLamports:'0',feeLamports:'5000',saleRecord:false}};
      const market={available:true,source:'coingecko',url:'https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/'+jmint,priceUsd:null,reserveUsd:'2.01',volume24hUsd:'0',markMicros:null,bidMicros:'7',at:nowIso,solUsdMicros:'150000000',solUsdAt:nowIso};
      const changedTx=VersionedTransaction.deserialize(Buffer.from(swapTx,'base64'));
      changedTx.message.recentBlockhash=holdings[1];
      const changedTerms={...terms,quote:{...terms.quote,outLamports:'30000',minOutLamports:'25000',
        messageHash:require('node:crypto').createHash('sha256').update(changedTx.message.serialize()).digest('hex')}};
      const row=amount=>({mint:jmint,address:account,amount,decimals:2,status:'market_signal',transfer:{kind:'ok'},quote:{kind:'unknown',outLamports:'40000'},pools:{kind:'low',observed:[]},trades:{kind:'stale',latest:null},purchase:{kind:'unknown'},costMicros:null,label:'Journey fixture'});
      const closedRecord=()=>({kind:'jupiter-exit',cluster:'mainnet-beta',signature:receiptSig,swapSignature:swapSig,wallet:holder,source:account,mint:jmint,amount:'1250',evidenceHash:hash(terms),evidence:terms,evidenceState:'matched',
        closeStatus:'closed-by-swap',closeDestination:holder,swap:{feeLamports:'5029',solChangeLamports:'2074251',sourceDepositLamports:terms.accountDepositLamports,proceedsLamports:'40000',otherRefundLamports:'0',otherRefundPump:false,otherDepositLamports:'0',at:stamp},
        close:{feeLamports:'5000',solChangeLamports:'-5000',at:stamp},netSolChangeLamports:'2069251'});
      await ctx.route('**/api/reclaim**',reclaimFixture);
      await ctx.route('**/api/scan?*',route=>{
        const url=new URL(route.request().url());scanUrls.push(url.search);
        return route.fulfill({json:{wallet:url.searchParams.get('wallet'),mode:'mainnet-readonly',notes:[],rows:[row(state.scanAmount)]}});
      });
      await ctx.route('**/api/sell-tx',route=>route.fulfill({json:{clusters:{devnet:{enabled:false},'mainnet-beta':{enabled:true}},maxAssets:4}}));
      await ctx.route('**/api/exit',route=>{
        const body=route.request().postDataJSON();exitBodies.push(body);
        if(body.step==='preview')return route.fulfill({json:{terms,market,simulation:{status:'passed',solChangeLamports:'34000',at:nowIso}}});
        if(body.step==='order'){
          const changed=state.orderVariant==='changed',evidence=changed?changedTerms:terms;
          const transaction=changed?Buffer.from(changedTx.serialize()).toString('base64'):swapTx;
          return route.fulfill({json:{transaction,evidence,evidenceHash:hash(evidence),market,simulation:{status:'passed',solChangeLamports:changed?'24000':'34000',at:nowIso}}});
        }
        if(body.step==='receipt'){
          const memo=new TransactionInstruction({programId:new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'),data:Buffer.from('last-bid:exit:v2:'+hash(terms)+':'+swapSig+':'+account),keys:[{pubkey:payer,isSigner:true,isWritable:false}]});
          const tx=new VersionedTransaction(new TransactionMessage({payerKey:payer,recentBlockhash:holdings[0],instructions:[memo]}).compileToV0Message());
          return route.fulfill({json:{base64:Buffer.from(tx.serialize()).toString('base64'),evidenceHash:hash(terms)}});
        }
        unexpected.push(body.step);return route.fulfill({status:400,json:{error:'unexpected step'}});
      });
      await ctx.route('**/api/rpc',route=>{
        const {id,method,params}=route.request().postDataJSON();
        const landed={slot:100,confirmations:1,err:null,confirmationStatus:'confirmed'};
        let result;
        if(method==='getSignatureStatuses')result={context:{slot:101},value:params[0].map(s=>s===swapSig?landed:s===receiptSig?state.receiptStatus:null)};
        else if(method==='isBlockhashValid')result={context:{slot:101},value:params[0]===holdings[0]};
        else if(method==='getFeeForMessage')result={context:{slot:101},value:Number(terms.quote.networkFeeLamports)};
        else if(method==='simulateTransaction')result={context:{slot:101},value:{err:null,logs:[],accounts:null,unitsConsumed:1}};
        else{unexpected.push('rpc:'+method);return route.fulfill({json:{jsonrpc:'2.0',id,error:{code:-32601,message:'not mocked'}}});}
        return route.fulfill({json:{jsonrpc:'2.0',id,result}});
      });
      await ctx.route('**/api/receipt?*',route=>{
        const q=new URL(route.request().url()).searchParams;
        if(q.get('signature')!==receiptSig||!state.receiptRecord)return route.fulfill({status:202,json:{status:'pending'}});
        return route.fulfill({json:closedRecord()});
      });
      const open=async()=>{
        const p=await ctx.newPage();
        p.on('pageerror',e=>errors.push(String(e)));
        p.on('console',m=>{if(m.type()==='error')errors.push('console error: '+m.text());});
        await p.goto(base+'/check',{waitUntil:'networkidle'});
        return p;
      };
      const fitsIn=p=>p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth);
      const setWallet=(p,address)=>p.evaluate(({address,bytes})=>{window.walletIdentity={address,bytes};},{address,bytes:Array.from(new PublicKey(address).toBytes())});
      const signs=p=>p.evaluate(()=>window.signs);
      const noAddress=text=>assert.doesNotMatch(text,/[1-9A-HJ-NP-Za-km-z]{32,}/,'no address, token account or signature in: '+text);
      const label='at '+width+'px: ';

      // 1. A read-only result, then a card made only on request.
      const page=await open();
      await page.getByLabel('Public wallet address').fill(holder);
      await page.getByRole('button',{name:'Check',exact:true}).click();
      const result=page.locator('.result');
      await result.getByRole('heading',{name:'1 balance was worth a second look.'}).waitFor();
      assert.equal(await result.locator('img.share-preview').count(),0,label+'no card is drawn before the user asks');
      await result.getByText('Make a result card',{exact:true}).click();
      await result.getByRole('button',{name:'Create image'}).click();
      const preview=result.locator('img.share-preview');
      await preview.waitFor();
      const alt=await preview.getAttribute('alt');
      for(const t of ['Powered by CoinGecko API','No sale made','1 showed a clear benefit from selling','LAST BID'])assert.ok(alt.includes(t),label+'card says '+t+': '+alt);
      noAddress(alt);
      assert.equal((await preview.evaluate(img=>img.naturalWidth)),1200,label+'a real 1200 px image was drawn in the browser');
      const [cardDownload]=await Promise.all([page.waitForEvent('download'),result.getByRole('link',{name:'Download image'}).click()]);
      assert.equal(cardDownload.suggestedFilename(),'last-bid-result.png');
      assert.equal(await fitsIn(page),true,label+'result and card fit');

      // 2. "Sell this balance" carries the account into the flow and moves nothing before a wallet is connected.
      const ordersBefore=exitBodies.filter(b=>b.step!=='preview').length;
      await result.getByRole('button',{name:'Sell this balance'}).click();
      await page.getByText(/You can stop here: nothing has moved and nothing is signed\./).waitFor();
      const banner=page.getByRole('region',{name:'Your earlier check'});
      await banner.getByText('Selling was estimated to return more.',{exact:false}).waitFor();
      assert.equal(exitBodies.filter(b=>b.step!=='preview').length,ordersBefore,label+'no order was requested before connecting');
      assert.deepEqual(await signs(page),{sale:0,receipt:0});
      await banner.getByRole('button',{name:'Leave it alone'}).click();
      await page.locator('.result').getByRole('heading',{name:'1 balance was worth a second look.'}).waitFor();
      await page.getByText('Nothing was sold and nothing was signed. Your earlier check is unchanged.').waitFor();
      await page.locator('.result').getByRole('button',{name:'Sell this balance'}).click();

      // 3. A changed balance stops the flow and keeps the earlier result on screen.
      state.scanAmount='1251';
      await page.getByRole('button',{name:'Phantom',exact:true}).click();
      await page.getByText(/The balance in this account changed since it was checked \(12\.5 became 12\.51\)/).waitFor();
      await banner.waitFor();
      assert.equal(exitBodies.filter(b=>b.step==='order').length,0,label+'a changed amount asks for no order');
      assert.equal(await page.getByRole('region',{name:'Mainnet sale review'}).count(),0);
      state.scanAmount='1250';
      await page.locator('.wallet-panel').getByRole('button',{name:'Disconnect'}).click();
      await banner.getByRole('button',{name:'Leave it alone'}).click();
      await page.locator('.result').getByRole('button',{name:'Sell this balance'}).click();

      // 4. A different wallet stops the flow too. Connecting the owner then continues it.
      await setWallet(page,otherWallet);
      await page.getByRole('button',{name:'Phantom',exact:true}).click();
      await page.getByText(/belongs to wallet .* but wallet .* is connected/).waitFor();
      await banner.waitFor();
      assert.equal(exitBodies.filter(b=>b.step==='order').length,0,label+'a wallet mismatch asks for no order');
      await page.getByRole('button',{name:'Disconnect'}).click();
      await setWallet(page,holder);
      await page.getByRole('button',{name:'Phantom',exact:true}).click();

      // 5. A fresh order that differs from the preview needs a fresh review before anything signable appears.
      const sale=page.getByRole('region',{name:'Mainnet sale review'});
      await sale.getByRole('alert').getByText('This sale changed since your check').waitFor();
      assert.deepEqual(exitBodies.filter(b=>b.step==='order'),[{step:'order',wallet:holder,source:account}]);
      await sale.getByRole('alert').getByText(/Quoted proceeds:/).waitFor();
      for(const text of ['If you burn','If you sell','Account deposit, back either way','Why this surprised us'])await sale.getByText(text,{exact:true}).first().waitFor();
      await sale.getByText(/CoinGecko had no reported price for this token\. Jupiter still found a buyer for the full balance\./).waitFor();
      assert.equal(await sale.getByText('0.00203928 SOL',{exact:true}).locator('visible=true').count(),1,label+'the deposit is shown once');
      const review=sale.getByRole('button',{name:'Review sale',exact:true});
      assert.equal(await review.isDisabled(),true,label+'the changes must be read first');
      await sale.getByRole('button',{name:'I have read what changed'}).click();
      assert.equal(await review.isEnabled(),true);
      await sale.getByText('Show exact figures and comparison details').click();
      await sale.getByText('Quoted proceeds',{exact:true}).waitFor();
      assert.equal(await fitsIn(page),true,label+'explanation fits');
      await review.click();
      const reviewPanel=sale.getByRole('group',{name:'Review this sale'});
      for(const t of ['You give','You receive','Minimum return','Estimated fees','Account deposit'])await reviewPanel.getByText(t,{exact:true}).waitFor();
      await reviewPanel.getByText('Two wallet approvals follow.',{exact:true}).waitFor();
      await reviewPanel.getByText(/approve the receipt later/).waitFor();
      assert.deepEqual(await signs(page),{sale:0,receipt:0},label+'review asks for no signature');
      assert.equal(await fitsIn(page),true,label+'review panel fits');

      // An expired blockhash forces a new complete order. A second invalid hash leaves the review open.
      await reviewPanel.getByRole('button',{name:'Continue to wallet'}).click();
      await sale.getByText('Couldn’t refresh this transaction. Nothing was sent.').waitFor();
      assert.equal(exitBodies.filter(b=>b.step==='order').length,2);
      assert.deepEqual(await signs(page),{sale:0,receipt:0});
      state.orderVariant='original';
      await reviewPanel.getByRole('button',{name:'Try again'}).click();
      await sale.getByRole('button',{name:'I have read what changed'}).waitFor();
      assert.equal(await review.isDisabled(),true);
      assert.deepEqual(await signs(page),{sale:0,receipt:0});
      await sale.getByRole('button',{name:'I have read what changed'}).click();
      await review.click();

      // 6. A valid review goes straight to the wallet. Cancelling leaves the app recoverable.
      assert.equal(exitBodies.filter(b=>b.step==='order').length,3);
      await reviewPanel.getByRole('button',{name:'Continue to wallet'}).click();
      await page.getByRole('alert').getByText(/You cancelled in your wallet\. Nothing was signed or sent, and nothing was sold\./).waitFor();
      assert.equal(exitBodies.filter(b=>b.step==='order').length,3);
      assert.deepEqual(await signs(page),{sale:1,receipt:0});
      assert.equal(await page.evaluate(()=>localStorage.getItem('last-bid:unfinished-exit')),null,label+'nothing is saved for a sale that was not signed');
      await reviewPanel.getByRole('button',{name:'Continue to wallet'}).waitFor();
      assert.equal(await reviewPanel.getByRole('button',{name:'Continue to wallet'}).isEnabled(),true);
      await reviewPanel.getByRole('button',{name:'Back'}).click();
      await sale.getByRole('button',{name:'Leave it alone'}).click();
      await page.locator('.result').getByRole('heading',{name:'1 balance was worth a second look.'}).waitFor();
      assert.deepEqual(unexpected,[]);
      await page.close();

      // 7. A sale that was sent, and then the receipt is cancelled: confirmed sale, receipt pending, never sold twice.
      const saved=(extra={})=>({wallet:holder,row:{mint:jmint,address:account,amount:'1250',decimals:2,label:'Journey fixture'},order:{evidence:terms,evidenceHash:hash(terms),transaction:swapTx,market:null},swapSignature:swapSig,...extra});
      const reopen=async()=>{
        const p=await open();
        await p.locator('.hero-actions').getByRole('button',{name:/Connect wallet|Check my wallet/}).click();
        await p.locator('.wallet-panel').getByRole('button',{name:'Phantom',exact:true}).click();
        return p;
      };
      const p2=await open();
      await p2.evaluate(record=>localStorage.setItem('last-bid:unfinished-exit',JSON.stringify(record)),saved());
      await p2.close();
      let p=await open();
      const finish=p.locator('#finish-sale');
      await finish.getByRole('heading',{name:'Sale status pending'}).waitFor();
      assert.equal(await finish.getByRole('button',{name:'Sign the receipt'}).count(),0);
      await finish.getByRole('button',{name:'Check sale status'}).click();
      await finish.getByRole('button',{name:'Open Mainnet wallet panel'}).click();
      await finish.getByRole('button',{name:'Phantom',exact:true}).click();
      let panel=p.getByRole('region',{name:'Mainnet sale review'});
      await panel.getByText('Sale confirmed, receipt needs approval',{exact:true}).waitFor();
      assert.equal(await panel.getByRole('button',{name:/Continue to wallet|Sell anyway|Review sale/}).count(),0,label+'a sent sale offers no way to sell again');
      await panel.getByRole('button',{name:'Sign the receipt'}).click();
      await p.locator('#finish-sale').getByRole('alert').filter({hasText:/You cancelled the receipt in your wallet\. Your sale is already confirmed and will not be repeated\./}).waitFor();
      await panel.getByText('Sale confirmed, receipt needs approval',{exact:true}).waitFor();
      assert.deepEqual(await signs(p),{sale:0,receipt:1},label+'only the receipt was asked for');
      await panel.getByRole('button',{name:'Sign the receipt'}).click();
      await p.locator('#finish-sale').getByRole('alert').filter({hasText:/will not be repeated/}).waitFor();
      assert.deepEqual(await signs(p),{sale:0,receipt:2});
      assert.equal(await p.evaluate(()=>localStorage.getItem('last-bid:unfinished-exit')!==null),true,label+'the unfinished sale is still saved');
      assert.equal(await fitsIn(p),true,label+'pending receipt fits');
      await p.close();
      // Reloading the pending receipt never repeats the sale.
      p=await reopen();
      panel=p.getByRole('region',{name:'Mainnet sale review'});
      // The saved sale is looked up read-only on reload; the mock reports it landed, so the confirmed wording appears without any signature.
      await panel.getByText('Sale confirmed, receipt needs approval',{exact:true}).waitFor();
      assert.equal(await panel.getByRole('button',{name:/Continue to wallet|Sell anyway|Review sale/}).count(),0);
      assert.deepEqual(await signs(p),{sale:0,receipt:0},label+'a reload signs nothing');
      await p.close();

      // 8. The receipt, from what the transactions did: the sale and receipt are confirmed.
      const p3=await open();
      await p3.evaluate(record=>localStorage.setItem('last-bid:unfinished-exit',JSON.stringify(record)),saved({receiptSignature:receiptSig,receiptBlockhash:holdings[0],closeStatus:'closed-by-swap'}));
      await p3.close();
      state.receiptStatus={slot:101,confirmations:1,err:null,confirmationStatus:'confirmed'};
      p=await reopen();
      panel=p.getByRole('region',{name:'Mainnet sale review'});
      await panel.getByRole('button',{name:'Check receipt status'}).click();
      let receipt=p.getByRole('region',{name:'Sale receipt'});
      await receipt.waitFor();
      for(const [name,value] of [['Received from the sale','0.00004 SOL'],['Transaction fees','\u22120.000010029 SOL'],['Account deposit returned','0.00203928 SOL'],['Total wallet change','+0.002069251 SOL']]){
        const line=receipt.locator('.receipt-lines div',{hasText:name});
        assert.equal(await line.locator('dd').innerText(),value,label+name);
      }
      await receipt.getByText('Sale confirmed',{exact:true}).waitFor();
      assert.equal(await receipt.getByRole('link',{name:/View transaction/}).first().getAttribute('href'),'https://explorer.solana.com/tx/'+swapSig);
      assert.equal(await p.evaluate(()=>localStorage.getItem('last-bid:unfinished-exit')),null,label+'the finished sale is no longer pending');
      assert.deepEqual(await signs(p),{sale:0,receipt:0});
      const [saved1]=await Promise.all([p.waitForEvent('download'),receipt.getByRole('button',{name:'Save receipt'}).click()]);
      assert.equal(saved1.suggestedFilename(),'last-bid-receipt-'+receiptSig.slice(0,8)+'.json');
      const savedFile=JSON.parse(require('node:fs').readFileSync(await saved1.path(),'utf8'));
      assert.equal(savedFile.lamports.totalWalletChange,'2069251');assert.equal(savedFile.receiptSignature,receiptSig);
      assert.equal(await receipt.getByText('Create image',{exact:true}).isVisible(),false,label+'no share image before the user opens the choice');
      await receipt.getByText('Share proof',{exact:true}).click();
      await receipt.getByText(/Solana transactions are public/).waitFor();
      await receipt.getByRole('button',{name:'Create image'}).click();
      const proof=receipt.locator('img.share-preview');
      await proof.waitFor();
      const proofAlt=await proof.getAttribute('alt');
      assert.match(proofAlt,/Total wallet change/);assert.match(proofAlt,/\+0\.002069251 SOL/);
      noAddress(proofAlt);
      assert.equal(proofAlt.includes(swapSig),false,label+'no signature by default');
      await receipt.getByLabel('Include the transaction signature in the image').check();
      assert.equal(await receipt.locator('img.share-preview').count(),0,label+'changing the choice clears the image');
      await receipt.getByRole('button',{name:'Create image'}).click();
      assert.ok((await receipt.locator('img.share-preview').getAttribute('alt')).includes(swapSig),label+'the signature appears only after opting in');
      assert.equal(await fitsIn(p),true,label+'receipt fits');
      if(output)await p.screenshot({path:join(output,'journey-receipt-'+width+'.png'),fullPage:true});
      await p.close();

      // 9. Anyone can reopen the receipt from a signature alone: no wallet, no connection, no signature request.
      const p4=await open();
      await p4.getByRole('navigation',{name:'Pages'}).getByRole('link',{name:'Receipts'}).click();
      await p4.getByLabel('Transaction signature').fill(receiptSig);
      await p4.getByRole('button',{name:'Find record',exact:true}).click();
      receipt=p4.getByRole('region',{name:'Sale receipt'});
      await receipt.waitFor();
      assert.equal(await receipt.locator('.receipt-lines div',{hasText:'Total wallet change'}).locator('dd').innerText(),'+0.002069251 SOL');
      await receipt.getByText('Sale confirmed',{exact:true}).waitFor();
      assert.equal(await p4.evaluate(()=>window.connects),0,label+'no wallet was asked to connect');
      assert.deepEqual(await signs(p4),{sale:0,receipt:0});
      assert.equal(await fitsIn(p4),true,label+'wallet-free receipt fits');
      await p4.close();
      assert.deepEqual(unexpected,[]);
      await ctx.close();
      journeyRuns.push(width);
    };
    await journey(1440,1000,false);
    await journey(375,812,true);
    assert.deepEqual(journeyRuns,[1440,375]);
    assert.deepEqual(errors,[]);
    await checkCurrentRoutes(browser,base,output);
    console.log(JSON.stringify({desktop:'Passed',coldEntry:'Landing actions and the wallet check form fit their first viewports. The recorded example opens with its labels in view and makes no API calls.',keyboard:'Tab reaches wallet check, wallet connection, address help, example and receipts. Enter opens the example, market filter, comparison details, receipt lookup, packet CSV download and legal pages.',phone375:'No horizontal scroll on landing, open preview or batch summary; pair stacked',providerFailure:'503 labeled Not available, 409 labeled Refusal, failed simulation and missing evidence labeled, nothing signable',marketEvidence:'Holder bid replaces the scan bid, three cost-basis kinds shown, nothing saved',batch:'CoinGecko ranking pre-ticked and untickable, real progress milestones, answer screen with one leading balance, uncertain results behind Show, stop while in flight, market questions change the ticked balances and the headline, a personal minimum hides only clear sells, purchase discovery adds a question without an exact-account claim',journey:'Fixture journey at 1440 px and 375 px: result card on request, review carries the account, wallet and amount stop the flow, fresh order shows what changed, explanation then review with two approvals, wallet cancel recoverable, sent sale and pending receipt never sell again, observed receipt with save and share, wallet-free receipt lookup',signingReview:'Unsigned fixtures show warnings before a neutral override, block failed simulation and request zero signatures',mobile:'Passed at 390px',api:'Mocked read-only scan, paginated mainnet selection, rejected program batch, Devnet vault, receipt and Wallet Standard discovery',consoleErrors:errors}));
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
