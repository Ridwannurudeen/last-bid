import {createHash, randomUUID} from 'node:crypto';
import {link, lstat, mkdir, readFile, realpath, unlink, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {hash, pubkey, raw, SOL, TOKEN, TOKEN22, threshold} from '../src/core.ts';
import {CLI_WALLET_TRADE_PAGE_LIMIT, walletTradeWindows} from '../src/history.ts';
import {scan} from '../src/probe.ts';
import {Net} from '../src/providers.ts';

const categories=['sellable','sub_cent_route','true_no_route','blocked','unknown'] as const;
type Category=typeof categories[number];
type Env=Record<string,string|undefined>;
type Selection={markerMint:string|null;stratum:string|null};
type WalletScan={wallet:string;mode:string;tokenAccounts:number|null;scanned:number;complete:boolean;
  rows:{address:string;mint:string;amount:string;evidence:unknown;evidenceHash:string}[];
  history?:{complete:boolean;coverage:{from:string;to:string;complete:boolean;pages:number;rows:number}[]}};
const GENESIS='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const RPC_METHODS=new Set(['getGenesisHash','getTokenAccountsByOwner','getAccountInfo','getSignaturesForAddress','getTransaction']);
const JUPITER='https://api.jup.ag';
const COINGECKO='https://pro-api.coingecko.com';
const SPOT_URL=COINGECKO+'/api/v3/simple/price?ids=solana&vs_currencies=usd&include_last_updated_at=true';
const MARKET_ROOT=COINGECKO+'/api/v3/onchain/networks/solana';
const DIGEST=/^[a-f0-9]{64}$/;
const MICRO_USD=/^(0|[1-9][0-9]{0,35})$/;
const CHECKPOINT_SCHEMA='last-bid-loss-census-checkpoint/1';
class CensusOutputError extends Error {}
const isMicros=(value:unknown):value is string=>typeof value==='string'&&MICRO_USD.test(value);
const isTime=(value:unknown):value is string=>typeof value==='string'&&Number.isFinite(Date.parse(value));
const record=(value:unknown):Record<string,unknown>=>
  value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};

export function readCensusCohort(bytes:Buffer,sha256:string,owner?:string){
  if(!DIGEST.test(sha256)||createHash('sha256').update(bytes).digest('hex')!==sha256)
    throw Error('Census cohort SHA-256 does not match the precommitted pin.');
  const cohort=record(JSON.parse(bytes.toString('utf8')));
  if(cohort.schema!=='last-bid-census-cohort/1'||typeof cohort.selectionRule!=='string'||!cohort.selectionRule.trim()||
    !Array.isArray(cohort.publicWallets)||cohort.publicWallets.length<30)
    throw Error('Expected a frozen census cohort with a selection rule and at least 30 public wallets.');
  const shortfallDisclosure=typeof cohort.shortfallDisclosure==='string'&&cohort.shortfallDisclosure.trim()?cohort.shortfallDisclosure:null;
  if(cohort.publicWallets.length<50&&!shortfallDisclosure)throw Error('A cohort below 50 public wallets must disclose its shortfall.');
  if(!pubkey(owner)||cohort.ownerWalletHash!==hash(owner))throw Error('Provide the public owner wallet matching the cohort commitment.');
  const publicWallets=cohort.publicWallets.map((row:unknown)=>{
    const {wallet,marker,stratum}=record(row);
    const markerMint=record(marker).mint??null;
    if(!pubkey(wallet)||wallet===owner)throw Error('Invalid public cohort wallet.');
    if(markerMint!==null&&!pubkey(markerMint)||stratum!==undefined&&(typeof stratum!=='string'||!stratum.trim()))
      throw Error('Invalid frozen wallet selection marker or stratum.');
    return {wallet,selection:markerMint!==null||typeof stratum==='string'?{markerMint,stratum:typeof stratum==='string'?stratum:null}:null};
  });
  if(new Set(publicWallets.map(({wallet})=>wallet)).size!==publicWallets.length)throw Error('Duplicate public cohort wallet.');
  const walletHashes=new Set([hash(owner),...publicWallets.map(({wallet})=>hash(wallet))]);
  const formalWalletHashes:unknown=cohort.formalWalletHashes;
  if(!Array.isArray(formalWalletHashes)||formalWalletHashes.length!==5||new Set(formalWalletHashes).size!==5||
    !formalWalletHashes.includes(hash(owner))||formalWalletHashes.some(value=>!walletHashes.has(value)))
    throw Error('Expected five distinct formal cohort wallet commitments including the owner.');
  return {publicWallets,formalWalletHashes:formalWalletHashes as string[],ownerWallet:owner,shortfallDisclosure};
}

function safeSources(values:unknown,mint:string,area:'pools'|'trades'){
  if(!Array.isArray(values)||!pubkey(mint))return [];
  const tokenPath=MARKET_ROOT+'/tokens/'+mint;
  if(area==='pools')return values.filter((url):url is string=>[1,2,3,4].some(page=>url===tokenPath+'/pools?page='+page));
  const suffix='/trades?trading_period=7d&include_anomalous=true';
  const poolPath=MARKET_ROOT+'/pools/';
  return values.filter((url):url is string=>url===tokenPath+suffix||typeof url==='string'&&url.startsWith(poolPath)&&
    url.endsWith(suffix)&&pubkey(url.slice(poolPath.length,-suffix.length)));
}

function classifyBalance(row:WalletScan['rows'][number],wallet:string){
  const e=record(row.evidence);
  const identity=pubkey(row.address)&&pubkey(row.mint)&&raw(row.amount)&&row.amount!=='0';
  const verified=identity&&e.schema==='last-bid-evidence/1'&&e.mode==='mainnet-readonly'&&e.wallet===wallet&&
    e.source===row.address&&e.mint===row.mint&&e.amount===row.amount&&isTime(e.checkedAt)&&hash(e)===row.evidenceHash;
  const {quote,pools,trades,transfer,cost}=verified?e:{};
  const q=record(quote), p=record(pools), t=record(trades), c=record(cost);
  const sources=new Set<string>();
  const poolSources=safeSources(p.sources,row.mint,'pools'), activitySources=safeSources(t.sources,row.mint,'trades');
  for(const url of [...poolSources,...activitySources])sources.add(url);
  const exactQuote=JUPITER+'/swap/v2/order?'+new URLSearchParams({inputMint:row.mint,outputMint:SOL,amount:row.amount});
  const validQuote=q.url===exactQuote&&isTime(q.at);
  if(validQuote)sources.add(exactQuote);
  const price=record(q.price);
  const validPrice=price.url===SPOT_URL&&isTime(price.at)&&isTime(q.at)&&isMicros(price.micros)&&BigInt(price.micros)>0n&&
    Date.parse(price.at)>=Date.parse(q.at)-600_000&&Date.parse(price.at)<=Date.parse(q.at)+10_000;
  if(validPrice)sources.add(SPOT_URL);
  const priced=validQuote&&validPrice&&q.status===200&&raw(q.outLamports)&&q.outLamports!=='0'&&isMicros(q.outMicros)&&
    BigInt(q.outLamports)*BigInt(price.micros as string)/1_000_000_000n===BigInt(q.outMicros);
  const exactNoRoute=validQuote&&q.kind==='no_route'&&(q.status===200||q.status===400);
  const observed=Array.isArray(p.observed)?p.observed.map(record):null;
  const poolIds=observed?.map(pool=>pool.address)??[];
  const poolLow=p.kind==='low'&&observed!==null&&observed.length<=8&&poolIds.every(pubkey)&&new Set(poolIds).size===poolIds.length&&
    observed.every(pool=>isMicros(pool.reserveMicros)&&BigInt(pool.reserveMicros)<threshold.poolMicros)&&
    poolSources.length>=(observed.length?2:1)&&poolSources.length<=Math.min(4,observed.length+1)&&
    poolSources.length===(p.sources as unknown[]).length&&poolSources.every((url,i)=>url===MARKET_ROOT+'/tokens/'+row.mint+'/pools?page='+(i+1))&&isTime(p.at);
  const tradeSuffix='/trades?trading_period=7d&include_anomalous=true';
  const activityRequired=[MARKET_ROOT+'/tokens/'+row.mint+tradeSuffix,...poolIds.map(pool=>MARKET_ROOT+'/pools/'+pool+tradeSuffix)];
  const stale=t.kind==='stale'&&activitySources.length===activityRequired.length&&activitySources.length===(t.sources as unknown[]).length&&
    activityRequired.every((url,i)=>url===activitySources[i])&&isTime(t.at)&&
    (t.latest===null||isTime(t.latest)&&Date.parse(t.latest)<Date.parse(t.at)-threshold.staleSecs*1000);
  let classification:Category='unknown';
  let formalQuote='unknown';
  const transferKind=record(transfer).kind;
  if(transferKind==='blocked')classification=formalQuote='blocked';
  else if(transferKind==='ok'){
    if(priced&&q.kind==='sellable'&&BigInt(q.outMicros as string)>=threshold.dustMicros)classification=formalQuote='sellable';
    else if(priced&&q.kind==='dust'&&BigInt(q.outMicros as string)<threshold.dustMicros)classification=formalQuote='sub_cent_route';
    else if(exactNoRoute){
      formalQuote='no_route';
      if(poolLow&&stale)classification='true_no_route';
    }
  }
  const costMicros=isMicros(c.costMicros)&&['coingecko_trades','rpc_derived'].includes(String(c.costSource))?c.costMicros:null;
  const outMicros=classification==='sellable'||classification==='sub_cent_route'?q.outMicros as string:null;
  const gap=costMicros===null?null:BigInt(costMicros)-BigInt(outMicros??'0');
  const item={walletHash:hash(wallet),address:identity?row.address:null,mint:identity?row.mint:null,amount:identity?row.amount:null,
    tokenProgram:verified&&(e.tokenProgram===TOKEN||e.tokenProgram===TOKEN22)?e.tokenProgram:null,
    decimals:verified&&Number.isInteger(e.decimals)&&Number(e.decimals)>=0&&Number(e.decimals)<=255?e.decimals:null,
    classification,formalQuote,costMicros,costSource:costMicros===null?null:c.costSource as string,
    outMicros,outLamports:outMicros===null?null:q.outLamports as string,
    downsideProxyMicros:gap===null?null:String(gap>0n?gap:0n),
    checkedAt:isTime(e.checkedAt)&&verified?e.checkedAt:null,quoteObservedAt:validQuote?q.at:null,
    poolCoverage:poolLow?'all_below_100_usd':p.kind==='live'&&isTime(p.at)?'live':'unknown',
    poolsObservedAt:isTime(p.at)?p.at:null,activityObservedAt:isTime(t.at)?t.at:null,
    sourceUrls:[...sources].sort(),sourceEvidenceHash:verified?row.evidenceHash:null};
  return {...item,rowHash:hash(item)};
}

export function projectCensusWallet(report:WalletScan,withhold:boolean,selection:Selection|null=null){
  const rows=report.rows.map(row=>classifyBalance(row,report.wallet));
  const counts={sellable:0,sub_cent_route:0,true_no_route:0,blocked:0,unknown:0};
  const costBuckets={sellable:0n,sub_cent_route:0n,true_no_route:0n,blocked:0n,unknown:0n};
  let formalNoRoute=0n, missingQuoteRows=0;
  for(const row of rows){
    counts[row.classification]++;
    if(row.formalQuote==='unknown')missingQuoteRows++;
    const gap=BigInt(row.downsideProxyMicros??'0');
    if(row.formalQuote==='no_route')formalNoRoute+=gap;
    costBuckets[row.classification]+=gap;
  }
  const total=Object.values(costBuckets).reduce((sum,value)=>sum+value,0n);
  const downsideProxyMicros=Object.fromEntries(categories.map(kind=>[kind,String(costBuckets[kind])])) as Record<Category,string>;
  // Each bucket's exact share is its micros above divided by this common denominator.
  const knownCostDownsideProxyMicros=String(total);
  const coverage=report.history?.coverage??[];
  const end=Date.parse(coverage[0]?.to+'Z');
  const historyComplete=report.history?.complete===true&&coverage.length===6&&Number.isFinite(end)&&
    walletTradeWindows(end,6).every(({from,to},i)=>{
      const observed=coverage[i];
      return observed.complete===true&&observed.from===from&&observed.to===to&&Number.isInteger(observed.pages)&&
        observed.pages>=1&&observed.pages<=CLI_WALLET_TRADE_PAGE_LIMIT&&Number.isInteger(observed.rows)&&observed.rows>=0&&observed.rows<=observed.pages*300;
    });
  const inventoryComplete=report.complete&&rows.length===report.scanned&&rows.length===report.tokenAccounts&&
    rows.every(row=>row.address!==null)&&new Set(rows.map(row=>row.address)).size===rows.length;
  const formalCoverageComplete=report.mode==='mainnet-readonly'&&inventoryComplete&&historyComplete&&missingQuoteRows===0&&total>0n;
  const rowHashes=rows.map(({rowHash})=>rowHash);
  const inventoryStatus=inventoryComplete?'complete':report.tokenAccounts===null?'unavailable':'partial';
  const unscanned=report.tokenAccounts===null?null:Math.max(report.tokenAccounts-rows.length,0);
  const retained=selection?.markerMint&&rows.some(row=>row.mint===selection.markerMint);
  return {wallet:withhold?null:report.wallet,walletHash:hash(report.wallet),inventoryComplete,inventoryStatus,historyComplete,formalCoverageComplete,
    buyerCoverageComplete:formalCoverageComplete&&counts.unknown===0,
    tokenAccounts:report.tokenAccounts,scanned:rows.length,unscanned,knownCostRows:rows.filter(row=>row.costMicros!==null).length,
    selection:selection&&!withhold?{...selection,markerRetained:!selection.markerMint?null:retained?true:inventoryComplete?false:null}:null,
    counts,downsideProxyMicros,knownCostDownsideProxyMicros,quoteOnlyNoRouteDownsideProxyMicros:String(formalNoRoute),
    rows:withhold?[]:rows,rowHashes};
}

type CensusWallet=ReturnType<typeof projectCensusWallet>;
export function censusGate(wallets:CensusWallet[],formalWalletHashes:string[],metric:'formal'|'true_no_route'='formal'){
  const selected=formalWalletHashes.map(walletHash=>{
    const found=wallets.filter(wallet=>wallet.walletHash===walletHash);
    const wallet=found.length===1?found[0]:null;
    const denominator=wallet?.knownCostDownsideProxyMicros??null;
    const noRoute=wallet?.quoteOnlyNoRouteDownsideProxyMicros??null;
    const trueNoRoute=wallet?.downsideProxyMicros.true_no_route??null;
    const subCent=wallet?.downsideProxyMicros.sub_cent_route??null;
    const usable=metric==='formal'?wallet?.formalCoverageComplete===true:wallet?.buyerCoverageComplete===true;
    const numerator=metric==='formal'&&noRoute!==null&&subCent!==null?String(BigInt(noRoute)+BigInt(subCent)):trueNoRoute;
    return {walletHash,usable,noRouteDownsideProxyMicros:noRoute,trueNoRouteDownsideProxyMicros:trueNoRoute,subCentDownsideProxyMicros:subCent,
      numeratorMicros:numerator,denominatorMicros:denominator,
      passed:usable&&numerator!==null&&denominator!==null&&BigInt(numerator)*5n>=BigInt(denominator)};
  });
  const passedWallets=selected.filter(wallet=>wallet.passed).length;
  const complete=selected.length===5&&new Set(formalWalletHashes).size===5&&selected.every(wallet=>wallet.usable);
  return {metric,status:!complete?'INCONCLUSIVE' as const:passedWallets>=3?'PASS' as const:'FAIL' as const,passedWallets,wallets:selected};
}

function pacedReadTransport(rpcUrl:string,jupiterKey:boolean,transport:typeof fetch):typeof fetch {
  const lanes={rpc:{interval:350,next:0,pause:0},jupiter:{interval:jupiterKey?1100:2100,next:0,pause:0},coingecko:{interval:750,next:0,pause:0}};
  return async(input,init)=>{
    const url=new URL(String(input));
    let lane:typeof lanes.rpc;
    if(url.href===rpcUrl){
      if(init?.method!=='POST'||!RPC_METHODS.has(JSON.parse(String(init.body)).method))throw Error('Census RPC only permits checked read methods.');
      lane=lanes.rpc;
    }else{
      if(init?.method&&init.method!=='GET')throw Error('Census market requests must be GET.');
      if(url.origin===JUPITER&&url.pathname==='/swap/v2/order'&&!url.searchParams.has('taker'))lane=lanes.jupiter;
      else if(url.origin===COINGECKO)lane=lanes.coingecko;
      else throw Error('Census provider destination is outside the allowlist.');
    }
    const wait=async()=>{
      while(true){
        init?.signal?.throwIfAborted();
        const now=Date.now();
        const remaining=Math.max(lane.next,lane.pause)-now;
        if(remaining<=0){lane.next=now+lane.interval;return;}
        await delay(Math.min(remaining,60_000),undefined,{signal:init?.signal??undefined});
      }
    };
    for(let attempt=0;;attempt++){
      await wait();
      const response=await transport(url.href,{...init,redirect:'error'});
      if(response.status!==429)return response;
      const value=response.headers.get('retry-after');
      const seconds=value!==null&&/^\d+$/.test(value)?Number(value):NaN;
      const when=value!==null&&!Number.isFinite(seconds)?Date.parse(value):NaN;
      const cooldown=Number.isFinite(seconds)?seconds*1000:Number.isFinite(when)?when-Date.now():2000;
      lane.pause=Math.max(lane.pause,Date.now()+Math.max(cooldown,lane.interval));
      if(attempt||cooldown>3000)return response;
      await response.body?.cancel();
    }
  };
}

async function optionalJson(path:string):Promise<unknown>{
  try{return JSON.parse(await readFile(path,'utf8'));}
  catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return null;throw error;}
}

async function writeCheckpoint(path:string,value:unknown){
  const temp=path+'.'+randomUUID()+'.tmp';
  await writeFile(temp,JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});
  // Publishing a complete file exclusively also prevents concurrent resume overwrites.
  try{await link(temp,path);}finally{await unlink(temp);}
}

async function openCheckpoint(directory:string,pin:string){
  await mkdir(directory,{recursive:true,mode:0o700});
  if(resolve(await realpath(directory))!==resolve(directory))throw new CensusOutputError('Census checkpoint directory resolves outside its expected path.');
  const manifestPath=join(directory,'manifest.json');
  let manifest=await optionalJson(manifestPath);
  if(manifest===null){
    manifest={schema:CHECKPOINT_SCHEMA,cohortSha256:pin,startedAt:new Date().toISOString()};
    await writeCheckpoint(manifestPath,manifest);
  }
  const header=record(manifest);
  if(header.schema!==CHECKPOINT_SCHEMA||header.cohortSha256!==pin||!isTime(header.startedAt))
    throw new CensusOutputError('Census checkpoint does not match the cohort pin or run format.');
  return {startedAt:header.startedAt,
    async load(index:number,wallet:string){
      const saved=await optionalJson(join(directory,`${index+1}.json`));
      if(saved===null)return null;
      const {schema,cohortSha256,result,resultHash}=record(saved), value=record(result);
      const {rows,rowHashes}=value;
      if(schema!==CHECKPOINT_SCHEMA||cohortSha256!==pin||value.wallet!==wallet||value.walletHash!==hash(wallet)||
        !Array.isArray(rows)||!Array.isArray(rowHashes)||rows.length!==rowHashes.length||
        rows.some((row,i)=>{
          const {rowHash,...item}=record(row);
          return rowHash!==rowHashes[i]||rowHash!==hash(item)||item.walletHash!==value.walletHash;
        })||resultHash!==hash(result))throw new CensusOutputError('Census checkpoint wallet commitments did not verify.');
      return result as CensusWallet;
    },
    save(index:number,result:CensusWallet){
      return writeCheckpoint(join(directory,`${index+1}.json`),{schema:CHECKPOINT_SCHEMA,cohortSha256:pin,result,resultHash:hash(result)});
    }};
}

export async function collectCensus(bytes:Buffer,pin:string,owner:string|undefined,env:Env,transport:typeof fetch=fetch,
  progress?:(finished:number,total:number)=>void,checkpointDirectory?:string){
  const cohort=readCensusCohort(bytes,pin,owner);
  if(!env.COINGECKO_API_KEY?.trim())throw Error('CoinGecko Analyst access is required for the authenticated census.');
  const rpc=new URL(env.LAST_BID_MAINNET_RPC_URL||env.MAINNET_RPC_URL||env.RPC_URL||'https://api.mainnet-beta.solana.com');
  if(rpc.protocol!=='https:'||rpc.username||rpc.password||rpc.hash)throw Error('Use an HTTPS Solana RPC endpoint.');
  const net=new Net({COINGECKO_API_KEY:env.COINGECKO_API_KEY,JUPITER_API_KEY:env.JUPITER_API_KEY,RPC_URL:rpc.href},
    pacedReadTransport(rpc.href,Boolean(env.JUPITER_API_KEY),transport));
  const order=[{wallet:cohort.ownerWallet,selection:null},...cohort.publicWallets];
  order.sort((a,b)=>Number(cohort.formalWalletHashes.includes(hash(b.wallet)))-Number(cohort.formalWalletHashes.includes(hash(a.wallet))));
  const checkpoint=checkpointDirectory?await openCheckpoint(checkpointDirectory,pin):null;
  const cached=checkpoint?await Promise.all(order.map(({wallet},index)=>checkpoint.load(index,wallet))):[];
  if(cached.filter(Boolean).length!==order.length&&await net.rpc('getGenesisHash',[])!==GENESIS)
    throw Error('Census requires the verified Solana genesis hash.');
  const startedAt=checkpoint?.startedAt??new Date().toISOString();
  const wallets:CensusWallet[]=[];
  let privateOwner:CensusWallet|null=null;
  for(const [index,{wallet,selection}] of order.entries()){
    let result=cached[index];
    if(!result){
      const report:WalletScan=await scan(net,wallet,{fallback:true,cap:Number.POSITIVE_INFINITY}).catch(()=>({wallet,mode:'mainnet-readonly',tokenAccounts:null,complete:false,scanned:0,rows:[]}));
      result=projectCensusWallet(report,false,selection);
      await checkpoint?.save(index,result);
    }
    const isOwner=wallet===cohort.ownerWallet;
    if(isOwner)privateOwner=result;
    wallets.push(isOwner?{...result,wallet:null,rows:[]}:result);
    progress?.(wallets.length,order.length);
  }
  const results={schema:'last-bid-loss-census/1',cohortSha256:pin,startedAt,finishedAt:new Date().toISOString(),
    attribution:'Data by CoinGecko API.',...(cohort.shortfallDisclosure?{shortfallDisclosure:cohort.shortfallDisclosure}:{}),formalGate:censusGate(wallets,cohort.formalWalletHashes),
    buyerMetric:censusGate(wallets,cohort.formalWalletHashes,'true_no_route'),wallets};
  return {results,privateOwner};
}

async function main(){
  const args=process.argv.slice(2);
  const flags=new Map<string,string>();
  const usage='Usage: node scripts/census.ts --cohort FILE --sha256 HASH --out NEW_RESULTS_JSON [--private-out artifacts/NEW_PRIVATE_JSON] [--checkpoint artifacts/RUN_DIRECTORY]';
  for(let i=0;i<args.length;i+=2){
    const [flag,value]=[args[i],args[i+1]];
    if(!['--cohort','--sha256','--out','--private-out','--checkpoint'].includes(flag)||flags.has(flag)||!value||value.startsWith('--'))
      throw new CensusOutputError(usage);
    flags.set(flag,value);
  }
  const cohort=flags.get('--cohort'), pin=flags.get('--sha256'), out=flags.get('--out');
  const privateOut=flags.get('--private-out'), checkpointDirectory=flags.get('--checkpoint');
  if(!cohort||!pin||!out)throw new CensusOutputError(usage);
  for(const path of [out,...(privateOut?[privateOut]:[])]){
    let exists=false;
    try{exists=Boolean(await lstat(path));}
    catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
    if(exists)throw new CensusOutputError('Census output already exists. Select an unused output path.');
  }
  await realpath(dirname(resolve(out)));
  if(privateOut&&resolve(privateOut)===resolve(out))throw new CensusOutputError('Public and private census outputs require separate paths.');
  if(privateOut||checkpointDirectory){
    const artifacts=fileURLToPath(new URL('../artifacts/',import.meta.url));
    if([privateOut,checkpointDirectory].some(path=>path&&dirname(resolve(path))!==resolve(artifacts)))
      throw new CensusOutputError('Private census paths must be directly under the ignored artifacts directory.');
    if(privateOut&&checkpointDirectory&&resolve(privateOut)===resolve(checkpointDirectory))throw new CensusOutputError('Private output cannot also be a checkpoint directory.');
    await mkdir(artifacts,{recursive:true,mode:0o700});
    if(resolve(await realpath(artifacts))!==resolve(artifacts))throw new CensusOutputError('Private artifacts directory resolves outside its expected path.');
  }
  const {results,privateOwner}=await collectCensus(await readFile(cohort),pin,process.env.LAST_BID_CENSUS_OWNER_WALLET,process.env,fetch,
    (finished,total)=>console.error(`Census recorded ${finished} of ${total} wallets.`),checkpointDirectory);
  if(privateOut)await writeFile(privateOut,JSON.stringify(privateOwner,null,2)+'\n',{flag:'wx',mode:0o600});
  await writeFile(out,JSON.stringify(results,null,2)+'\n',{flag:'wx'});
  console.log(`Formal market gate ${results.formalGate.status}.`);
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main().catch(error=>{
  console.error(error instanceof CensusOutputError?error.message:'Census stopped. Check the cohort SHA-256, owner commitment, Analyst environment, RPC and unused output paths.');
  process.exitCode=1;
});
