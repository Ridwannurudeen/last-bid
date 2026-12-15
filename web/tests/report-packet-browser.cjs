// Signed-out fixture checks. Run against a local Last Bid server and point PLAYWRIGHT_MODULE
// at the installed Playwright or playwright-core module. All application API reads are stubbed.
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');

const base=process.env.LAST_BID_TEST_URL||'http://127.0.0.1:3000';
const width=Number(process.env.LAST_BID_TEST_WIDTH||1440);
const example='ZGA7yXgze2vwooDDTTr7s1kHdc197ZBGYZNtH8hS7KQuvkJhkAm1GGLo3j9SH8TP1jYYF3FhFYfUR9ByfVu5fba';
const swap='kZJXCZHw9ggUb7Zzt26eN34Jnuk1NtpRezvcdDK1AU6oiTHdfBLrmQF4Xjnx5ZTCrnqniWwC5rJ5ZifUHuFYSSf';
const a='4'.repeat(88),b='5'.repeat(88);
const wallet='11111111111111111111111111111111',mint='So11111111111111111111111111111111111111112';
const exampleMint='DBRiDgJAMsM95moTzJs7M9LnkGErpbv9v6CUR1DXnUu5';
const at='2026-12-14T12:00:00.000Z';
const incompleteHistory={wallet,year:2026,signatures:[a],scannedSignatures:174,pagesScanned:1,truncated:true,
  truncatedReason:'More wallet history was unavailable. Try again to check for additional records.',
  unresolvedCandidates:[{signature:b,reason:'missing-disposal-time'},{signature:'7'.repeat(88),reason:'unavailable'}]};

async function setup(browser,width,savedDate='2026-01-02',history=null,{unknownProceeds=false,beforeReport}={}){
  const {reportHandler}=await import('../lib/server/report-handler.ts');
  const {MarketSources}=await import('../lib/server/report-sources.ts');
  const handle=reportHandler({
    getEvidence:async()=>null,
    exits:{read:async signature=>({kind:'jupiter-exit',cluster:'mainnet-beta',signature,swapSignature:signature===example?swap:'6'+signature.slice(1),
      wallet,mint:signature===example?exampleMint:mint,source:wallet,amount:'22308083',decimals:6,evidenceHash:'a'.repeat(64),netSolChangeLamports:'7291083',
      swap:{at,feeLamports:'81895',solChangeLamports:'5256803',otherRefundLamports:'0',otherRefundPump:false,
        proceedsLamports:unknownProceeds?null:'5338698',otherDepositLamports:'0'},
      close:{at,feeLamports:'5000',solChangeLamports:'2034280',sourceDepositLamports:'2039280'}}),durable:()=>false},
    newMarket:()=>Object.assign(new MarketSources(),{settle:async()=>({at,priceMicros:'100000000',url:'https://pro-api.coingecko.com/api/v3/coins/solana/market_chart/range'})}),
  });
  const context=await browser.newContext({viewport:{width,height:900},acceptDownloads:true,reducedMotion:'reduce',serviceWorkers:'block'});
  const page=await context.newPage();
  const requests=[],errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  await page.addInitScript(({a,b,savedDate})=>localStorage.setItem('last-bid:user-basis:v1',JSON.stringify({
    [a]:{amount:'1.25',currency:'usd',acquiredAt:savedDate},
    [b]:{amount:'99.99',currency:'usd',acquiredAt:'2026-01-03'},
  })),{a,b,savedDate});
  await page.route('**/*',async route=>{
    const req=route.request();
    const url=new URL(req.url());
    if(url.origin!==new URL(base).origin)return route.abort();
    const path=url.pathname;
    if(!path.startsWith('/api/'))return route.continue();
    const body=req.postDataJSON();
    requests.push({path,body});
    if(path==='/api/receipts'&&history)return route.fulfill({json:typeof history==='function'?await history():history});
    if(path!=='/api/report')return route.fulfill({status:503,json:{error:'Fixture history search failed.'}});
    await beforeReport?.();
    const res=await handle(new Request(req.url(),{method:req.method(),headers:req.headers(),
      ...(body?{body:JSON.stringify(body)}:{})}));
    await route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:await res.text()});
  });
  await page.goto(base+'/receipts');
  return {context,page,requests,errors};
}

async function openTaxRecords(page){
  const packet=page.locator('#year-end-packet');
  assert.equal(await packet.isVisible(),false);
  await page.getByText('Tax records and downloads',{exact:true}).click();
  await packet.waitFor();
  return packet;
}

const findYear=packet=>packet.getByRole('button',{name:/^Find.*records.*year$/});
const downloadJson=packet=>packet.getByRole('button',{name:'Disposal records JSON'});
const basisCell=(packet,amount)=>packet.getByRole('cell').and(packet.locator('[data-label="Cost basis"]'))
  .filter({hasText:new RegExp('^'+RegExp.escape(amount)+'$')});

async function checkIncompleteHistory(browser){
  const {context,page,requests}=await setup(browser,375,'2026-01-02',incompleteHistory);
  const {signatures:discoveredSignatures,...expectedHistory}=incompleteHistory;
  try{
    const packet=await openTaxRecords(page);
    const address=packet.getByRole('textbox',{name:'Wallet address'});
    const year=packet.getByRole('spinbutton',{name:'Year (UTC)'});
    const signatures=packet.getByRole('textbox',{name:/Receipt signatures/});
    await address.fill(wallet);
    await year.fill('2026');
    await findYear(packet).click();
    await packet.getByText('1 disposal record · USD',{exact:true}).waitFor();
    assert.deepEqual(requests[1].body.signatures,discoveredSignatures);
    assert.deepEqual(requests[1].body.walletHistory,expectedHistory);
    assert.deepEqual(requests[1].body.userBasis,[{micros:'1250000',currency:'usd',acquiredAt:'2026-01-02'}]);
    assert.match(await packet.innerText(),/More wallet history was unavailable/);
    assert.match(await packet.innerText(),new RegExp(b));
    assert.match(await packet.innerText(),/disposal time.*unavailable/i);
    assert.match(await packet.innerText(),new RegExp(incompleteHistory.unresolvedCandidates[1].signature));
    assert.match(await packet.innerText(),/receipt could not be read/i);
    assert.equal(await packet.getByRole('heading',{name:'Find records for a wallet and year',exact:true}).count(),1);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),375);
    if(process.env.REPORT_SCREENSHOT_DIR){
      await packet.screenshot({path:require('node:path').join(process.env.REPORT_SCREENSHOT_DIR,'receipt-coverage-375.png')});
    }
    await packet.getByRole('combobox',{name:'Currency',exact:true}).selectOption('eur');
    await packet.getByText('1 disposal record · EUR',{exact:true}).waitFor();
    assert.deepEqual(requests[2].body.walletHistory,expectedHistory);
    assert.match(await packet.innerText(),/More wallet history was unavailable/);
    assert.match(await packet.innerText(),new RegExp(b));
    assert.ok(await downloadJson(packet).isEnabled());
    const pending=page.waitForEvent('download');
    await downloadJson(packet).click();
    const downloaded=await pending;
    assert.deepEqual(JSON.parse(await readFile(await downloaded.path(),'utf8')).walletHistory,expectedHistory);

    await signatures.fill(b);
    await packet.getByRole('button',{name:'Build disposal packet'}).click();
    await packet.getByText('1 disposal record · EUR',{exact:true}).waitFor();
    assert.deepEqual(requests[3].body.signatures,[b]);
    assert.equal(Object.hasOwn(requests[3].body,'walletHistory'),false);
    await findYear(packet).click();
    await packet.getByText('1 disposal record · EUR',{exact:true}).waitFor();

    await year.fill('2027');
    assert.equal(await downloadJson(packet).count(),0);
    assert.equal(await signatures.inputValue(),'');
    assert.doesNotMatch(await packet.innerText(),/More wallet history was unavailable/);
    await year.fill('2026');
    await findYear(packet).click();
    await packet.getByText('1 disposal record · EUR',{exact:true}).waitFor();
    await address.fill(mint);
    assert.equal(await downloadJson(packet).count(),0);
    assert.equal(await signatures.inputValue(),'');
  }finally{await context.close();}
}

async function checkEditedDuringSearch(browser,stage){
  const pending=Promise.withResolvers();
  const path=stage==='history'?'/api/receipts':'/api/report';
  const {context,page,requests}=await setup(browser,width,'2026-01-02',async()=>{
    if(stage==='history')await pending.promise;
    return incompleteHistory;
  },{beforeReport:stage==='report'?()=>pending.promise:undefined});
  try{
    const packet=await openTaxRecords(page);
    await packet.getByRole('textbox',{name:'Wallet address'}).fill(wallet);
    const year=packet.getByRole('spinbutton',{name:'Year (UTC)'});
    await year.fill('2026');
    const received=page.waitForRequest(req=>new URL(req.url()).pathname===path);
    await findYear(packet).click();
    await received;
    assert.ok(await year.isEnabled(),'changing the year can cancel a pending search');
    const aborted=page.waitForEvent('requestfailed',{predicate:req=>new URL(req.url()).pathname===path});
    await year.fill('2027');
    assert.match((await aborted).failure()?.errorText??'',/ERR_ABORTED/);
    pending.resolve();
    await findYear(packet).waitFor();
    assert.equal(await downloadJson(packet).count(),0);
    assert.equal(await packet.getByRole('textbox',{name:/Receipt signatures/}).inputValue(),'');
    assert.doesNotMatch(await packet.innerText(),/More wallet history was unavailable/);
    assert.equal(requests.filter(r=>r.path==='/api/report').length,stage==='history'?0:1);
  }finally{pending.resolve();await context.close();}
}

async function checkUnknownProceeds(browser){
  const {context,page}=await setup(browser,width,'2026-01-02',null,{unknownProceeds:true});
  try{
    const packet=await openTaxRecords(page);
    await packet.getByRole('textbox',{name:/Receipt signatures/}).fill(a);
    await packet.getByRole('button',{name:'Build disposal packet'}).click();
    await packet.getByText('1 disposal record · USD',{exact:true}).waitFor();
    assert.equal(await packet.locator('td[data-label="Proceeds"]').innerText(),'Unknown');
    assert.equal(await packet.locator('td[data-label="Kind"]').innerText(),'Swap receipt');
  }finally{await context.close();}
}

async function checkUnknownExampleProceeds(browser){
  const {context,page}=await setup(browser,width,'2026-01-02',null,{unknownProceeds:true});
  try{
    await page.getByRole('button',{name:'View a real receipt'}).click();
    const detail=page.getByRole('region',{name:'Verified mainnet example'});
    await detail.waitFor();
    assert.equal(await detail.locator('.receipt-state strong').innerText(),'Finalized Solana mainnet receipt');
  }finally{await context.close();}
}

async function checkSavedDateRepair(browser){
  const {context,page,errors}=await setup(browser,width,'2027-01-01');
  try{
    const packet=await openTaxRecords(page);
    await packet.getByRole('textbox',{name:/Receipt signatures/}).fill(a);
    await packet.getByRole('button',{name:'Build disposal packet'}).click();
    await packet.getByRole('alert').getByText(/acquisition date/i).waitFor();
    const date=packet.getByLabel(/Acquisition date for/);
    await date.waitFor();
    assert.ok(await packet.getByRole('button',{name:'Disposal records JSON'}).isDisabled());
    await date.fill('2026-02-01');
    await packet.getByRole('button',{name:'Recalculate with entered basis'}).click();
    await basisCell(packet,'$1.25').waitFor();
    assert.ok(await packet.getByRole('button',{name:'Disposal records JSON'}).isEnabled());
    assert.deepEqual(errors,[]);
  }finally{await context.close();}
}

async function checkPacket(browser){
  const {context,page,requests,errors}=await setup(browser,width);
  try{
    const packet=await openTaxRecords(page);
    await packet.getByRole('textbox',{name:/Receipt signatures/}).fill(a);
    await packet.getByRole('button',{name:'Build disposal packet'}).click();
    await packet.getByText('1 disposal record · USD',{exact:true}).waitFor();
    assert.deepEqual(Object.keys(requests[0].body.userBasis),[a]);
    assert.ok(await basisCell(packet,'$1.25').isVisible());
    await packet.getByRole('textbox',{name:/Cost basis amount/}).fill('2.50');
    assert.equal(await basisCell(packet,'$1.25').count(),0);
    assert.ok(await packet.getByRole('button',{name:'Disposal records JSON'}).isDisabled());
    await packet.getByRole('button',{name:'Recalculate with entered basis'}).click();
    await basisCell(packet,'$2.50').waitFor();
    assert.deepEqual(requests[1].body.userBasis,{[a]:{micros:'2500000',currency:'usd',acquiredAt:'2026-01-02'}});
    for(const [name,check] of [
      ['Disposal records CSV',content=>assert.match(content,/2\.500000/)],
      ['Disposal records PDF',content=>assert.match(content,/2\.500000/)],
      ['Form 8949-style worksheet CSV',content=>assert.match(content,/2\.500000/)],
      ['Form 8949-style worksheet PDF',content=>assert.match(content,/2\.500000/)],
      ['Disposal records JSON',content=>assert.equal(JSON.parse(content).records[0].fiat.basis.valueMicros,'2500000')],
    ]){
      const pending=page.waitForEvent('download');
      await packet.getByRole('button',{name,exact:true}).click();
      const downloaded=await pending;
      check(await readFile(await downloaded.path(),'utf8'));
    }
    assert.equal(requests.length,2,'downloads must use the displayed calculation');
    await packet.getByRole('textbox',{name:'Wallet address'}).fill(wallet);
    await findYear(packet).click();
    await packet.getByRole('alert').getByText('Fixture history search failed.').waitFor();
    assert.equal(await packet.getByRole('button',{name:'Disposal records JSON'}).count(),0);
    assert.deepEqual(errors,[]);
  }finally{await context.close();}
}

async function checkBurn(browser){
  const {context,page,errors}=await setup(browser,width);
  try{
    await page.route('**/api/receipt?*',route=>route.fulfill({json:{
      kind:'last-bid-burn',signature:a,wallet,source:wallet,mint,amount:'100',evidenceHash:'a'.repeat(64),
      evidence:null,evidenceState:'not-archived',depositReturnedLamports:'2039280',
      burn:{at,feeLamports:'5000',solChangeLamports:'2034280'},netSolChangeLamports:'2034280',
    }}));
    await page.getByLabel('Transaction signature').fill(a);
    await page.getByRole('button',{name:'Find record',exact:true}).click();
    await page.locator('#report').getByText('Burn and close confirmed').waitFor();
    assert.ok(await page.getByText('+0.00203428 SOL',{exact:true}).first().isVisible());
    assert.equal(await page.getByRole('link',{name:'Evidence JSON'}).count(),0);
    await openTaxRecords(page);
    const burn=page.getByRole('region',{name:'Burn receipt'});
    assert.ok(await burn.getByText(/This server does not archive evidence/).isVisible());
    for(const format of ['csv','pdf','8949-csv','8949-pdf','json']){
      const link=burn.locator('a[href*="format='+format+'"]');
      assert.ok(await link.isVisible());
      assert.equal(new URL(await link.getAttribute('href'),base).searchParams.get('signature'),a);
    }
    assert.deepEqual(errors,[]);
  }finally{await context.close();}
}

async function checkExampleError(browser){
  const {context,page}=await setup(browser,width);
  try{
    await page.route('**/api/report',route=>route.fulfill({status:503,json:{error:'Example unavailable.'}}));
    await page.getByRole('button',{name:'View a real receipt'}).click();
    await page.getByRole('alert').getByText('Example unavailable.').waitFor();
    assert.equal(await page.locator('#year-end-packet').isVisible(),false);
  }finally{await context.close();}
}

async function checkExample(browser,width){
  const {context,page,requests,errors}=await setup(browser,width);
  try{
    assert.ok(await page.getByRole('heading',{name:'Find a receipt',exact:true}).isVisible());
    const view=page.getByRole('button',{name:'View a real receipt'});
    const box=await view.boundingBox();
    assert.ok(box&&box.y+box.height<=page.viewportSize().height);
    assert.equal(await page.locator('#year-end-packet').isVisible(),false);
    if(process.env.REPORT_SCREENSHOT_DIR)await page.screenshot({path:require('node:path').join(process.env.REPORT_SCREENSHOT_DIR,'lookup-'+width+'.png'),fullPage:true});
    assert.equal(await page.getByText(/After a Jupiter sale, approve the separate receipt/).isVisible(),false);
    await page.getByLabel('Transaction signature').fill(a);
    await view.click();
    await page.getByText('22.308083 deBridge',{exact:true}).waitFor();
    const detail=page.getByRole('region',{name:'Verified mainnet example'});
    assert.match(await detail.innerText(),/example/i);
    for(const value of ['0.005338698 SOL','0.000086895 SOL','0.00203928 SOL','+0.007291083 SOL']){
      assert.ok(await detail.getByText(value,{exact:true}).isVisible(),value);
    }
    assert.match(await detail.innerText(),/USD.*\$100\.00 per SOL/);
    assert.equal(await detail.getByRole('link',{name:'Sale transaction'}).getAttribute('href'),'https://explorer.solana.com/tx/'+swap);
    assert.equal(await detail.getByRole('link',{name:'Receipt transaction'}).getAttribute('href'),'https://explorer.solana.com/tx/'+example);
    assert.equal(await detail.evaluate(element=>document.activeElement===element),true);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    if(process.env.REPORT_SCREENSHOT_DIR)await page.screenshot({path:require('node:path').join(process.env.REPORT_SCREENSHOT_DIR,'example-'+width+'.png'),fullPage:true});
    const packet=await openTaxRecords(page);
    assert.ok(await packet.getByRole('button',{name:'Disposal records JSON'}).isEnabled());
    assert.deepEqual(requests.map(req=>req.path),['/api/report']);
    assert.deepEqual(requests[0].body.signatures,[example]);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    if(width===375){
      const region=packet.getByRole('region',{name:'Included disposal records'});
      assert.equal(await region.evaluate(element=>element.scrollWidth<=element.clientWidth),true);
      assert.ok((await packet.getByText('Use CoinGecko wallet-estimate basis',{exact:false}).boundingBox()).height<70);
    }
    assert.deepEqual(errors,[]);
    if(process.env.REPORT_SCREENSHOT_DIR){
      await packet.screenshot({path:require('node:path').join(process.env.REPORT_SCREENSHOT_DIR,'receipt-'+width+'.png')});
    }
    await findYear(packet).click();
    assert.equal(await packet.getByRole('alert').innerText(),'Enter a valid Solana wallet address.');
  }finally{await context.close();}
}

async function checkYearValidation(browser){
  const {context,page,requests}=await setup(browser,width,'2026-01-02',{wallet,year:2027,signatures:[a],scannedSignatures:1,pagesScanned:1,truncated:false,truncatedReason:null,unresolvedCandidates:[]});
  try{
    const packet=await openTaxRecords(page);
    await packet.getByRole('textbox',{name:/Receipt signatures/}).fill(a);
    await packet.getByRole('button',{name:'Build disposal packet'}).click();
    await packet.getByText('1 disposal record · USD',{exact:true}).waitFor();
    await packet.getByRole('textbox',{name:'Wallet address'}).fill(wallet);
    await packet.getByRole('spinbutton',{name:'Year (UTC)'}).fill('2019');
    await findYear(packet).click();
    await packet.getByRole('alert').getByText(/valid calendar year/).waitFor();
    assert.equal(await packet.getByRole('button',{name:'Disposal records JSON'}).count(),0);
    assert.equal(requests.length,1);
    await packet.getByRole('spinbutton',{name:'Year (UTC)'}).fill('2027');
    await findYear(packet).click();
    await packet.getByRole('alert').getByText(/could not be verified for this wallet and disposal year/).waitFor();
    assert.equal(await packet.getByRole('button',{name:'Disposal records JSON'}).count(),0);
    assert.deepEqual(requests.map(r=>r.path),['/api/report','/api/receipts','/api/report']);
  }finally{await context.close();}
}

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true});
  const checks=[
    ['burn totals precede evidence and all five exports',()=>checkBurn(browser)],
    ['example errors stay visible with tax records closed',()=>checkExampleError(browser)],
    ['a swap with unknown proceeds uses neutral receipt copy and no combined amount',()=>checkUnknownProceeds(browser)],
    ['the signed-out example uses neutral receipt copy when its proceeds are unknown',()=>checkUnknownExampleProceeds(browser)],
    ['selected-packet privacy, stale basis, identical downloads and failed wallet search',()=>checkPacket(browser)],
    ['a saved acquisition date can be repaired without downloading a stale packet',()=>checkSavedDateRepair(browser)],
    ['invalid and out-of-period wallet-year results keep downloads unavailable',()=>checkYearValidation(browser)],
    ['a partial scan keeps coverage and unresolved receipts with the packet until the wallet or year changes',()=>checkIncompleteHistory(browser)],
    ['editing the year during discovery discards the stale search',()=>checkEditedDuringSearch(browser,'history')],
    ['editing the year while a discovered packet is built discards the stale report',()=>checkEditedDuringSearch(browser,'report')],
    ...[...new Set([width,375])].map(size=>[`one-action signed-out example at ${size} px`,()=>checkExample(browser,size)]),
  ];
  let failed=0;
  try{
    for(const [name,run] of checks){
      try{await run();console.log('PASS '+name);}
      catch(error){failed++;console.error('FAIL '+name+'\n'+error);}
    }
  }finally{await browser.close();}
  console.log(checks.length-failed+'/'+checks.length+' receipt browser scenarios passed.');
  process.exitCode=failed?1:0;
})().catch(error=>{console.error(error);process.exitCode=1;});
