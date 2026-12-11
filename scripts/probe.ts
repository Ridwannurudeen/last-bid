import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {Net} from '../src/providers.ts';
import {scan,probeSummary,SOURCE_HISTORY_LIMIT} from '../src/probe.ts';
import {DEFAULT_RPC_HISTORY_LIMIT} from '../src/history.ts';
import {pubkey} from '../src/core.ts';

const args=new Map<string,string[]>(); const positionals:string[]=[];
let publicDiagnostic=false;
for(let i=2;i<process.argv.length;i++){
  const arg=process.argv[i];
  if(arg==='--public-diagnostic'){publicDiagnostic=true;continue;}
  if(arg.startsWith('--')){const next=process.argv[++i];if(!next||next.startsWith('--'))throw Error('Expected value for '+arg); args.set(arg,[...(args.get(arg)??[]),next]);}else positionals.push(arg);
}
if([...args.keys()].some(k=>!['--owner','--out','--cap','--source','--rpc-history-limit'].includes(k)))throw Error('Unknown probe option');
const addresses=[...new Set(positionals)];
const owner=args.get('--owner')?.[0]??null;
const source=args.get('--source')?.[0];
const rawHistoryLimit=args.get('--rpc-history-limit')?.[0];
const historyLimit=source?(rawHistoryLimit===undefined?DEFAULT_RPC_HISTORY_LIMIT:Number(rawHistoryLimit)):undefined;
const cap=Number(args.get('--cap')?.[0]??(publicDiagnostic?12:1000));
if(!Number.isInteger(cap)||cap<1||cap>1000||addresses.length!==positionals.length||!addresses.length||addresses.length>5||addresses.some(a=>!pubkey(a))||
  (owner&&(!pubkey(owner)||!addresses.includes(owner)))||
  (source!==undefined&&(!pubkey(source)||addresses.length!==1||owner!==null))||
  (rawHistoryLimit!==undefined&&(!source||!/^[1-9]\d?$/.test(rawHistoryLimit)||Number(rawHistoryLimit)>SOURCE_HISTORY_LIMIT))||
  [...args.values()].some(values=>values.length!==1)){
  console.error('Usage: npm run probe -- [--public-diagnostic] [--owner OWNER_PUBLIC_ADDRESS] [--out DIR] [--cap 1–1000] WALLET [WALLET2 ... WALLET5]');
  console.error('Exact account diagnostic: npm run probe -- [--public-diagnostic] --source TOKEN_ACCOUNT [--rpc-history-limit 1–64] [--out DIR] WALLET');
  process.exit(2);
}
const rpc=process.env.LAST_BID_MAINNET_RPC_URL||process.env.MAINNET_RPC_URL||process.env.RPC_URL;
const signal=source?AbortSignal.timeout(120000):undefined;
const net=new Net(publicDiagnostic?{RPC_URL:rpc,LAST_BID_JUPITER_MIN_SPACING_MS:'2100'}:
  {...process.env,RPC_URL:rpc,LAST_BID_JUPITER_MIN_SPACING_MS:process.env.LAST_BID_JUPITER_MIN_SPACING_MS??(process.env.JUPITER_API_KEY?'1100':'2100')},fetch,signal);
if(source&&!net.credentials&&!publicDiagnostic){
  console.error('An exact source diagnostic needs Analyst access or the explicit --public-diagnostic flag.');
  process.exit(2);
}
if(net.credentials&&await net.rpc('getGenesisHash',[])!=='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'){
  console.error('Authenticated launch probing requires the verified Solana Mainnet RPC.');
  process.exit(2);
}
const out=args.get('--out')?.[0];
const publicMode=net.credentials?undefined:publicDiagnostic?'estimates':'inventory';
if(out)await mkdir(out,{recursive:true,mode:0o700});
const report:any[]=[];
for(const wallet of addresses){
  try{const r=await scan(net,wallet,{cap,fallback:true,publicMode,source,rpcHistoryLimit:historyLimit,signal});report.push(r);}
  catch{report.push({wallet,mode:publicMode?'public-diagnostic':'mainnet-readonly',rows:[],tokenAccounts:null,complete:false,scanned:0,notes:['RPC inventory or scan unavailable.']});}
  if(out)await writeFile(join(out,'wallet-'+report.length+'.json'),JSON.stringify(report.at(-1),null,2)+'\n',{mode:0o600,flag:'wx'});
  console.error('Finished wallet',report.length,'of',addresses.length);
}
const summary={...probeSummary(report,owner),...(source?{
  status:'INCONCLUSIVE',diagnosticOnly:true,scope:'token-account',
  limitation:'An exact source diagnostic does not establish a complete wallet inventory or commission a release.',
}:!net.credentials?{
  status:'INCONCLUSIVE',diagnosticOnly:true,
  limitation:publicDiagnostic?'Data by CoinGecko API. Public spot and daily USD estimates only. Indexed purchase coverage and the release gate are unavailable.':
    'No Analyst access. Run --public-diagnostic for public USD estimates. This report cannot commission a release.',
}:{})};
const output={schema:source?'last-bid-source-diagnostic/1':net.credentials?'last-bid-probe/1':'last-bid-public-diagnostic/1',
  ...(source?{selection:{source,rpcHistoryLimit:historyLimit}}:{}),checkedAt:new Date().toISOString(),summary,report};
if(out)await writeFile(join(out,'probe.json'),JSON.stringify(output,null,2)+'\n',{mode:0o600,flag:'wx'});
console.log(JSON.stringify(source?{...summary,wallets:summary.wallets.map(row=>({...row,wallet:null}))}:summary,null,2));
process.exitCode=summary.status==='PASS'?0:summary.status==='FAIL'?3:4;
