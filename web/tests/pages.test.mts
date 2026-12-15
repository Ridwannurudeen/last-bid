import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync,readFileSync} from 'node:fs';
import {EXIT_KEY,LARGE_SALE_LAMPORTS,connectWalletMessage,exitStage,largeSale,largeSaleWarning,saleSteps} from '../ui/journey.ts';
import {checkItem,exitRecovery,recordedItems,summarizeChecks} from '../ui/model.ts';
import type {RecordedCheck} from '../ui/model.ts';

// The page tests read source files and call pure functions. Nothing here signs, sends or reads the network.
const read=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const between=(text:string,from:string,to:string)=>{const a=text.indexOf(from),b=text.indexOf(to,a+from.length);assert.ok(a>=0&&b>a,from);return text.slice(a,b).replace(/^\s*\/\/.*$/gm,'');};

test('the draft privacy policy discloses packet transmission, hash lookups, preparation archives and the sale index',()=>{
  const page=read('app/privacy/page.tsx');
  assert.ok(page.includes('<!-- DRAFT-FOR-OWNER-REVIEW -->'));
  const section=between(page,'What goes to Last Bid','</section>');
  const paragraphs=Array.from(section.matchAll(/<p>([^<]+)<\/p>/g),match=>match[1]);
  assert.deepEqual(paragraphs.slice(1),[
    'When you calculate a disposal packet, including after a wallet history search, your browser sends the selected receipt signatures, report settings and applicable saved cost basis entries to Last Bid. The server uses these to generate the packet. Downloading the calculated packet uses the copy already returned to your browser.',
    'Last Bid briefly caches wallet checks. During that time, someone with the evidence hash may retrieve the checked wallet address, token account, mint, balance and supporting observations. The public mint feed excludes wallet and token account addresses.',
    'When enabled, the evidence archive stores sale and burn preparation records in Upstash Redis, including public addresses and quote information. This can happen before you sign, even if you never complete the transaction. Archived records can be retrieved by their hash. Last Bid does not set an automatic expiration on these archive entries.',
    'Last Bid may also maintain an index of finalized program sales using public transaction and account information.',
  ]);
});

test('every page exists and the layout carries the shared header and footer',()=>{
  for(const page of ['app/page.tsx','app/check/page.tsx','app/receipts/page.tsx','app/how-it-works/page.tsx'])assert.ok(existsSync(new URL('../'+page,import.meta.url)),page);
  const layout=read('app/layout.tsx');
  assert.match(layout,/<SiteHeader\/>\{children\}<SiteFooter\/>/);
  const chrome=read('ui/chrome.tsx');
  for(const href of ['/check','/receipts','/how-it-works'])assert.ok(chrome.includes("href:'"+href+"'"),href);
  assert.match(chrome,/path==='\/'&&<Link className="primary head-launch" href="\/check">Launch app<\/Link>/,'the header shows Launch app on the landing page');
  assert.match(chrome,/localStorage\.getItem\(EXIT_KEY\)/,'the header offers to finish a saved sale');
  assert.doesNotMatch(chrome,/setItem|removeItem|signTransaction|fetch\(/,'the header only reads whether a saved sale exists');
});

test('the landing page carries plain language, how it works, three traps/answers, expandable numbers, pilot, real mainnet proofs, front-door links, and attribution',()=>{
  const landing=read('app/page.tsx');
  assert.match(landing,/Before you throw away a Solana token, see what someone will pay for it/);
  assert.match(landing,/Paste a public wallet address\. See whether selling beats burning after fees and what you could get back while keeping your tokens/);
  assert.match(landing,/id="how-it-works"/);
  assert.match(landing,/From public address to verified verdict/);
  assert.match(landing,/Scan without connecting/);
  assert.match(landing,/Jupiter Swap v2/);
  assert.match(landing,/SIMULATE BEFORE SIGN/);
  assert.match(landing,/ON-CHAIN RECEIPT/);
  assert.match(landing,/Three ways to lose money cleaning a wallet/);
  assert.match(landing,/Burning tokens that still have buyers/);
  assert.match(landing,/Taking sales that lose after fees/);
  assert.match(landing,/Burning just to get the deposit back/);
  assert.match(landing,/The three answers/);
  assert.match(landing,/Keep and reclaim the extra deposit/);
  assert.match(landing,/<details className="verdict-details"><summary>See the numbers<\/summary>/);
  assert.match(landing,/1,346,200/);assert.match(landing,/2,758/);assert.match(landing,/5,248/);
  assert.match(landing,/<strong>4 of 5<\/strong>/);assert.match(landing,/<strong>1 of 5<\/strong>/);
  assert.match(landing,/Small sample, not proof/);
  assert.match(landing,/kZJXCZHw9ggUb7Zzt26eN34Jnuk1NtpRezvcdDK1AU6oiTHdfBLrmQF4Xjnx5ZTCrnqniWwC5rJ5ZifUHuFYSSf/);
  assert.match(landing,/ZGA7yXgze2vwooDDTTr7s1kHdc197ZBGYZNtH8hS7KQuvkJhkAm1GGLo3j9SH8TP1jYYF3FhFYfUR9ByfVu5fba/);
  assert.match(landing,/\+0\.007291083 SOL/);
  assert.match(landing,/\+0\.063623308 SOL/);
  assert.match(landing,/5cSQJWya27acUs3bAFAYWrMGxUu6t6B72t3DjMezQsYmJWB2VvJK7JPAM1pLgTMQpnxbdvY18Dsi9HzBudpJrXaw/);
  assert.match(landing,/2mJNf5F4TqrogftFCgV5rSgpjMQftEN2UZs4eZfi8hX4wtDWWrjBVFWH355MzfjHQ133b9gouP1YdR3DUHkNsoEW/);
  assert.match(landing,/5er2txicWKYm63gEph5PTF6uBTsi17J3sE4kKn3m7KChXRdd8zvXtgyZa4pfafQ4Xaff7HCF8DizZSoxzLt51Zcx/);
  assert.match(landing,/\+0\.000674475 SOL/);
  assert.match(landing,/2nFm2WMVKJpTfX1hBt5kY3EasxY8aaAkGX5trzCe9xik2hKTuTAYnUzkDVbPPXA26kb3Whnyy6zj4wMFWB85CwEc/);
  assert.match(landing,/\/receipts\?signature=/);
  assert.match(landing,/Powered by <a href="https:\/\/www\.coingecko\.com\/en\/api"/);
  assert.match(landing,/href="\/check">Launch app</);
  assert.match(landing,/href="\/check\?example=1">Try a real example</);
  for(const href of ['/check','/receipts','/how-it-works','/privacy','/terms'])assert.ok(landing.includes('href="'+href+'"'),href);
});

test('landing proof separates recorded estimates, the completed sale, and gross surplus',()=>{
  const recording:RecordedCheck=JSON.parse(read('ui/recorded-check.json'));
  const unpriced=summarizeChecks(recordedItems(recording,'no_price'));
  assert.deepEqual([unpriced.checked,unpriced.unpriced,unpriced.clear.length],[7,7,4]);
  const small=summarizeChecks(recordedItems(recording,'small'));
  assert.deepEqual([small.checked,small.clear.length,small.notAhead.length],[2,1,1]);
  const landing=read('app/page.tsx');
  assert.match(landing,/Seven balances without prices/);
  assert.match(landing,/Four had an estimated advantage from selling/);
  assert.match(landing,/One favored selling\. One favored burning/);
  assert.match(landing,/One completed sale with a public receipt/);
  assert.match(landing,/Gross surplus measured in one example wallet before fees/);
  assert.doesNotMatch(landing,/Three measured numbers|true sale result/);
});

test('a missing offer does not recommend burning and BUAD only describes a hypothetical shortcut',()=>{
  const landing=read('app/page.tsx'),how=read('app/how-it-works/page.tsx');
  assert.match(landing,/We couldn[’']t confirm an offer for this balance\. You can keep it or check again/);
  assert.match(landing,/A shortcut using the wallet balance alone would have suggested selling/);
  assert.doesNotMatch(landing,/another tool|when no buyer exists/i);
  assert.doesNotMatch(how,/stored only in this browser/);
});

test('the BUAD explanations distinguish swap loss, total sale cost, and the burn advantage',()=>{
  const copy='The swap lost 144,115 lamports after removing the separate refund. Including the receipt, selling cost 149,115 lamports. Burning cost 5,000 lamports, leaving burning ahead by 144,115.';
  for(const [page,count] of [['app/page.tsx',2],['app/how-it-works/page.tsx',1]] as const){
    const source=read(page);
    assert.equal(source.split(copy).length-1,count,page);
    assert.ok(!source.includes('Estimated sale result on BUAD')&&!source.includes('Sale alone')&&!source.includes('sale alone'),page);
  }
});

test('the guide names the actual burn review action',()=>{
  assert.ok(read('app/how-it-works/page.tsx').includes('Review burn and close'));
});

test('the guide distinguishes the burn memo hash from the optional archived evidence',()=>{
  const guide=read('app/how-it-works/page.tsx');
  assert.ok(guide.includes('memo that commits to an evidence hash'));
  assert.ok(guide.includes('An archived copy of the pre-burn evidence may be available.'));
});

test('the guide gives the age and direction of historical SOL reference prices',()=>{
  assert.ok(read('app/how-it-works/page.tsx').includes('historical SOL reference prices at or before settlement, up to 90 minutes old'));
});

test('the guide limits confirmed purchase priority to qualifying USD evidence with a confirmed purchase',()=>{
  assert.ok(read('app/how-it-works/page.tsx').includes('For USD reports, a confirmed purchase takes priority when it is recorded in qualifying evidence.'));
});

test('public disposal records promise dates only when available',()=>{
  const copy='Verifiable on-chain records with disposal dates when available.';
  for(const [page,count] of [['app/page.tsx',2],['app/how-it-works/page.tsx',1],['app/receipts/page.tsx',1],['ui/receipt-lookup.tsx',1]] as const){
    const source=read(page);
    assert.equal(source.split(copy).length-1,count,page);
    assert.ok(!/dated, verifiable on-chain disposal records/i.test(source),page);
    assert.ok(source.includes('Not tax advice.'),page);
  }
});

test('the terms distinguish receipt approval from conditional closure',()=>{
  assert.ok(read('app/terms/page.tsx').includes('The second approval records the receipt and closes the token account only if the swap left it open.'));
});

test('the long explanation and the evidence live on how-it-works, not on the check page',()=>{
  const how=read('app/how-it-works/page.tsx'),check=read('ui/workbench.tsx');
  assert.match(how,/RecordedCases/);assert.match(how,/id="year-end-records"/);assert.match(how,/Year-end records/);
  assert.match(how,/id="limits"/);assert.match(how,/A simulation is not a fill/);assert.match(how,/Powered by|Token data by <a href="https:\/\/www\.coingecko\.com\/en\/api"/);
  assert.doesNotMatch(check,/className="about"|id="method"|<RecordedCases\/>/);
});

test('the receipt lookup is its own page and only reads finalized transactions',()=>{
  const page=read('app/receipts/page.tsx'),lookup=read('ui/receipt-lookup.tsx');
  assert.match(between(page,'<ReceiptLookup>','</ReceiptLookup>'),/After a Jupiter sale/);
  const primary=between(lookup,'Find a receipt','Tax records and downloads');
  assert.match(primary,/Transaction signature/);
  assert.match(primary,/View a real receipt/);
  assert.doesNotMatch(primary,/Evidence package|Receipt signatures \(one per line|id="year-end-packet"/);
  assert.match(lookup,/id="year-end-packet"/);
  assert.match(lookup,/Find records for a wallet and year/);
  assert.doesNotMatch(lookup,/signTransaction|signVersioned|sendReviewed|sendRawTransaction|step:'order'|step:'receipt'/);
  assert.doesNotMatch(read('ui/workbench.tsx'),/async function lookupReport|id="report"/);
});

test('a sale step with no connected wallet says so and shows how to connect',()=>{
  const page=read('ui/workbench.tsx');
  assert.match(connectWalletMessage('sign this sale'),/Connect the wallet that holds this balance to sign this sale\. Nothing was signed or sent\./);
  // No guard on the wallet may return without a message. The shared helper sets the prompt.
  assert.match(between(page,'function needWallet','function change('),/setConnectPrompt\(connectWalletMessage\(action\)\)/);
  const run=between(page,'async function runExitFor','saleLock.current=true;setBusy(true)');
  assert.match(run,/setConnectPrompt\(connectWalletMessage\('sign this sale'\)\);fail\(connectWalletMessage\('sign this sale'\)\);return;/);
  assert.equal(run.match(/return;/g)?.length,run.match(/fail\(/g)?.length,'every early exit in runExit shows a message first');
  assert.match(run,/cluster!=='mainnet-beta'\)\{[^}]*change\('mainnet',true\);[^}]*fail\(/,'a saved sale switches to mainnet and says so');
  assert.doesNotMatch(run,/!wallet\|\|!walletProvider\.current\|\|saleLock\.current\)return/,'the old silent return is gone');
  assert.match(between(page,'async function prepareExit','setBusy(true);setError(\'\');setExit(null)'),/needWallet\('check this sale'\)/);
  assert.match(between(page,'async function prepare(','const provider=walletProvider.current!,versioned'),/needWallet\('review this sale'\)/);
  // The prompt is rendered next to the sale and in the wallet panel, with the connect buttons where the sale is.
  assert.match(page,/connectPrompt&&!wallet&&<ConnectPrompt message=\{connectPrompt\}>\{connectButtons\}<\/ConnectPrompt>/);
  assert.match(page,/connectPrompt&&!wallet&&!exit&&<ConnectPrompt message=\{connectPrompt\}\/>/);
  assert.match(page,/Connect the wallet that holds /,'a result opened without a wallet asks for the wallet that holds it');
});

test('a bid above 1 SOL warns that the whole balance is sold, and asks for a tick before review',()=>{
  assert.equal(LARGE_SALE_LAMPORTS,1_000_000_000n);
  assert.equal(largeSale('1000000000'),false,'exactly 1 SOL is not above 1 SOL');
  assert.equal(largeSale('1000000001'),true);
  assert.equal(largeSale(1_000_000_001n),true);
  for(const bad of [null,undefined,'','abc','-5','1.5'])assert.equal(largeSale(bad as never),false,String(bad));
  assert.match(largeSaleWarning,/entire balance/);
  const page=read('ui/workbench.tsx');
  assert.match(page,/This sells your whole balance\./);
  assert.match(page,/disabled=\{busy\|\|gate\|\|\(large&&!largeAck\)\} onClick=\{\(\)=>setStep\('review'\)\}/,'review stays locked until the box is ticked');
  assert.match(page,/largeSale\(item\.bidLamports\)&&<p className="large-note"/,'the warning shows on the result before the sale starts');
  assert.match(page,/setBusy\(true\);setError\(''\);setExit\(null\);setLargeAck\(false\)/,'a fresh order needs a fresh tick');
});

test('a result carries the exact bid so the warning can be shown',()=>{
  const e={quote:{outLamports:'2500000000',minOutLamports:'2400000000',networkFeeLamports:'6000',feesComplete:true,at:'2026-12-14T00:00:00.000Z',charges:[]},closeFeeLamports:'5000',burnAlternative:{feeLamports:'5000'},accountDepositLamports:'2039280'};
  const big=checkItem({key:'k',mint:'m',check:{terms:e as never,simulation:{status:'passed',solChangeLamports:'2400000000',at:'2026-12-14T00:00:01.000Z'} as never}});
  assert.equal(big.bidLamports,'2500000000');
  assert.equal(largeSale(big.bidLamports),true);
  assert.equal(checkItem({key:'k',mint:'m',state:'no_route'}).bidLamports,null);
});

test('the sale stepper shows real progress and resumes at the right step',()=>{
  assert.deepEqual(saleSteps(null).map(s=>s.label),['Review','Sale','Receipt','Done']);
  assert.equal(saleSteps(null).find(s=>s.state==='active')?.label,'Review');
  assert.equal(saleSteps(null,true).find(s=>s.state==='active')?.label,'Approve sale');
  const swapSignature='5'.repeat(88),receiptSignature='6'.repeat(88);
  for(const x of [{swapSignature},{swapSignature,saleConfirmed:true},{swapSignature,receiptSignature},{swapSignature,receiptSignature,saleConfirmed:true}]){
    const recovery=exitRecovery(x),steps=saleSteps(recovery),i=recovery.action==='check-sale'?1:2;
    assert.equal(steps[i].label,recovery.label);
    assert.deepEqual(steps.map(s=>s.state),i===1?['done','active','waiting','waiting']:['done','done','active','waiting']);
  }
  assert.ok(saleSteps(exitRecovery({swapSignature,receiptSignature,receiptConfirmed:true})).every(s=>s.state==='done'));
  assert.equal(EXIT_KEY,'last-bid:unfinished-exit');
  assert.match(read('ui/workbench.tsx'),/params\.get\('resume'\)==='1'/);
});

test('the old single page is gone and the vault link points at the check page',()=>{
  assert.doesNotMatch(read('app/page.tsx'),/use client|useState/);
  assert.match(read('app/vault/page.tsx'),/redirect\('\/check\?view=vault#vault'\)/);
});

test('a saved unfinished sale surfaces a top-level panel, keeps its storage key, and needs no new scan',()=>{
  const page=read('ui/workbench.tsx'),journey=read('ui/journey.ts');
  assert.equal(EXIT_KEY,'last-bid:unfinished-exit');
  assert.match(page,/<h2 id="finish-title">Finish your sale: sign the receipt<\/h2>/);
  assert.match(page,/\{finishPanel\}/);
  assert.match(page,/unfinished!==null&&<section id="finish-sale"/);
  assert.match(page,/Reconnect wallet/);
  assert.match(page,/Connected wallet: /);
  assert.match(page,/if\(savedExit\(\)\?\.wallet!==next\)await fetchScan/,'connecting the saved sale wallet does not wait for a scan');
  assert.match(page,/const raw=localStorage\.getItem\(EXIT_KEY\)/);
  assert.match(page,/typeof x\?\.wallet!=='string'\|\|!sig\.test\(x\.swapSignature\)\|\|typeof x\.row\?\.address!=='string'\|\|typeof x\.order\?\.evidenceHash!=='string'/);
  assert.match(journey,/Connect wallet /);
  assert.match(read('ui/chrome.tsx'),/Finish your sale/);
});

test('the receipts currency selector is wired to both single lookup and year-end packet exports',()=>{
  const lookup=read('ui/receipt-lookup.tsx');
  assert.match(lookup,/useState<Currency>\('usd'\)/);
  assert.match(lookup,/changeCurrency\(e\.target\.value as Currency\)/);
  assert.match(lookup,/cluster==='mainnet-beta'\?\{currency\}:\{\}/);
  assert.match(lookup,/fetch\('\/api\/report'/);
  assert.match(lookup,/downloadPacket\('csv'\)/);
  assert.match(lookup,/downloadPacket\('pdf'\)/);
  assert.match(lookup,/downloadPacket\('8949-csv'\)/);
  assert.match(lookup,/downloadPacket\('8949-pdf'\)/);
  assert.match(lookup,/Price unavailable/);
});
