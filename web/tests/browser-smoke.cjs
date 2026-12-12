const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {mkdirSync}=require('node:fs');
const {join}=require('node:path');
const assert=require('node:assert/strict');
(async()=>{
  const output=process.env.SCREENSHOT_OUT;
  if(output)mkdirSync(output,{recursive:true});
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true,
    args:process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox','--disable-dev-shm-usage']:[]});
  try {
    const desktop=await browser.newPage({viewport:{width:1440,height:1000}});
    const apis=[], errors=[];
    desktop.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/'))apis.push(r.url())});
    desktop.on('pageerror',e=>errors.push(String(e)));
    const base=process.env.LAST_BID_TEST_URL||'http://127.0.0.1:3000';
    await desktop.goto(base,{waitUntil:'networkidle'});
    assert.equal(await desktop.getByRole('heading',{name:'Wallet holdings'}).count(),0);
    if(output)await desktop.screenshot({path:join(output,'desktop.png'),fullPage:true});
    const developer=desktop.getByText('Developer',{exact:true});
    await developer.focus();await desktop.keyboard.press('Enter');
    await desktop.getByRole('button',{name:'Synthetic portfolio'}).click();
    assert.equal(await desktop.getByRole('heading',{name:'Matches the purchase and market checks'}).count(),1);
    await desktop.getByRole('button',{name:/Rust Club/}).click();
    assert.equal(await desktop.getByText('No route returned',{exact:true}).isVisible(),true);
    if(output)await desktop.locator('.table-card').first().screenshot({path:join(output,'evidence.png')});
    assert.equal(await desktop.getByText('Synthetic example. No live sources',{exact:false}).isVisible(),true);
    await desktop.getByLabel('Filter',{exact:false}).selectOption('unknown');
    assert.equal(await desktop.getByRole('button',{name:/Rust Club/}).count(),0);
    assert.equal(await desktop.getByRole('button',{name:/Orbital Unit/}).count(),1);
    assert.equal(apis.length,0);
    assert.equal(await desktop.getByRole('button',{name:/Approve in wallet|CSV|Print/}).count(),0);
    await desktop.getByRole('button',{name:'Scan an address'}).click();
    await desktop.getByLabel('Public Solana address').fill('bad-wallet');
    await desktop.getByRole('button',{name:'Scan holdings'}).click();
    await desktop.getByRole('alert').getByText(/Enter a valid Solana address/).waitFor();
    assert.equal(apis.length,0);
    const wallet='11111111111111111111111111111111';
    await desktop.route('**/api/scan?wallet=*',async route=>{
      assert.equal(new URL(route.request().url()).searchParams.get('wallet'),wallet);
      await route.fulfill({json:{wallet,mode:'mainnet-readonly',rows:[],notes:['Smoke test: bounded, mocked read-only response.']}});
    });
    await desktop.getByLabel('Public Solana address').fill(wallet);
    await desktop.getByRole('button',{name:'Scan holdings'}).click();
    await desktop.getByText('No positive-balance holdings were returned.').waitFor();
    assert.equal(apis.length,1);
    await desktop.route('**/api/sell-tx',route=>route.fulfill({json:{clusters:{devnet:{enabled:false},'mainnet-beta':{enabled:false}},maxAssets:4}}));
    await desktop.route('**/api/vault?*',route=>route.fulfill({status:503,json:{error:'This vault could not be read.'}}));
    if(!await desktop.getByRole('button',{name:'Devnet',exact:true}).isVisible())await developer.click();
    await desktop.getByRole('button',{name:'Devnet',exact:true}).click();
    await desktop.getByText(/not configured for Last Bid transactions/).waitFor();
    assert.equal(await desktop.getByRole('button',{name:'Phantom',exact:true}).isDisabled(),true);
    await desktop.getByRole('button',{name:'Read vault'}).click();
    await desktop.getByText('This vault could not be read.').waitFor();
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
    await desktop.getByRole('heading',{name:'Find a completed sale'}).waitFor({timeout:5000});
    await desktop.getByLabel('Transaction signature').fill(signature);
    await desktop.getByRole('button',{name:'Find sale'}).click();
    const download=desktop.getByRole('link',{name:'Disposal PDF'});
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
    const configured=await browser.newPage({viewport:{width:1440,height:950}});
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
    await configured.route('**/api/scan?*',async route=>{
      const cursor=new URL(route.request().url()).searchParams.get('cursor');
      if(cursor)assert.equal(cursor,holdings[0]);
      const i=cursor?1:0;
      return route.fulfill({json:{wallet,mode:'mainnet-readonly',tokenAccounts:2,nextCursor:cursor?null:holdings[0],rows:[readOnlyRow(holdings[i],i)],notes:[]}});
    });
    await configured.goto(base,{waitUntil:'networkidle'});
    await configured.getByRole('button',{name:'Wallet sales'}).click();
    await configured.getByRole('button',{name:'Phantom',exact:true}).click();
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
    const quote={kind:'dust',outLamports:'40000',at:'2026-12-12T10:21:00.000Z',minOutLamports:'30000',networkFeeLamports:'6000',feesComplete:true,charges:[]};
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
    await signing.getByText('Show comparison details').click();
    await signing.getByText('Quoted proceeds',{exact:true}).waitFor();
    assert.equal(await configured.evaluate(()=>window.lastBidSignCalls),0);
    const sellAnyway=signing.getByRole('button',{name:'Sell anyway',exact:true});
    assert.equal(await sellAnyway.count(),1,'a burn verdict requires an explicit override');
    assert.equal(await sellAnyway.getAttribute('class'),'secondary');
    assert.equal(await signing.getByRole('button',{name:/Sell in wallet/}).count(),0);
    for(const [feesComplete,simulation,minimum,reason] of [
      [false,{status:'passed',solChangeLamports:'34000'},'30000',/Fees are incomplete/],
      [true,{status:'passed',solChangeLamports:null},'30000',/did not report.*SOL change/],
      [true,{status:'passed',solChangeLamports:'34000'},'5000',/depends on the fill/],
      [true,{status:'failed',solChangeLamports:null},'30000',/This sale failed simulation/],
    ]){
      await signing.getByRole('button',{name:'Cancel'}).click();
      orderEvidence={...evidence,quote:{...quote,feesComplete,minOutLamports:minimum}};
      orderSimulation=simulation;
      await configured.getByRole('button',{name:'Check the last bid',exact:true}).click();
      await signing.getByText(reason).waitFor();
      assert.equal(await signing.getByRole('button',{name:/Sell in wallet/}).count(),0);
      if(simulation.status==='failed'){
        assert.equal(await sellAnyway.count(),0);
        assert.equal(await signing.getByRole('button',{name:'Sale unavailable'}).isDisabled(),true);
      }else{
        assert.equal(await sellAnyway.getAttribute('class'),'secondary');
        assert.equal(await sellAnyway.isEnabled(),true);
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
    await configured.reload({waitUntil:'networkidle'});
    await configured.getByRole('button',{name:'Wallet sales'}).click();
    await configured.getByRole('button',{name:'Phantom',exact:true}).click();
    await configured.getByRole('button',{name:/Test row 1/}).click();
    const checkReceipt=signing.getByRole('button',{name:'Check receipt status'});
    await checkReceipt.waitFor({timeout:5000});
    assert.equal(await signing.getByText('Token account closed by the swap.',{exact:false}).count(),0);
    await checkReceipt.click();
    await configured.getByRole('alert').getByText(/The saved receipt is still valid/).waitFor();
    receiptStatus={slot:101,confirmations:1,err:null,confirmationStatus:'confirmed'};
    await checkReceipt.click();
    await signing.getByText(/Token account closed by the swap/).waitFor();
    assert.equal(await configured.evaluate(()=>window.lastBidSignCalls),0);
    assert.equal(await configured.evaluate(()=>localStorage.length),0);
    await configured.close();
    const standard=await browser.newPage({viewport:{width:1440,height:950}});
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
    await standard.goto(base,{waitUntil:'networkidle'});
    await standard.getByText('Developer',{exact:true}).click();
    await standard.getByRole('button',{name:'Devnet',exact:true}).click();
    await standard.getByRole('button',{name:'Backpack',exact:true}).click();
    await standard.getByText('Mocked devnet wallet fixture.').waitFor();
    assert.deepEqual(await standard.evaluate(()=>[window.standardRequests,window.signRequests]),[1,0]);
    await standard.close();
    const mobile=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
    await mobile.goto(base,{waitUntil:'networkidle'});
    if(output)await mobile.screenshot({path:join(output,'mobile.png'),fullPage:true});
    assert.equal(await mobile.evaluate(()=>document.documentElement.scrollWidth===window.innerWidth),true);
    await mobile.getByText('Developer',{exact:true}).click();
    await mobile.getByRole('button',{name:'Synthetic portfolio'}).click();
    await mobile.getByRole('button',{name:/Rust Club/}).click();
    assert.equal(await mobile.getByText('No route returned',{exact:true}).isVisible(),true);
    // Cold entry: a fresh context lands on the fee question with no wallet, storage or API calls.
    const cold=await browser.newContext({viewport:{width:1280,height:900}});
    const entry=await cold.newPage(),coldApis=[];
    entry.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/'))coldApis.push(r.url())});
    await entry.goto(base,{waitUntil:'networkidle'});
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
    assert.equal(coldApis.length,0);
    // Keyboard: the main actions are reachable with Tab alone and work with Enter.
    const reached=new Set();
    for(let i=0;i<40;i++){await entry.keyboard.press('Tab');reached.add(await entry.evaluate(()=>(document.activeElement?.textContent||'').trim()));}
    for(const name of ['Scan an address','See three real examples','Example','Live scan','Sell for SOL','Developer'])assert.ok([...reached].some(t=>t.startsWith(name)),'Tab reaches '+name);
    await cold.close();
    // 375px, Live scan, wallet-free preview: no horizontal scroll, the pair stacks, provider failure and refusal are labeled.
    const phone=await browser.newPage({viewport:{width:375,height:812},isMobile:true,hasTouch:true,deviceScaleFactor:1});
    const phoneErrors=[];phone.on('pageerror',e=>phoneErrors.push(String(e)));
    await phone.goto(base,{waitUntil:'networkidle'});
    const fits=()=>phone.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth);
    assert.equal(await fits(),true,'375px landing');
    assert.equal(await phone.locator('.hero-actions').evaluate(el=>Array.from(el.children).every(button=>button.getBoundingClientRect().right<=el.getBoundingClientRect().right)),true,'375px hero actions fit without clipping');
    const [top,bottom]=await phone.locator('.recorded-pair .recorded-case').evaluateAll(els=>els.map(e=>e.getBoundingClientRect().toJSON()));
    assert.ok(bottom.top>=top.bottom,'pair stacks on a phone');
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
    replies.push({status:200,json:complete});
    const previewBodies=[];
    await phone.route('**/api/exit',route=>{previewBodies.push(route.request().postDataJSON());const r=replies.shift();return route.fulfill({status:r.status,json:r.json});});
    await phone.getByRole('button',{name:'Live scan'}).click();
    await phone.getByLabel('Public Solana address').fill(holder);
    await phone.getByRole('button',{name:'Scan holdings'}).click();
    await phone.getByRole('button',{name:/Dust fixture/}).click();
    const check=phone.getByRole('button',{name:'Check the last bid (no wallet)'});
    await check.click();
    const panel=phone.getByRole('region',{name:'Live comparison, no wallet'});
    await panel.getByText('Not available',{exact:true}).waitFor();
    await panel.getByText(/Jupiter did not answer in time\./).waitFor();
    await check.click();
    await panel.getByText('Refusal',{exact:true}).waitFor();
    await panel.getByText(/No sale route was returned.*Nothing was quoted for signing\./).waitFor();
    await check.focus();await phone.keyboard.press('Enter');
    await panel.getByText('The difference is unknown.',{exact:true}).waitFor();
    await panel.getByText(/Fees are incomplete, so the better choice is unknown/).waitFor();
    assert.equal(await panel.getByText('Keep',{exact:true}).isVisible(),false);
    await panel.getByText('Show comparison details').focus();await phone.keyboard.press('Enter');
    for(const label of ['Quote','Simulation','Missing evidence'])await panel.getByText(label,{exact:true}).waitFor();
    await panel.getByText(/Not run: Solana RPC unavailable\./).waitFor();
    await panel.getByText('Keep',{exact:true}).waitFor();
    await panel.getByText(/provisional difference is \+0\.000042484 SOL/).waitFor();
    assert.equal(await panel.getByText(/Selling stays ahead/).count(),0);
    for(const gap of ['Jupiter did not state every fee or who pays it.','Jupiter stated no minimum output.','Simulation unavailable: Solana RPC unavailable.','Market data unavailable: Market data did not arrive in time.'])await panel.getByText(gap,{exact:true}).waitFor();
    assert.equal(await panel.getByRole('button',{name:/sign|approve/i}).count(),0);
    await check.click();
    await panel.getByText('This sale failed simulation.',{exact:true}).waitFor();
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
        market:i?{...complete.market,source:'geckoterminal',priceUsd:'1',reserveUsd:'700',markMicros:'2000000'}:{...complete.market,solUsdMicros:'150000000',solUsdAt:new Date().toISOString()},
        simulation:i?complete.simulation:{...complete.simulation,status:'passed',solChangeLamports:'42484'}}});
    });
    await phone.getByRole('button',{name:'Scan holdings'}).click();
    const batch=phone.getByRole('region',{name:'Which balances would I lose by treating as worthless?'});
    const batchButton=batch.getByRole('button',{name:'Check these balances'});
    await batchButton.waitFor({timeout:5000});
    await batchButton.click();
    await batch.getByText('Batch fixture 3',{exact:true}).waitFor();
    assert.equal(await batch.getByRole('listitem').count(),1,'first result is visible while the next response is held');
    releaseSecond();
    await batch.getByText('4 of 4 checks attempted').waitFor();
    await batch.getByText(/1 of 1 .*estimated to leave you 0\.000042484 SOL.*about \$0\.0064/).waitFor();
    await batch.getByText(/2 apparently valuable balances cannot sell now/).waitFor();
    await batch.getByText(/1 balance could not be checked/).waitFor();
    assert.deepEqual(batchStarts.map(x=>x.source),batchOrder.slice(0,4).map(i=>batchRows[i].address));
    assert.ok(batchStarts[1].at-batchStarts[0].at<4000,'the next ranked check does not wait for the old four-second cooldown');
    assert.equal(await batch.getByRole('listitem').count(),4);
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
    await batch.getByText('The market rule flagged no checked balances as worthless.',{exact:true}).waitFor();
    await batchButton.click();
    await batch.getByRole('button',{name:'Stop checks'}).click();
    releaseStop();
    await batch.getByText(/Checks stopped/).waitFor();
    assert.equal(batchStarts.length,6,'stopping lets the current request finish without starting another');
    assert.deepEqual(phoneErrors,[]);
    await phone.close();
    console.log(JSON.stringify({desktop:'Passed',coldEntry:'Fee question first, three answer lines, details collapsed, opposite answers side by side, no API calls',keyboard:'Main actions and Developer reached by Tab; details and preview opened with Enter',phone375:'No horizontal scroll on landing, open preview or batch summary; pair stacked',providerFailure:'503 labeled Not available, 409 labeled Refusal, failed simulation and missing evidence labeled, nothing signable',marketEvidence:'Holder bid replaces the scan bid, three cost-basis kinds shown, nothing saved',batch:'CoinGecko ranking, progressive preview rows, unavailable buyers and stop while in flight',signingReview:'Unsigned fixtures show warnings before a neutral override, block failed simulation and request zero signatures',mobile:'Passed at 390px',api:'Mocked read-only scan, paginated mainnet selection, rejected program batch, Devnet vault, receipt and Wallet Standard discovery',consoleErrors:errors}));
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
