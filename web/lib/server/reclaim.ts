import {
  ComputeBudgetProgram, PACKET_DATA_SIZE, PublicKey, TransactionInstruction,
  TransactionMessage, VersionedTransaction,
} from '@solana/web3.js';
import {pubkey,SOL,TOKEN,TOKEN22} from '../../../src/core.ts';
import {PUMP} from '../../../src/pump-acquisition.ts';
import type {Net} from '../../../src/providers.ts';
import {PUMP_CLOSE_ACCUMULATOR,pumpAccumulator} from './exit.ts';

type Rpc = Pick<Net,'rpc'>;
type Position = {address:string;program:string;depositLamports:string;surplusLamports:string};
export type ReclaimSummary = {
  accounts:number; depositLamports:string; surplusLamports:string; accountsWithSurplus:number;
  nativeAccounts:number; positions:Position[]; minimumBySize:Record<string,string>;
  pumpAccumulator:{exists:boolean;lamports:string}; at:string;
};
export type ReclaimRequest = {wallet:string;accounts?:string[];cursor?:number;maxTransactions?:number};
type Packet = {kind:'pump'|'withdraw';transaction:string;accounts:string[];
  expectedChangeLamports:string;feeLamports:string;unitsConsumed:number|null};
export type ReclaimBatch = {
  wallet:string;at:string;transactions:Packet[];expectedChangeLamports:string;feeLamports:string;
  excludedAccounts:number;nextCursor:number|null;blockhash:string;lastValidBlockHeight:number;
};
export class InvalidReclaim extends Error {}

// Count the compute budget itself against the 20-instruction wire limit.
const PER_PACKET=19, MAX_PACKETS=20, MIN_SURPLUS=1_000n;
const nativeMint22='9pan9bMn5HatX4EJdBwg9VgCa7Uz5HL8N1m5D3NdXejP';
const slice={commitment:'confirmed',encoding:'base64',dataSlice:{offset:0,length:0}};
const uint=(n:unknown):n is number=>Number.isSafeInteger(n)&&(n as number)>=0;
const nonNegative=(n:unknown)=>{
  if(!uint(n))throw Error('Unverified RPC balance.');
  return BigInt(n);
};
const sum=(values:string[])=>String(values.reduce((a,b)=>a+BigInt(b),0n));

export function validReclaim(input:unknown):input is ReclaimRequest {
  if(!input||typeof input!=='object'||Array.isArray(input))return false;
  const x=input as Record<string,unknown>, list=x.accounts;
  return pubkey(x.wallet) && (x.cursor===undefined||uint(x.cursor)) &&
    (x.maxTransactions===undefined||uint(x.maxTransactions)&&x.maxTransactions>0&&x.maxTransactions<=MAX_PACKETS) &&
    (list===undefined||Array.isArray(list)&&list.length>0&&list.length<=400&&
      list.every(pubkey)&&new Set(list).size===list.length);
}

// A zero-byte inventory also includes wrapped SOL. Its lamports are not all rent; identify
// both native mints separately without loading any token data or counting principal as surplus.
async function inventory(wallet:string,net:Rpc) {
  if(!pubkey(wallet))throw new InvalidReclaim('Enter a valid Solana wallet address.');
  const pump=pumpAccumulator(wallet);
  const [classic,extended,accumulator]=await Promise.all([
    net.rpc('getTokenAccountsByOwner',[wallet,{programId:TOKEN},slice]),
    net.rpc('getTokenAccountsByOwner',[wallet,{programId:TOKEN22},slice]),
    net.rpc('getAccountInfo',[pump,slice]),
  ]);
  const seen=new Set<string>(),sizes=new Set<number>();
  const rows:{address:string;program:string;space:number;deposit:bigint}[]=[];
  const native=new Set<string>();
  for(const [result,program,mint] of [[classic,TOKEN,SOL],[extended,TOKEN22,nativeMint22]] as const){
    if(!Array.isArray(result?.value))throw Error('Missing token inventory.');
    for(const row of result.value){
      const a=row?.account,address=row?.pubkey,space=a?.space;
      if(!pubkey(address)||address===wallet||seen.has(address)||a?.owner!==program||
        !uint(space)||space<165||space>10_485_760||program===TOKEN&&space!==165)
        throw Error('Malformed token inventory.');
      rows.push({address,program,space,deposit:nonNegative(a.lamports)});
      seen.add(address);
      sizes.add(space);
    }
    if(!result.value.length)continue;
    const wrapped=await net.rpc('getTokenAccountsByOwner',[wallet,{mint},{
      ...slice,...(uint(result.context?.slot)?{minContextSlot:result.context.slot}:{}),
    }]);
    if(!Array.isArray(wrapped?.value))throw Error('Wrapped SOL inventory unavailable.');
    for(const row of wrapped.value){
      if(!pubkey(row?.pubkey)||row?.account?.owner!==program)throw Error('Malformed native account.');
      if(seen.has(row.pubkey))native.add(row.pubkey);
    }
  }
  const minimumBySize:Record<string,string>={};
  for(const space of sizes){
    const rent=nonNegative(await net.rpc('getMinimumBalanceForRentExemption',[space,{commitment:'confirmed'}]));
    if(!rent)throw Error('Missing rent minimum.');
    minimumBySize[space]=String(rent);
  }
  const a=accumulator?.value;
  if(a!==null&&(a?.owner!==PUMP||!uint(a?.lamports)))throw Error('Unverified pump accumulator.');
  const positions:Position[]=[];
  const spaces=new Map<string,number>();
  for(const {address,program,space,deposit} of rows){
    if(native.has(address))continue;
    const surplus=deposit-BigInt(minimumBySize[space]);
    positions.push({address,program,depositLamports:String(deposit),surplusLamports:String(surplus>0n?surplus:0n)});
    spaces.set(address,space);
  }
  positions.sort((a,b)=>a.address<b.address?-1:a.address>b.address?1:0);
  const summary:ReclaimSummary={
    accounts:rows.length,nativeAccounts:native.size,positions,minimumBySize,
    depositLamports:sum(positions.map(p=>p.depositLamports)),
    surplusLamports:sum(positions.map(p=>p.surplusLamports)),
    accountsWithSurplus:positions.filter(p=>p.surplusLamports!=='0').length,
    pumpAccumulator:{exists:a!==null,lamports:String(a?.lamports??0)},at:new Date().toISOString(),
  };
  return {summary,spaces,pump};
}

export async function reclaimSummary(wallet:string,net:Rpc):Promise<ReclaimSummary>{
  return (await inventory(wallet,net)).summary;
}

// Read only the candidate SPL headers. Do not trust a posted source, an older scan,
// a changed owner/size/deposit, or a native account. Frozen/delegated accounts go to
// simulation too; only an actual successful withdrawal counts.
async function currentSources(net:Rpc,wallet:PublicKey,positions:Position[],spaces:Map<string,number>){
  const verified:Position[]=[];
  for(let i=0;i<positions.length;i+=100){
    const page=positions.slice(i,i+100);
    const {value}=await net.rpc('getMultipleAccounts',[page.map(p=>p.address),{
      ...slice,dataSlice:{offset:0,length:166},
    }]);
    if(!Array.isArray(value)||value.length!==page.length)throw Error('Incomplete account headers.');
    page.forEach((p,j)=>{
      const a=value[j],space=spaces.get(p.address);
      if(!space||a?.owner!==p.program||a.space!==space||!uint(a.lamports)||String(a.lamports)!==p.depositLamports||
        !Array.isArray(a.data)||a.data[1]!=='base64'||typeof a.data[0]!=='string')return;
      const b=Buffer.from(a.data[0],'base64');
      if(b.length!==Math.min(space,166)||b.toString('base64')!==a.data[0]||
        !b.subarray(32,64).equals(wallet.toBuffer())||b.readUInt32LE(109)!==0||
        ![1,2].includes(b[108])||space>165&&b[165]!==2)return;
      const mint=new PublicKey(b.subarray(0,32)).toBase58();
      if(mint!==SOL&&mint!==nativeMint22)verified.push(p);
    });
  }
  return verified;
}

function unsigned(wallet:PublicKey,blockhash:string,positions:Position[],pump?:string){
  const instructions=[ComputeBudgetProgram.setComputeUnitLimit({units:pump?100_000:10_000+3_000*positions.length})];
  const key=(pubkey:PublicKey,isWritable=true,isSigner=false)=>({pubkey,isSigner,isWritable});
  if(pump){
    const programId=new PublicKey(PUMP);
    const [event]=PublicKey.findProgramAddressSync([Buffer.from('__event_authority')],programId);
    instructions.push(new TransactionInstruction({programId,data:PUMP_CLOSE_ACCUMULATOR,
      keys:[key(wallet,true,true),key(new PublicKey(pump)),key(event,false),key(programId,false)]}));
  }else{
    for(const p of positions)instructions.push(new TransactionInstruction({
      programId:new PublicKey(p.program),data:Buffer.from([38]),
      keys:[key(new PublicKey(p.address)),key(wallet),key(wallet,false,true)],
    }));
  }
  if(instructions.length<2||instructions.length>20)throw Error('Unexpected reclaim instruction count.');
  const message=new TransactionMessage({payerKey:wallet,recentBlockhash:blockhash,instructions}).compileToV0Message();
  const bytes=new VersionedTransaction(message).serialize();
  if(bytes.length>=PACKET_DATA_SIZE)throw Error('Reclaim packet too large.');
  return Buffer.from(bytes).toString('base64');
}

type Plan={positions:Position[];pump?:string;pumpLamports?:string};
async function simulate(net:Rpc,wallet:PublicKey,blockhash:string,plan:Plan):Promise<Packet|null>{
  const {pump,positions}=plan;
  const transaction=unsigned(wallet,blockhash,positions,pump);
  // A transport failure, like an on-chain rejection, must never return that packet.
  const result=await net.rpc('simulateTransaction',[transaction,{
    encoding:'base64',sigVerify:false,replaceRecentBlockhash:true,commitment:'confirmed',
  }]).catch(()=>null);
  const value=result?.value;
  if(value?.err!==null)return null;
  // Fee payer is static account 0. Require a coherent pre/post pair from this simulation;
  // mixing a separate getBalance slot with the simulated wallet can invent a gain.
  const pre=value.preBalances?.[0],post=value.postBalances?.[0],fee=value.fee;
  if(!uint(pre)||!uint(post)||!uint(fee)||fee===0||post<=pre)return null;
  const netChange=BigInt(post)-BigInt(pre);
  const gross=pump?plan.pumpLamports!:sum(positions.map(p=>p.surplusLamports));
  if(netChange+BigInt(fee)!==BigInt(gross))return null;
  return {
    kind:pump?'pump':'withdraw',transaction,accounts:pump?[pump]:positions.map(p=>p.address),
    expectedChangeLamports:String(netChange),feeLamports:String(fee),
    unitsConsumed:uint(value.unitsConsumed)?value.unitsConsumed:null,
  };
}

export async function reclaimBatch(input:ReclaimRequest,net:Rpc):Promise<ReclaimBatch>{
  if(!validReclaim(input))throw new InvalidReclaim('Invalid wallet, source list or batch cursor.');
  const {wallet,accounts,cursor=0,maxTransactions=MAX_PACKETS}=input;
  const {summary,spaces,pump}=await inventory(wallet,net);
  if(accounts?.some(address=>!spaces.has(address)))
    throw new InvalidReclaim('Selected accounts changed. Run a new check.');
  const selected=accounts?new Set(accounts):null;
  const plans:Plan[]=[];
  if(cursor===0&&summary.pumpAccumulator.exists)
    plans.push({positions:[],pump,pumpLamports:summary.pumpAccumulator.lamports});
  // Cursor 0 is reserved for pump, even if it is closed between pages. Use the
  // full address order, not the shrinking set with surplus, to avoid skipping a page.
  const limit=(maxTransactions-plans.length)*PER_PACKET;
  const candidates:Position[]=[];
  let nextCursor:number|null=null;
  for(let i=Math.max(0,cursor-1);i<summary.positions.length;i++){
    const p=summary.positions[i];
    if(selected&&!selected.has(p.address)||BigInt(p.surplusLamports)<MIN_SURPLUS)continue;
    if(candidates.length===limit){nextCursor=i+1;break;}
    candidates.push(p);
  }
  const owner=new PublicKey(wallet);
  const verified=await currentSources(net,owner,candidates,spaces);
  for(let i=0;i<verified.length;i+=PER_PACKET)plans.push({positions:verified.slice(i,i+PER_PACKET)});
  const {value}=await net.rpc('getLatestBlockhash',[{commitment:'confirmed'}]);
  if(!pubkey(value?.blockhash)||!uint(value.lastValidBlockHeight))throw Error('Blockhash unavailable.');
  const {blockhash,lastValidBlockHeight}=value;
  let excludedAccounts=candidates.length-verified.length;
  const transactions:Packet[]=[];
  // Keep requests bounded even for large wallets. A rejected transaction is atomic:
  // count every excluded source rather than implying that any sibling succeeded.
  for(let i=0;i<plans.length;i+=3){
    const page=plans.slice(i,i+3);
    const results=await Promise.all(page.map(plan=>simulate(net,owner,blockhash,plan)));
    results.forEach((tx,j)=>{
      if(tx)transactions.push(tx);
      else excludedAccounts+=page[j].pump?1:page[j].positions.length;
    });
  }
  return {
    wallet,at:new Date().toISOString(),transactions,excludedAccounts,nextCursor,blockhash,lastValidBlockHeight,
    expectedChangeLamports:sum(transactions.map(tx=>tx.expectedChangeLamports)),
    feeLamports:sum(transactions.map(tx=>tx.feeLamports)),
  };
}
