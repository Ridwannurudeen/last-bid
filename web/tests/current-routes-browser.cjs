const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');

const signature='2'.repeat(88);
const mint='So11111111111111111111111111111111111111112';
const at='2026-12-14T14:25:00.000Z';
const value={lamports:'1000000',valueMicros:'100000',status:'priced',complete:true};
const csv='kind,mint\nsale,'+mint+'\n';
const pdf=Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64');
// Browser fixtures exercise the UI boundaries. They do not represent a chain read.
const packet={schema:'last-bid-exit-export/1',cluster:'mainnet-beta',currency:'usd',statement:'Browser test fixture',
  attribution:'Price data by CoinGecko API',
  records:[{kind:'jupiter-exit',mint,sale:{at},receipt:{signature,at},
    fiat:{values:{proceeds:value,proceedsWithDeposit:value,fees:value,deposit:value},
      basis:{status:'unknown',valueMicros:null},gainLossBeforeFeesMicros:null}}],
  totals:{records:1,proceeds:value,fees:value,deposit:value,proceedsWithDeposit:null},
  downloads:{csv,pdf,'8949-csv':csv,'8949-pdf':pdf}};

async function tabTo(page,target){
  for(let i=0;i<100;i++){
    if(await target.evaluate(element=>element===document.activeElement))return;
    await page.keyboard.press('Tab');
  }
  assert.fail('Tab did not reach '+await target.evaluate(el=>el.getAttribute('aria-label')||el.textContent));
}

function contrast(foreground,background){
  const luminance=color=>color.match(/[\d.]+/g).slice(0,3).map(x=>{
    const channel=Number(x)/255;
    return channel<=.04045?channel/12.92:((channel+.055)/1.055)**2.4;
  }).reduce((sum,channel,i)=>sum+channel*[.2126,.7152,.0722][i],0);
  const values=[luminance(foreground),luminance(background)].sort((a,b)=>b-a);
  return (values[0]+.05)/(values[1]+.05);
}

async function checkHeaderWallet(page,base,capture){
  const address='1'.repeat(32),scans=[];
  await page.addInitScript(address=>{
    const account={address,publicKey:new Uint8Array(32),chains:['solana:mainnet'],features:['solana:signTransaction']};
    const wallet={name:'Phantom',version:'1.0.0',icon:'data:image/svg+xml;base64,',chains:account.chains,
      get accounts(){return sessionStorage.getItem('authorized')?[account]:[];},
      features:{
        'standard:connect':{connect:async()=>{sessionStorage.setItem('authorized','yes');return {accounts:wallet.accounts};}},
        'standard:disconnect':{disconnect:async()=>sessionStorage.removeItem('authorized')},
        'standard:events':{on:()=>()=>{}},
        'solana:signTransaction':{supportedTransactionVersions:['legacy'],signTransaction:()=>{throw Error('No signing in the header.');}},
      }};
    window.addEventListener('wallet-standard:app-ready',event=>event.detail.register(wallet));
  },address);
  await page.route(base+'/api/scan?*',route=>{
    const wallet=new URL(route.request().url()).searchParams.get('wallet');
    scans.push(wallet);
    return route.fulfill({json:{wallet,mode:'mainnet-readonly',rows:[],notes:[],tokenAccounts:0}});
  });
  await page.route(base+'/api/sell-tx',route=>route.fulfill({json:{clusters:{},maxAssets:1}}));
  await page.route(base+'/api/reclaim?*',route=>route.fulfill({status:503,json:{}}));
  await page.goto(base);
  const header=page.getByRole('banner');
  const connect=header.getByRole('button',{name:/^Connect( wallet)?$/});
  const chip=header.getByRole('button',{name:'1111…1111'});
  await connect.click();
  await header.getByRole('button',{name:'Phantom'}).click();
  await chip.click();
  assert.equal(new URL(page.url()).pathname,'/');
  await header.getByText(address,{exact:true}).waitFor();
  await header.getByRole('button',{name:'Copy address'}).click();
  await page.waitForFunction(async value=>await navigator.clipboard.readText()===value,address);
  await capture('wallet-menu');
  await page.keyboard.press('Escape');
  await header.getByRole('link',{name:'Receipts'}).click();
  await page.waitForURL('**/receipts');
  await chip.waitFor();
  assert.deepEqual(scans,[]);
  await page.reload();
  await chip.click();
  await header.getByRole('link',{name:'Check my wallet'}).click();
  await page.locator('.wallet-panel .wallet-label').waitFor();
  await page.getByText('No positive-balance holdings were returned.').waitFor();
  assert.deepEqual(scans,[address]);
  await page.getByLabel('Public wallet address').fill(mint);
  await page.locator('.hero-form button').click();
  await page.getByText('No positive-balance holdings were returned.').waitFor();
  await chip.click();
  await header.getByRole('button',{name:'Disconnect'}).click();
  await connect.click();
  await header.getByRole('button',{name:'Phantom'}).click();
  await chip.waitFor();
  assert.equal(await page.getByLabel('Public wallet address').inputValue(),mint);
  assert.deepEqual(scans,[address,mint],'connecting preserves the other public address');
  await chip.click();
  await header.getByRole('link',{name:'Check my wallet'}).click();
  await page.locator('.wallet-panel .wallet-label').waitFor();
  await page.getByText('No positive-balance holdings were returned.').waitFor();
  assert.deepEqual(scans,[address,mint,address]);
  await chip.click();
  await header.getByRole('button',{name:'Disconnect'}).click();
  await connect.waitFor();
  await page.goto(base+'/check');
  await connect.click();
  await header.getByRole('button',{name:'Phantom'}).click();
  await page.locator('.wallet-panel .wallet-label').waitFor();
  await page.getByText('No positive-balance holdings were returned.').waitFor();
  assert.deepEqual(scans,[address,mint,address,address],'connecting on Check loads holdings directly');
  await page.evaluate(()=>sessionStorage.removeItem('authorized'));
  await page.reload();
  await connect.waitFor();
  await page.waitForLoadState('networkidle');
  assert.equal(await chip.count(),0,'a stored brand cannot restore a revoked account');
  assert.equal(scans.length,4);
}

async function checkCurrentRoutes(browser,base,output){
  for(const width of [1440,375]){
    const context=await browser.newContext({viewport:{width,height:width===375?812:1000},
      isMobile:width===375,hasTouch:width===375,reducedMotion:'reduce',acceptDownloads:true,
      permissions:['clipboard-read','clipboard-write'],serviceWorkers:'block'});
    const errors=[],apiCalls=[],packetBodies=[];
    try{
      const origin=new URL(base).origin;
      await context.route('**/*',async route=>{
        const url=new URL(route.request().url());
        if(url.origin!==origin)return route.abort();
        if(!url.pathname.startsWith('/api/'))return route.continue();
        apiCalls.push(url.pathname);
        if(url.pathname==='/api/receipt'){
          assert.equal(url.searchParams.get('signature'),signature);
          assert.equal(url.searchParams.get('cluster'),'mainnet-beta');
          return route.fulfill({json:{signature,cluster:'mainnet-beta',evidenceHash:'a'.repeat(64)}});
        }
        if(url.pathname==='/api/report'){
          const body=route.request().method()==='POST'?route.request().postDataJSON():null;
          if(body){
            assert.deepEqual(body.signatures,[signature]);
            assert.equal(body.includeDownloads,true);
            packetBodies.push(body);
          }
          else assert.equal(url.searchParams.get('signature'),signature);
          const format=body?.format??url.searchParams.get('format');
          if(format==='json')return route.fulfill({json:packet});
          assert.equal(format,'csv');
          return route.fulfill({body:csv,headers:{'content-type':'text/csv','content-disposition':'attachment; filename=fixture.csv'}});
        }
        errors.push('Unexpected API request '+url.pathname);
        return route.abort();
      });
      const page=await context.newPage();
      page.setDefaultTimeout(5000);
      page.on('pageerror',error=>errors.push(error.message));
      const nav=page.getByRole('navigation',{name:'Pages'});
      const footer=page.getByRole('contentinfo');
      const capture=async name=>{
        const {viewport,documentWidth}=await page.evaluate(()=>({viewport:innerWidth,documentWidth:document.documentElement.scrollWidth}));
        assert.equal(viewport,width,width+'px '+name+' keeps the browser at its intended viewport width');
        assert.ok(documentWidth<=width,width+'px '+name+' has no horizontal page overflow');
        if(output)await page.screenshot({path:join(output,name+'-'+width+'.png'),fullPage:true});
      };
      await page.goto(base);
      const header=page.getByRole('banner');
      const headerLaunch=header.getByRole('link',{name:'Launch app',exact:true});
      assert.equal(await headerLaunch.getAttribute('href'),'/check');
      await header.getByRole('button',{name:/^Connect( wallet)?$/}).waitFor();
      const hero=page.locator('.landing-hero');
      await hero.getByRole('heading',{level:1,name:'Before you throw away a Solana token, see what someone will pay for it.',exact:true}).waitFor();
      await hero.getByText('Paste a public wallet address. See whether selling beats burning after fees and what you could get back while keeping your tokens.',{exact:true}).waitFor();
      const primary=hero.getByRole('link',{name:'Launch app',exact:true});
      const exampleLink=hero.getByRole('link',{name:'Try a real example',exact:true});
      for(const action of [primary,exampleLink]){
        const box=await action.boundingBox();
        assert.ok(box&&box.y>=0&&box.y+box.height<=page.viewportSize().height,'first-screen action stays in the viewport');
      }
      await page.locator('#how-it-works').getByRole('heading',{name:'From public address to verified verdict'}).waitFor();
      for(const figure of ['+0.007291083 SOL','+0.063623308 SOL','+0.000674475 SOL']){
        await page.locator('#real-sale-title').getByText(figure,{exact:true}).waitFor();
      }
      for(const href of ['/check','/receipts','/how-it-works','/privacy','/terms']){
        assert.ok(await page.getByRole('main').locator(`a[href="${href}"]`).count()>=1,'landing links to '+href);
      }
      const attribution=page.getByRole('main').getByRole('link',{name:'Data: CoinGecko',exact:true});
      const checkAttribution=async()=>{
        await attribution.first().waitFor();
        for(const source of await attribution.all()){
          assert.match(new URL(await source.getAttribute('href')).hostname,/(^|\.)coingecko\.com$/);
          assert.ok(await source.evaluate(el=>parseFloat(getComputedStyle(el).fontSize)>=10),'CoinGecko attribution is at least 10px');
        }
      };
      await checkAttribution();
      await capture('landing');
      await tabTo(page,exampleLink);
      assert.equal(await exampleLink.evaluate(el=>getComputedStyle(el).outlineStyle),'solid');
      if(width===1440){
        await exampleLink.hover();
        const colors=await exampleLink.evaluate(el=>{const s=getComputedStyle(el);return [s.color,s.backgroundColor];});
        assert.ok(contrast(...colors)>=4.5,'dark hero example text passes 4.5:1 on hover');
      }
      for(const name of ['Sale','Receipt']){
        const link=page.getByRole('link',{name:new RegExp('^'+name+' transaction on Solana Explorer')});
        const proof=page.locator('.proof-signature').filter({has:link});
        const full=new URL(await link.getAttribute('href')).pathname.split('/').pop();
        assert.match(full,/^[1-9A-HJ-NP-Za-km-z]{80,90}$/);
        assert.ok((await link.innerText()).length<full.length);
        const copy=proof.getByRole('button',{name:'Copy '+name.toLowerCase()+' signature'});
        await tabTo(page,copy);
        await page.keyboard.press('Enter');
        await proof.getByRole('status').getByText('Signature copied.').waitFor();
        await page.waitForFunction(async value=>await navigator.clipboard.readText()===value,full);
      }
      await tabTo(page,exampleLink);
      await page.keyboard.press('Enter');
      await page.waitForURL('**/check?example=1');
      const example=page.locator('#example');
      const tag=example.getByText(/Recorded check .* Unsigned/);
      await tag.waitFor();
      const heading=example.getByRole('heading',{name:'Same market signals, different decisions'});
      await heading.and(page.locator(':focus')).waitFor();
      const close=example.getByRole('button',{name:'Close example'});
      for(const element of [tag,close,example.getByRole('heading',{name:'What the check found'})]){
        const box=await element.boundingBox();
        assert.ok(box&&box.y>=0&&box.y+box.height<=page.viewportSize().height,'recording label, heading and Close button stay inside the viewport on entry');
      }
      const rows=example.locator('.result-row');
      assert.equal(await rows.count(),2);
      assert.equal(await rows.locator('details[open]').count(),0);
      await rows.getByText(/^Selling could earn you .* more than burning\.$/).waitFor();
      await rows.getByText(/^Selling could return .* less than burning\.$/).waitFor();
      await example.getByRole('link',{name:'CoinGecko API'}).first().waitFor();
      await capture('example');
      const why=example.locator('.result-body > details.verdict-details > summary');
      assert.equal(await why.innerText(),'Why this result?');
      await tabTo(page,why);
      await page.keyboard.press('Enter');
      const all=example.getByRole('button',{name:/^All with a buyer/});
      await tabTo(page,all);
      await page.keyboard.press('Enter');
      await example.getByRole('heading',{name:'4 balances were worth a second look.'}).waitFor();
      const small=example.getByRole('button',{name:/^Small markets/});
      await tabTo(page,small);
      await page.keyboard.press('Enter');
      assert.equal(await small.getAttribute('aria-pressed'),'true');
      await heading.waitFor();
      assert.equal(await rows.count(),2);
      await rows.filter({hasText:'Stockcat'}).waitFor();
      await rows.filter({hasText:'people out of resources'}).waitFor();
      await capture('small-markets');
      assert.deepEqual(apiCalls,[],'recorded example makes no API calls');

      await page.goto(base+'/check');
      await page.getByLabel('Public wallet address').waitFor();
      await capture('check');
      await tabTo(page,nav.getByRole('link',{name:'How it works'}));
      await page.keyboard.press('Enter');
      await page.waitForURL('**/how-it-works');
      const comparison=page.getByText('Show comparison details',{exact:true}).first();
      await tabTo(page,comparison);
      await page.keyboard.press('Enter');
      await page.getByText('Recorded purchase cost',{exact:true}).first().waitFor();
      await checkAttribution();
      await capture('how-it-works');
      await tabTo(page,nav.getByRole('link',{name:'Receipts'}));
      await page.keyboard.press('Enter');
      await page.waitForURL('**/receipts');
      await page.getByRole('heading',{name:'Find a receipt',exact:true}).waitFor();
      await page.getByRole('button',{name:'View a real receipt',exact:true}).waitFor();
      const summary=page.getByText('Tax records and downloads',{exact:true});
      const tax=page.locator('details').filter({has:summary});
      assert.equal(await tax.getAttribute('open'),null);
      await capture('receipt-lookup');
      const input=page.getByLabel('Transaction signature');
      await tabTo(page,input);
      await page.keyboard.insertText(signature);
      await tabTo(page,page.getByRole('button',{name:'Find record',exact:true}));
      await page.keyboard.press('Enter');
      await page.getByText(/Finalized on /).waitFor();
      assert.equal(await tax.getAttribute('open'),null);
      await tabTo(page,summary);
      await page.keyboard.press('Enter');
      await tax.getByRole('link',{name:'Evidence package',exact:true}).waitFor();
      await tax.locator('.report-preview').waitFor();
      const lookupCsv=tax.getByRole('link',{name:'Disposal record CSV',exact:true});
      await tabTo(page,lookupCsv);
      const lookupUrl=new URL(await lookupCsv.getAttribute('href'),base);
      assert.equal(lookupUrl.pathname,'/api/report');
      assert.equal(lookupUrl.searchParams.get('signature'),signature);
      assert.equal(lookupUrl.searchParams.get('format'),'csv');
      assert.notEqual(await lookupCsv.getAttribute('download'),null);
      const signatures=tax.locator('#year-end-packet').getByLabel(/Receipt signatures \(one per line/);
      await tabTo(page,signatures);
      await page.keyboard.insertText(signature);
      await tabTo(page,page.getByRole('button',{name:'Build disposal packet'}));
      await page.keyboard.press('Enter');
      const records=page.getByRole('region',{name:'Included disposal records'});
      const basis=records.getByRole('textbox',{name:/Cost basis amount/});
      await basis.waitFor();
      assert.equal(await records.getByRole('table').count(),1,'disposal records retain their accessible table role');
      assert.equal(await records.getByRole('columnheader',{name:'Proceeds',exact:true}).count(),1);
      if(width===375){
        assert.ok(await records.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'disposal records fit without sideways scrolling');
        const row=records.getByRole('row').last();
        const cells=await row.getByRole('cell').evaluateAll(els=>els.map(el=>el.getBoundingClientRect().toJSON()));
        assert.ok(cells[3].top>=cells[2].bottom,'disposal details stack at 375px');
        const session=await context.newCDPSession(page);
        const {nodes}=await session.send('Accessibility.getFullAXTree');
        await session.detach();
        const region=nodes.find(node=>node.role?.value==='region'&&node.name?.value==='Included disposal records');
        assert.ok(region&&nodes.some(node=>node.parentId===region.nodeId&&node.role?.value==='table'),
          'Chromium exposes the stacked records as a table to assistive technology');
      }
      await tabTo(page,basis);
      await page.keyboard.insertText('1.25');
      assert.equal(await basis.inputValue(),'1.25');
      const download=page.getByRole('button',{name:'Disposal records CSV',exact:true});
      assert.equal(await download.isDisabled(),true,'editing basis invalidates the calculated download');
      await tabTo(page,page.getByRole('button',{name:'Recalculate with entered basis'}));
      await page.keyboard.press('Enter');
      await tabTo(page,download);
      const [file]=await Promise.all([page.waitForEvent('download'),page.keyboard.press('Enter')]);
      assert.equal(file.suggestedFilename(),'last-bid-disposal-records.csv');
      assert.equal(readFileSync(await file.path(),'utf8'),csv);
      assert.equal(packetBodies.length,2,'download uses the recalculated packet already in the browser');
      assert.deepEqual(packetBodies[1].userBasis,{[signature]:{micros:'1250000',currency:'usd',acquiredAt:null}});
      for(const name of ['Disposal records PDF','Disposal records JSON','Form 8949-style worksheet CSV','Form 8949-style worksheet PDF']){
        assert.equal(await page.getByRole('button',{name,exact:true}).isVisible(),true);
      }
      await checkAttribution();
      await capture('receipts');
      for(const [path,title] of [['privacy',/privacy/i],['terms',/terms/i]]){
        const link=footer.getByRole('link',{name:title});
        assert.equal(await link.getAttribute('href'),'/'+path);
        await tabTo(page,link);
        await page.keyboard.press('Enter');
        await page.waitForURL('**/'+path);
        await page.getByRole('heading',{level:1,name:title}).waitFor();
        assert.match(await page.content(),/<!--\s*DRAFT-FOR-OWNER-REVIEW\s*-->/);
        await capture(path);
      }
      await checkHeaderWallet(page,base,capture);
      assert.deepEqual(errors,[]);
      console.log('Current routes passed at '+width+'px (landing, check, example, small markets, methodology, populated receipts, privacy, terms).');
    }finally{await context.close();}
  }
}

module.exports={checkCurrentRoutes};
