import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {access,readFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const web=join(root,'web');
const next=join(web,'node_modules','next','dist','bin','next');
const minimum=process.versions.node.split('.').map(Number);
if(minimum[0]<24||(minimum[0]===24&&minimum[1]<10))throw Error('Use Node 24.10 or later.');
const op=process.argv[2]??'help';
const env={...process.env,NEXT_TELEMETRY_DISABLED:'1'};
// Build and serve using no provider or deployment identities. Never load a
// real test payer. Explicit deployment configuration is a separate workflow.
const previewEnv=Object.fromEntries(Object.entries(env).filter(([name])=>
  !/^(?:LAST_BID_|NEXT_PUBLIC_LAST_BID_|COINGECKO_API_KEY$|JUPITER_API_KEY$|MAINNET_RPC_URL$|RPC_URL$)/i.test(name)));
const template=await readFile(join(root,'.env.example'),'utf8');
for(const line of template.split(/\r?\n/)){
  const match=/^([A-Z][A-Z_0-9]*)=/.exec(line);
  if(match)previewEnv[match[1]]=''; // Empty values also override any local dotenv files.
}
previewEnv.LAST_BID_DEVNET_RPC_URL='';

const run=(file,args,{cwd=root,environment=env}={})=>new Promise((resolve,reject)=>{
  const child=spawn(file,args,{cwd,env:environment,stdio:'inherit',windowsHide:true});
  child.once('error',reject);
  child.once('exit',(code,signal)=>code===0?resolve():reject(Error(`${args[0]??file} stopped (${code??signal})`)));
});
function npm(args,options){
  if(process.env.npm_execpath?.endsWith('.js'))return run(process.execPath,[process.env.npm_execpath,...args],options);
  if(process.platform==='win32')throw Error('On Windows, invoke project commands through npm.cmd run.');
  return run('npm',args,options);
}
function node(args,options){return run(process.execPath,args,options);}
function setup(){return npm(['--prefix','web','ci','--no-audit','--no-fund']);}
function setupProgram(){
  if(process.platform==='win32')throw Error('Use Ubuntu WSL2 for the program suite; LiteSVM has no Windows binding for this release.');
  return npm(['--prefix','onchain','ci','--ignore-scripts','--no-audit','--no-fund']);
}
async function testWeb(){
  await npm(['run','check']);
  await npm(['test']);
  await npm(['--prefix','web','test']);
}
async function build(){await npm(['--prefix','web','run','build'],{environment:previewEnv}); await npm(['--prefix','web','run','typecheck']);}
async function testProgram(){
  if(process.platform==='win32')throw Error('Run the program suite in Ubuntu WSL2. See docs/windows-local.md.');
  const elf=process.env.LAST_BID_TEST_ELF??join(root,'onchain','target','deploy','last_bid.so');
  await access(elf).catch(()=>{throw Error('Missing local-only ELF; build the program first. See onchain/README.md.');});
  await npm(['--prefix','onchain','test']);
}
async function unconfiguredSmoke(){
  const reserved=createServer();
  await new Promise((ok,no)=>{reserved.once('error',no);reserved.listen(0,'127.0.0.1',ok);});
  const port=reserved.address().port;
  await new Promise(ok=>reserved.close(ok));
  const child=spawn(process.execPath,[next,'start','--hostname','127.0.0.1','--port',String(port)],
    {cwd:web,env:previewEnv,stdio:['ignore','pipe','pipe'],windowsHide:true});
  let error;
  child.once('error',e=>{error=e});
  let logs='';
  for(const s of [child.stdout,child.stderr])s.on('data',d=>{logs=(logs+d).slice(-6000)});
  const origin='http://127.0.0.1:'+port;
  try{
    let res;
    for(let i=0;i<60;i++){
      if(error)throw error;
      if(child.exitCode!==null)break;
      res=await fetch(origin,{signal:AbortSignal.timeout(2000)}).catch(()=>null);
      if(res)break;
      await delay(350);
    }
    assert.equal(res?.status,200,'Production homepage must return HTTP 200');
    assert.match(await res.text(),/Last Bid/);
    await node(['scripts/verify-actions-http.mjs',origin],{environment:previewEnv});
    console.log('PASS production home and unconfigured Action on loopback.');
  }catch(e){if(logs)console.error(logs);throw e;}
  finally{child.kill();}
  await node(['scripts/verify-evidence-http.mjs'],{environment:previewEnv});
}
function serve(){
  const port=process.argv[3]??'3000';
  if(!/^[1-9][0-9]{0,4}$/.test(port)||Number(port)>65535)throw Error('Invalid loopback port.');
  return node([next,'dev','--webpack','--hostname','127.0.0.1','--port',port],{cwd:web,environment:previewEnv});
}
try{
  switch(op){
    case 'setup': await setup(); break;
    case 'setup-program': await setupProgram(); break;
    case 'test-web': await testWeb(); break;
    case 'test-program': await testProgram(); break;
    case 'build': await build(); break;
    case 'smoke': await unconfiguredSmoke(); break;
    case 'ci': await testWeb(); await build(); await unconfiguredSmoke(); break;
    case 'serve': await serve(); break;
    default: throw Error('Expected setup, setup-program, test-web, test-program, build, smoke, ci, or serve.');
  }
}catch(e){console.error(e.message);process.exitCode=1;}
