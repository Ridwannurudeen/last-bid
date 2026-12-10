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
    await desktop.getByText(/calendar days? to 31 December/).waitFor();
    assert.equal(await desktop.getByRole('heading',{name:'Matches the purchase and market checks'}).count(),1);
    if(output)await desktop.screenshot({path:join(output,'desktop.png'),fullPage:true});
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
    await desktop.getByRole('button',{name:'Devnet',exact:true}).click();
    await desktop.getByText(/not configured for Last Bid transactions/).waitFor();
    assert.equal(await desktop.getByRole('button',{name:'Phantom',exact:true}).isDisabled(),true);
    await desktop.getByRole('button',{name:'Read vault'}).click();
    await desktop.locator('.vault [role=status]').waitFor();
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
    let buyRequests=0;
    const lockedAt=new Date(Date.now()+30*86_400_000).toISOString();
    const availableAt=new Date(Date.now()-1000).toISOString();
    await configured.route('**/api/vault?*',async route=>{
      const q=new URL(route.request().url()).searchParams;
      assert.equal(q.get('cluster'),'mainnet-beta');
      await route.fulfill({json:{mode:'mainnet-beta',programId:wallet,vaultAuthority:wallet,sequence:'1',resalePriceLamports:'1000',paused:false,
        vault:[{mint:holdings[0],address:holdings[0],amount:'123',resaleAvailableAt:lockedAt},
          {mint:wallet,address:wallet,amount:'22',resaleAvailableAt:null},
          {mint:holdings[1],address:holdings[1],amount:'42',resaleAvailableAt:availableAt}] }});
    });
    await configured.route('**/api/vault',async route=>{
      assert.equal(route.request().method(),'POST');
      const body=route.request().postDataJSON();assert.equal(body.wallet,wallet);assert.equal(body.mint,holdings[1]);
      buyRequests++;
      await route.fulfill({status:409,json:{error:'This wallet previously sold into this mint. Buy-back is not offered.'}});
    });
    await configured.getByRole('button',{name:'Read vault'}).click();
    const inventory=configured.getByRole('region',{name:'Mainnet custody vault'});
    const held=inventory.getByRole('listitem').filter({hasText:'Resale is on hold.'});
    const unknown=inventory.getByRole('listitem').filter({hasText:'Resale availability could not be verified.'});
    const available=inventory.getByRole('listitem').filter({hasText:'Public resale is open.'});
    await held.waitFor();
    assert.equal(await held.locator('time').getAttribute('datetime'),lockedAt);
    assert.equal(await held.getByRole('button',{name:'Review purchase'}).isDisabled(),true);
    assert.equal(await unknown.getByRole('button',{name:'Review purchase'}).isDisabled(),true);
    assert.equal(await available.getByRole('button',{name:'Review purchase'}).isEnabled(),true);
    assert.equal(buyRequests,0);
    await available.getByRole('button',{name:'Review purchase'}).click();
    await configured.getByRole('alert').getByText('This wallet previously sold into this mint. Buy-back is not offered.').waitFor();
    assert.equal(buyRequests,1);
    assert.equal(await configured.evaluate(()=>window.lastBidSignCalls),0);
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
    await standard.getByRole('button',{name:'Devnet',exact:true}).click();
    await standard.getByRole('button',{name:'Backpack',exact:true}).click();
    await standard.getByText('Mocked devnet wallet fixture.').waitFor();
    assert.deepEqual(await standard.evaluate(()=>[window.standardRequests,window.signRequests]),[1,0]);
    await standard.close();
    const mobile=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
    await mobile.goto(base,{waitUntil:'networkidle'});
    if(output)await mobile.screenshot({path:join(output,'mobile.png'),fullPage:true});
    assert.equal(await mobile.evaluate(()=>document.documentElement.scrollWidth===window.innerWidth),true);
    await mobile.getByRole('button',{name:/Rust Club/}).click();
    assert.equal(await mobile.getByText('No route returned',{exact:true}).isVisible(),true);
    console.log(JSON.stringify({desktop:'Passed',mobile:'Passed at 390px (including horizontal overflow check)',api:'Read-only address, paginated mainnet selection and rejected batch (mocked); real unconfigured vault; receipt/lot preview, Wallet Standard discovery, independent held/unknown/available vault mints and prohibited buy-back; no signing or broadcast',consoleErrors:errors}));
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
