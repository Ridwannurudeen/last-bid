"""Render a captioned, silent walkthrough from actual production browser captures."""
import json, os, subprocess, sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
root=Path(__file__).resolve().parents[1]
screens=Path(sys.argv[1]) if len(sys.argv)>1 else root/'artifacts/browser'
out=Path(sys.argv[2]) if len(sys.argv)>2 else root/'artifacts/Last-Bid-local-walkthrough.mp4'
stats=json.loads((root/'docs/market-smoke.json').read_text())
tmp=out.parent/'demo-frames';tmp.mkdir(exist_ok=True,parents=True)
fontbase=Path('/usr/share/fonts/truetype/dejavu')
def font(size,bold=False): return ImageFont.truetype(str(fontbase/('DejaVuSans-Bold.ttf' if bold else 'DejaVuSans.ttf')),size)
W,H=1600,1080
paper='#FAF9F1';ink='#162822';muted='#A4CABE';dark='#183B31'
def frame(screen,seq,title,copy,flag):
    bg=Image.new('RGB',(W,H),dark);d=ImageDraw.Draw(bg)
    d.text((62,25),f'LAST BID  /  LOCAL WALKTHROUGH  /  {seq}',font=font(19,True),fill=muted)
    d.text((1538,25),flag,font=font(19,True),fill='#F5E9BA',anchor='ra')
    p=Image.open(screen).convert('RGB')
    p.thumbnail((1480,850),Image.Resampling.LANCZOS)
    bg.paste(p,((W-p.width)//2,61+(850-p.height)//2))
    d.text((62,929),title,font=font(30,True),fill=paper)
    d.text((62,980),copy,font=font(21),fill='#D4E5DF')
    path=tmp/f'{seq}.png';bg.save(path);return path
def market_frame():
    bg=Image.new('RGB',(W,H),paper);d=ImageDraw.Draw(bg)
    d.rectangle((0,0,W,170),fill=dark)
    d.text((80,45),'LAST BID  /  04',font=font(20,True),fill=muted)
    d.text((80,92),'A live control, without a wallet',font=font(44,True),fill=paper)
    d.text((80,218),'9 DEC 2026  /  '+stats['capturedAt'][11:19]+' UTC  /  PUBLIC MARKET READ',font=font(19,True),fill='#4C6156')
    q=stats['liquid']; dust=stats['dust']
    def usdc(o):return f"{int(o['outMicros'])//1000000}.{int(o['outMicros'])%1000000:06d}"
    for i,(tag,label,note) in enumerate([
        ('01  /  JUPITER','1 SOL  →  '+usdc(q)+' USDC','A full-size control that the router could price.'),
        ('02  /  JUPITER','0.0001 SOL  →  '+usdc(dust)+' USDC','Below one cent at this size. The mint still has a market.'),
        ('03  /  GECKOTERMINAL','Same mint: live indexed pool','Pool reserve exceeded the screening threshold. A dust quote alone fails.')]):
        y=310+i*181
        d.rounded_rectangle((80,y,1520,y+152),radius=15,fill='#EEEEE2',outline='#D8DDCC',width=2)
        d.text((116,y+22),tag,font=font(17,True),fill='#4C6156')
        d.text((116,y+49),label,font=font(33,True),fill=ink)
        d.text((116,y+102),note,font=font(21),fill='#41544A')
    d.text((80,923),'Data by CoinGecko API / GeckoTerminal; Jupiter quote-only. Market snapshot, not an execution.',font=font(21),fill='#4C6156')
    d.text((80,977),'Five-wallet gate not run. No wallet connected, no sale sent, no deployment.',font=font(24,True),fill=ink)
    path=tmp/'04.png';bg.save(path);return path
paths=[
(frame(screens/'01-home.png','01','What if your wallet still holds the token, but the buyers are gone?',
       'Check a public address without connecting a wallet, or open the visibly labeled example.','LOCAL BUILD'),6),
(frame(screens/'02-evidence.png','02','See exactly why a holding matches or fails the checks.',
       'The example separates the full-size quote, indexed pools, last trade and purchase record.','SYNTHETIC EXAMPLE'),10),
(frame(screens/'03-readonly.png','03','Preview is read-only. Missing information stays unknown.',
       'A valid public address is required. Nothing is signed, generated or sent on mainnet.','LOCAL BUILD'),8),
(market_frame(),13),
(frame(screens/'04-devnet.png','05','Devnet settlement is a separate, optional path.',
       'No deployed wallet flow is shown here. Mainnet is read-only; the wallet gate is pending.','NO WALLET CONNECTED'),8)]
concat=tmp/'timeline.txt'
concat.write_text(''.join(f"file '{p.name}'\nduration {d}\n" for p,d in paths)+f"file '{paths[-1][0].name}'\n")
subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','concat','-safe','0','-i',str(concat),'-t','45','-r','25','-an','-vcodec','libx264','-preset','fast','-crf','20','-pix_fmt','yuv420p','-movflags','+faststart',str(out)],check=True)
