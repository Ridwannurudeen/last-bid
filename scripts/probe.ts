import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {Net} from '../src/providers.ts';
import {scan,probeSummary} from '../src/probe.ts';
import {pubkey} from '../src/core.ts';

const args=new Map<string,string[]>(); const positionals:string[]=[];
for(let i=2;i<process.argv.length;i++){
  const arg=process.argv[i];
  if(arg.startsWith('--')){const next=process.argv[++i];if(!next||next.startsWith('--'))throw Error('Expected value for '+arg); args.set(arg,[...(args.get(arg)??[]),next]);}else positionals.push(arg);
}
if([...args.keys()].some(k=>!['--owner','--out','--cap'].includes(k)))throw Error('Unknown probe option');
const addresses=[...new Set(positionals)];
const owner=args.get('--owner')?.[0]??null;
const cap=Number(args.get('--cap')?.[0]??1000);
if(!Number.isInteger(cap)||cap<1||cap>1000||addresses.length!==positionals.length||!addresses.length||addresses.length>5||addresses.some(a=>!pubkey(a))||(owner&&(!pubkey(owner)||!addresses.includes(owner)))){
  console.error('Usage: npm run probe -- [--owner OWNER_PUBLIC_ADDRESS] [--out DIR] [--cap 1–1000] WALLET [WALLET2 ... WALLET5]');
  process.exit(2);
}
const net=new Net({...process.env,LAST_BID_JUPITER_MIN_SPACING_MS:process.env.LAST_BID_JUPITER_MIN_SPACING_MS??(process.env.JUPITER_API_KEY?'0':'1100')});
const out=args.get('--out')?.[0];
if(out)await mkdir(out,{recursive:true,mode:0o700});
const report:any[]=[];
for(const wallet of addresses){
  try{const r=await scan(net,wallet,{cap,fallback:true});report.push(r);}
  catch{report.push({wallet,rows:[],tokenAccounts:null,complete:false,scanned:0,notes:['RPC inventory or scan unavailable.']});}
  if(out)await writeFile(join(out,'wallet-'+report.length+'.json'),JSON.stringify(report.at(-1),null,2)+'\n',{mode:0o600,flag:'wx'});
  console.error('Finished wallet',report.length,'of',addresses.length);
}
const summary=probeSummary(report,owner);
const output={schema:'last-bid-probe/1',checkedAt:new Date().toISOString(),summary,report};
if(out)await writeFile(join(out,'probe.json'),JSON.stringify(output,null,2)+'\n',{mode:0o600,flag:'wx'});
console.log(JSON.stringify(summary,null,2));
process.exitCode=summary.status==='PASS'?0:summary.status==='FAIL'?3:4;
