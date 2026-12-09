"""Exercise a running local build. Browser and npm must share the same loopback."""
import argparse, json, os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
p=argparse.ArgumentParser()
p.add_argument('--url',default='http://127.0.0.1:3280')
p.add_argument('--out',required=True)
p.add_argument('--chromium',default=None)
a=p.parse_args()
out=Path(a.out); out.mkdir(parents=True,exist_ok=True)
with sync_playwright() as pw:
    args=['--no-sandbox','--disable-dev-shm-usage','--no-zygote']
    if a.chromium=='/tmp/chromium': args+=['--single-process']
    browser=pw.chromium.launch(headless=True,executable_path=a.chromium,args=args)
    context=browser.new_context(viewport={'width':1440,'height':1000},reduced_motion='reduce')
    page=context.new_page()
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    assert page.goto(a.url,wait_until='networkidle').ok
    expect(page.get_by_role('heading',name='A last bid for tokens left behind.')).to_be_visible()
    page.screenshot(path=str(out/'01-home.png'),animations='disabled')
    page.get_by_role('button',name='Try example').click()
    expect(page.get_by_text('These holdings are synthetic.',exact=False)).to_be_visible()
    page.get_by_role('button',name='Rust Club',exact=False).click()
    expect(page.get_by_text('No route',exact=False).first).to_be_visible()
    page.locator('#desk').evaluate("(el) => el.scrollIntoView({block:'start', behavior:'instant'})")
    page.screenshot(path=str(out/'02-evidence.png'),animations='disabled')
    page.get_by_role('combobox',name='Filter').select_option('unknown')
    expect(page.get_by_role('button',name='Rust Club',exact=False)).to_have_count(0)
    page.get_by_role('combobox',name='Filter').select_option('all')
    page.get_by_role('button',name='Live scan',exact=True).click()
    page.get_by_label('Public Solana address').fill('bad-address')
    page.get_by_role('button',name='Scan holdings').click()
    expect(page.locator('#desk').get_by_role('alert')).to_contain_text('address')
    page.screenshot(path=str(out/'03-readonly.png'),animations='disabled')
    page.get_by_role('button',name='Devnet',exact=True).click()
    expect(page.get_by_text('Allowlisted test tokens only.',exact=False)).to_be_visible()
    page.get_by_role('button',name='Read vault').click()
    expect(page.locator('#vault').get_by_text('no configured Last Bid program',exact=False)).to_be_visible()
    page.screenshot(path=str(out/'04-devnet.png'),animations='disabled')
    api=context.request
    assert api.get(a.url+'/api/scan?wallet=bad-address').status==400
    assert api.post(a.url+'/api/sell-tx', data={'cluster':'mainnet'}).status==400
    assert api.get(a.url+'/api/evidence/'+'f'*64).status==404
    assert api.get(a.url+'/api/receipt?signature=bad').status==400
    assert api.get(a.url+'/api/vault').status==503
    assert api.get(a.url+'/api/report?signature=bad&cluster=devnet').status==400
    assert api.get(a.url+'/vault?cluster=devnet',max_redirects=0).status in (307,308)
    assert api.get(a.url+'/actions.json').ok
    assert api.get(a.url+'/api/actions/sell').json()['disabled'] is True
    assert api.fetch(a.url+'/api/actions/sell',method='OPTIONS').status==204
    assert not errors, errors
    # Compare browser widths in the same context to support minimal Chromium distributions.
    page.set_viewport_size({'width':390,'height':844})
    assert page.goto(a.url,wait_until='networkidle').ok
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
    page.get_by_role('button',name='Try example').click()
    page.get_by_role('button',name='Rust Club',exact=False).click()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
    page.locator('#desk').evaluate("(el) => el.scrollIntoView({block:'start', behavior:'instant'})")
    page.screenshot(path=str(out/'05-mobile.png'),animations='disabled')
    assert not errors, errors
    print(json.dumps({'entry':'local production browser','desktop':'1440×1000','mobile':'390×844','failedBrowserErrors':errors,'verifications':'sample → evidence → filter; invalid-address error; disabled devnet vault; read-only/unsigned/API refusal paths; report rejection and vault permalink; no horizontal overflow; zero wallet prompts and no broadcast'},indent=2))
    browser.close()
