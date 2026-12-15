// Signed-out fixture checks. Run against a local Last Bid server and point PLAYWRIGHT_MODULE
// at the installed Playwright or playwright-core module. All application API reads are stubbed.
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');

const base=process.env.LAST_BID_TEST_URL||'http://127.0.0.1:3000';
const example='ZGA7yXgze2vwooDDTTr7s1kHdc197ZBGYZNtH8hS7KQuvkJhkAm1GGLo3j9SH8TP1jYYF3FhFYfUR9ByfVu5fba';
const swap='kZJXCZHw9ggUb7Zzt26eN34Jnuk1NtpRezvcdDK1AU6oiTHdfBLrmQF4Xjnx5ZTCrnqniWwC5rJ5ZifUHuFYSSf';
const a='4'.repeat(88),b='5'.repeat(88);
const wallet='11111111111111111111111111111111',mint='So11111111111111111111111111111111111111112';
const exampleMint='DBRiDgJAMsM95moTzJs7M9LnkGErpbv9v6CUR1DXnUu5';
const at='2026-12-14T12:00:00.000Z';

async function setup(browser,width,savedDate='2026-01-02',history=null){
  const {reportHandler}=await import('../lib/server/report-handler.ts');
  const {MarketSources}=await import('../lib/server/report-sources.ts');
  const handle=reportHandler({
    getEvidence:async()=>null,
    exits:{read:async signature=>({kind:'jupiter-exit',cluster:'mainnet-beta',signature,swapSignature:signature===example?swap:'6'+signature.slice(1),
      wallet,mint:signature===example?exampleMint:mint,source:wallet,amount:'22308083',decimals:6,evidenceHash:'a'.repeat(64),netSolChangeLamports:'7291083',
      swap:{at,feeLamports:'81895',solChangeLamports:'5256803',otherRefundLamports:'0',otherRefundPump:false},
      close:{at,feeLamports:'5000',solChangeLamports:'2034280'}}),durable:()=>false},
    newMarket:()=>Object.assign(new MarketSources(),{settle:async()=>({at,priceMicros:'100000000',url:'https://pro-api.coingecko.com/api/v3/coins/solana/market_chart/range'})}),
  });
  const context=await browser.newContext({viewport:{width,height:900},acceptDownloads:true,reducedMotion:'reduce'});
  const page=await context.newPage();
  const requests=[],errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  await page.addInitScript(({a,b,savedDate})=>localStorage.setItem('last-bid:user-basis:v1',JSON.stringify({
    [a]:{amount:'1.25',currency:'usd',acquiredAt:savedDate},
    [b]:{amount:'99.99',currency:'usd',acquiredAt:'2026-01-03'},
  })),{a,b,savedDate});
  await page.route('**/api/**',async route=>{
    const req=route.request();
    const path=new URL(req.url()).pathname;
    const body=req.postDataJSON();
    requests.push({path,body});
    if(path==='/api/receipts'&&history)return route.fulfill({json:history});
    if(path!=='/api/report')return route.fulfill({status:503,json:{error:'Fixture history search failed.'}});
    const res=await handle(new Request(req.url(),{method:req.method(),headers:req.headers(),
      ...(body?{body:JSON.stringify(body)}:{})}));
    await route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:await res.text()});
  });
  await page.goto(base+'/receipts');
  return {context,page,requests,errors};
}

async function checkSavedDateRepair(browser){
  const {context,page,errors}=await setup(browser,1280,'2027-01-01');
  try{
    const packet=page.locator('#year-end-packet');
    await packet.getByRole('textbox',{name:/Receipt signatures/}).fill(a);
    await packet.getByRole('button',{name:'Build disposal packet'}).click();
    await packet.getByRole('alert').getByText(/acquisition date/i).waitFor();
    const date=packet.getByLabel(/Acquisition date for/);
    await date.waitFor();
    assert.ok(await packet.getByRole('button',{name:'Disposal records JSON'}).isDisabled());
    await date.fill('2026-02-01');
    await packet.getByRole('button',{name:'Recalculate with entered basis'}).click();
    await packet.getByRole('cell',{name:'$1.25',exact:true}).waitFor();
    assert.ok(await packet.getByRole('button',{name:'Disposal records JSON'}).isEnabled());
    assert.deepEqual(errors,[]);
  }finally{await context.close();}
}

async function checkPacket(browser){
  const {context,page,requests,errors}=await setup(browser,1280);
  try{
    const packet=page.locator('#year-end-packet');
    await packet.getByRole('textbox',{name:/Receipt signatures/}).fill(a);
    await packet.getByRole('button',{name:'Build disposal packet'}).click();
    await packet.getByText('1 disposal record · USD',{exact:true}).waitFor();
    assert.deepEqual(Object.keys(requests[0].body.userBasis),[a]);
    assert.ok(await packet.getByRole('cell',{name:'$1.25',exact:true}).isVisible());
    await packet.getByRole('textbox',{name:/Cost basis amount/}).fill('2.50');
    assert.equal(await packet.getByRole('cell',{name:'$1.25',exact:true}).count(),0);
    assert.ok(await packet.getByRole('button',{name:'Disposal records JSON'}).isDisabled());
    await packet.getByRole('button',{name:'Recalculate with entered basis'}).click();
    await packet.getByRole('cell',{name:'$2.50',exact:true}).waitFor();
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
    await packet.getByRole('button',{name:'Find all records for year'}).click();
    await packet.getByRole('alert').getByText('Fixture history search failed.').waitFor();
    assert.equal(await packet.getByRole('button',{name:'Disposal records JSON'}).count(),0);
    assert.deepEqual(errors,[]);
  }finally{await context.close();}
}

async function checkExample(browser,width){
  const {context,page,requests,errors}=await setup(browser,width);
  try{
    const packet=page.locator('#year-end-packet');
    await packet.getByRole('button',{name:'Load real 2026 mainnet packet'}).click();
    await packet.getByText('22.308083 deBridge',{exact:true}).waitFor();
    const detail=packet.getByRole('region',{name:'Verified mainnet example'});
    for(const value of ['0.005338698 SOL','0.000086895 SOL','0.00203928 SOL','+0.007291083 SOL']){
      assert.ok(await detail.getByText(value,{exact:true}).isVisible(),value);
    }
    assert.match(await detail.innerText(),/USD.*\$100\.00 per SOL/);
    assert.equal(await detail.getByRole('link',{name:'Sale transaction'}).getAttribute('href'),'https://explorer.solana.com/tx/'+swap);
    assert.equal(await detail.getByRole('link',{name:'Receipt transaction'}).getAttribute('href'),'https://explorer.solana.com/tx/'+example);
    assert.ok(await packet.getByRole('button',{name:'Disposal records JSON'}).isEnabled());
    assert.deepEqual(requests.map(req=>req.path),['/api/report']);
    assert.deepEqual(requests[0].body.signatures,[example]);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    assert.equal(await detail.evaluate(element=>document.activeElement===element),true);
    if(width===375){
      const region=packet.getByRole('region',{name:'Included disposal records'});
      assert.equal(await region.evaluate(element=>element.scrollWidth<=element.clientWidth),true);
      assert.ok((await packet.getByText('Use CoinGecko wallet-estimate basis',{exact:false}).boundingBox()).height<70);
    }
    assert.deepEqual(errors,[]);
    if(process.env.REPORT_SCREENSHOT_DIR){
      await packet.screenshot({path:require('node:path').join(process.env.REPORT_SCREENSHOT_DIR,'receipt-'+width+'.png')});
    }
  }finally{await context.close();}
}

async function checkYearValidation(browser){
  const {context,page,requests}=await setup(browser,1280,'2026-01-02',{wallet,year:2027,signatures:[a],scannedSignatures:1,truncated:false});
  try{
    const packet=page.locator('#year-end-packet');
    await packet.getByRole('textbox',{name:/Receipt signatures/}).fill(a);
    await packet.getByRole('button',{name:'Build disposal packet'}).click();
    await packet.getByText('1 disposal record · USD',{exact:true}).waitFor();
    await packet.getByRole('textbox',{name:'Wallet address'}).fill(wallet);
    await packet.getByRole('spinbutton',{name:'Year (UTC)'}).fill('2019');
    await packet.getByRole('button',{name:'Find all records for year'}).click();
    await packet.getByRole('alert').getByText(/valid calendar year/).waitFor();
    assert.equal(await packet.getByRole('button',{name:'Disposal records JSON'}).count(),0);
    assert.equal(requests.length,1);
    await packet.getByRole('spinbutton',{name:'Year (UTC)'}).fill('2027');
    await packet.getByRole('button',{name:'Find all records for year'}).click();
    await packet.getByRole('alert').getByText(/could not be verified for this wallet and disposal year/).waitFor();
    assert.equal(await packet.getByRole('button',{name:'Disposal records JSON'}).count(),0);
    assert.deepEqual(requests.map(r=>r.path),['/api/report','/api/receipts','/api/report']);
  }finally{await context.close();}
}

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true});
  const checks=[
    ['selected-packet privacy, stale basis, identical downloads and failed wallet search',()=>checkPacket(browser)],
    ['a saved acquisition date can be repaired without downloading a stale packet',()=>checkSavedDateRepair(browser)],
    ['invalid and out-of-period wallet-year results keep downloads unavailable',()=>checkYearValidation(browser)],
    ['one-action signed-out example at 1280 px',()=>checkExample(browser,1280)],
    ['one-action signed-out example at 375 px',()=>checkExample(browser,375)],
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
