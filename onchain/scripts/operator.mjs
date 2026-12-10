#!/usr/bin/env node
import {readFile,stat} from 'node:fs/promises';
import {CONFIG_SIZE,VAULT_ACTIVITY_SIZE} from '../../src/chain-layout.ts';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {clusterApiUrl,Connection,Keypair,PublicKey,SystemProgram,Transaction,TransactionInstruction,sendAndConfirmTransaction} from '@solana/web3.js';
import {createAssociatedTokenAccountIdempotentInstruction,createInitializeMint2Instruction,createMintToCheckedInstruction, getAssociatedTokenAddressSync,getMint,getAccount,MINT_SIZE,TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID} from '@solana/spl-token';

const LOCAL='Hob9aPi4eZqxYaCd8Mp5CHM6yHfrUy51itfjREr31yjt';
const DEVNET_GENESIS='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const MAINNET_GENESIS='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const LOADER=new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
const MAX_FIXTURE_UNITS=1_000_000n;
const ROOT=new URL('../',import.meta.url);
const argsAllowed=new Set(['cluster','program','operator-file','seller','mint','token-program','units','price','fee','resale-price','attestor','fund-lamports','max-fund-lamports','execute']);
export const strict=(x,name='Amount')=>{
  if(typeof x!=='string'||!/^(0|[1-9]\d{0,18})$/.test(x))throw Error(name+' must be an unsigned decimal integer');
  return BigInt(x);
};
const pda=(program,seed)=>PublicKey.findProgramAddressSync([Buffer.from(seed)],program)[0];
const k=(pubkey,isWritable=false,isSigner=false)=>({pubkey,isWritable,isSigner});
const disc=(n)=>createHash('sha256').update('global:'+n).digest().subarray(0,8);
const u64=(x)=>{const b=Buffer.alloc(8);b.writeBigUInt64LE(x);return b;};
const pk=(x,name)=>{try{const p=new PublicKey(x);if(p.toBase58()!==x)throw Error();return p;}catch{throw Error(name+' must be a valid public address');}};
export function parse(argv){
  const [command='plan',...tail]=argv;
  if(!['plan','preflight','initialize','fund-treasury','create-mint','mint-fixture'].includes(command))throw Error('Unknown operator command');
  const flags=new Map();
  for(let i=0;i<tail.length;i+=2){
    const name=tail[i].startsWith('--')?tail[i].slice(2):'';
    const v=tail[i+1];
    if(!argsAllowed.has(name)||flags.has(name)||!v||v.startsWith('--'))throw Error('Invalid or repeated operator option');
    flags.set(name,v);
  }
  const cluster=flags.get('cluster')||'devnet';
  if(!['devnet','mainnet-beta'].includes(cluster))throw Error('Unsupported cluster');
  const writes=!['plan','preflight'].includes(command);
  const requested=flags.get('execute');
  if(requested!==undefined&&(!writes||cluster!=='devnet'||requested!=='DEVNET'))throw Error('No mainnet writes are supported; devnet writes require --execute DEVNET.');
  return {command,flags,cluster,writes,execute:!!requested};
}
export function initIx(program,admin,price,fee,resale,attestor){
  const config=pda(program,'config'), programData=PublicKey.findProgramAddressSync([program.toBuffer()],LOADER)[0];
  return new TransactionInstruction({programId:program,keys:[k(config,true),k(admin,true,true),k(program),k(programData),k(SystemProgram.programId)],data:Buffer.concat([disc('initialize'),u64(price),u64(fee),u64(resale),attestor.toBuffer()])});
}
async function connection(cluster){
  const rpc=new Connection(clusterApiUrl(cluster),'confirmed');
  const id=await rpc.getGenesisHash();
  if(id!==(cluster==='devnet'?DEVNET_GENESIS:MAINNET_GENESIS))throw Error('Solana network identity did not match');
  return rpc;
}
async function keyFromFile(path){
  if(!path)throw Error('Pass a protected local --operator-file, never the contents or a key in chat');
  const s=await stat(path);
  if(!s.isFile()||s.size>1000||(process.platform!=='win32'&&(s.mode&0o077)!==0))throw Error('Expected a private owner-readable-only Solana keypair file');
  const json=JSON.parse(await readFile(path,'utf8'));
  if(!Array.isArray(json)||json.length!==64||json.some(x=>!Number.isInteger(x)||x<0||x>255))throw Error('Invalid local keypair file');
  return Keypair.fromSecretKey(Uint8Array.from(json));
}
async function send(rpc,signer,ixs,more=[]){
  const tx=new Transaction().add(...ixs);
  return sendAndConfirmTransaction(rpc,tx,[signer,...more],{commitment:'finalized',skipPreflight:false,maxRetries:2});
}
export async function run(argv,env=process.env){
  const {command,flags,cluster,writes,execute}=parse(argv);
  const read=(n)=>flags.get(n);
  const program=read('program')?pk(read('program'),'Program'):null;
  const file=await readFile(new URL('target/deploy/last_bid.so',ROOT)).catch(()=>null);
  const identity={command,cluster,state:writes&&!execute?'DRY_RUN_ONLY':'READ_ONLY',program:program?.toBase58()??null,
    binary:file?{bytes:file.length,sha256:createHash('sha256').update(file).digest('hex')}:null};
  if(command==='plan'||(writes&&!execute))return {...identity,note:'No RPC writes, deploys, funding, minting, or wallet access. Obtain explicit approval before a live setup.'};
  if(command==='preflight'){
    if(!file)throw Error('Build the exact production-address SBF before estimating rent');
    const rpc=await connection(cluster);
    const sizes=[36,45+file.length,37+file.length,CONFIG_SIZE,VAULT_ACTIVITY_SIZE,165,170];
    const values=await Promise.all(sizes.map(x=>rpc.getMinimumBalanceForRentExemption(x,'finalized')));
    const addresses=program?{config:pda(program,'config').toBase58(),treasury:pda(program,'treasury').toBase58(),vault:pda(program,'vault').toBase58()}:null;
    return {...identity,addresses,rentBalancesLamports:Object.fromEntries(sizes.map((x,i)=>[x,values[i]])), note:'Rent-exempt balances are not a final deployment cost.'};
  }
  if(!execute||cluster!=='devnet'||env.LAST_BID_CONFIRM_DEVNET_WRITE!=='OWNER_APPROVED_DEVNET_ONLY')throw Error('Devnet write not authorized in this environment');
  const rpc=await connection('devnet');
  const operator=await keyFromFile(read('operator-file'));
  if(command==='initialize'||command==='fund-treasury'){
    if(!program||program.toBase58()===LOCAL)throw Error('A separately built and deployed devnet program is required');
    const bytes=await rpc.getAccountInfo(program,'finalized');
    if(!bytes?.executable||!bytes.owner.equals(LOADER))throw Error('Expected an upgradeable devnet program');
    if(command==='initialize'){
      const price=strict(read('price'),'Price'),fee=strict(read('fee'),'Fee'),resale=strict(read('resale-price'),'Resale price');
      if(price===0n||resale===0n)throw Error('Price must be positive');
      const attestor=pk(read('attestor'),'Devnet evidence signer');
      if(attestor.equals(operator.publicKey))throw Error('Use a separate devnet evidence signer');
      if(await rpc.getAccountInfo(pda(program,'config'),'finalized'))throw Error('Program is already initialized');
      const signature=await send(rpc,operator,[initIx(program,operator.publicKey,price,fee,resale,attestor)]);
      return {...identity,state:'FINALIZED_DEVNET',signature,config:pda(program,'config').toBase58()};
    }
    const funds=strict(read('fund-lamports'),'Treasury funding');
    const cap=strict(read('max-fund-lamports'),'Authorized funding cap');
    const treasury=pda(program,'treasury');
    const already=BigInt(await rpc.getBalance(treasury,'finalized'));
    if(!funds||funds>cap||already+funds>cap||!await rpc.getAccountInfo(pda(program,'config'),'finalized'))throw Error('Funding is over cap or config is absent');
    const signature=await send(rpc,operator,[SystemProgram.transfer({fromPubkey:operator.publicKey,toPubkey:treasury,lamports:funds})]);
    return {...identity,state:'FINALIZED_DEVNET',signature,treasury:treasury.toBase58(),lamports:String(funds)};
  }
  const tp=read('token-program')==='token-2022'?TOKEN_2022_PROGRAM_ID:TOKEN_PROGRAM_ID;
  if(read('token-program')&&!['spl','token-2022'].includes(read('token-program')))throw Error('Unsupported test token program');
  if(command==='create-mint'){
    const mint=Keypair.generate();
    const lamports=await rpc.getMinimumBalanceForRentExemption(MINT_SIZE,'confirmed');
    const signature=await send(rpc,operator,[SystemProgram.createAccount({fromPubkey:operator.publicKey,newAccountPubkey:mint.publicKey,lamports,space:MINT_SIZE,programId:tp}),
      createInitializeMint2Instruction(mint.publicKey,0,operator.publicKey,null,tp)],[mint]);
    return {...identity,state:'FINALIZED_DEVNET',signature,mint:mint.publicKey.toBase58(),tokenProgram:tp.toBase58(),decimals:0};
  }
  const mint=pk(read('mint'),'Test mint'),seller=pk(read('seller'),'Seller fixture wallet'),units=strict(read('units'),'Test units');
  if(!units||units>MAX_FIXTURE_UNITS)throw Error('Fixture amount must be in the permitted range');
  if(!(env.LAST_BID_DEVNET_FIXTURE_MINTS??'').split(',').map(x=>x.trim()).includes(mint.toBase58()))throw Error('Mint must be on the owner-approved devnet fixture allowlist');
  const meta=await getMint(rpc,mint,'finalized',tp);
  if(meta.decimals!==0||!meta.mintAuthority?.equals(operator.publicKey)||meta.freezeAuthority||meta.tlvData.length)throw Error('Expected a dedicated, extension-free, non-freezable test mint controlled by this test operator');
  const acct=getAssociatedTokenAddressSync(mint,seller,false,tp);
  const current=await rpc.getAccountInfo(acct,'finalized');
  if(current&&(await getAccount(rpc,acct,'finalized',tp)).amount!==0n)throw Error('This test wallet already holds the selected fixture');
  const signature=await send(rpc,operator,[createAssociatedTokenAccountIdempotentInstruction(operator.publicKey,acct,seller,mint,tp),
    createMintToCheckedInstruction(mint,acct,operator.publicKey,units,0,[],tp)]);
  return {...identity,state:'FINALIZED_DEVNET',signature,mint:mint.toBase58(),seller:seller.toBase58(),tokenAccount:acct.toBase58(),units:String(units)};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  run(process.argv.slice(2)).then(v=>console.log(JSON.stringify(v,null,2))).catch(e=>{console.error(e instanceof Error?e.message:'Operator action failed');process.exitCode=1;});
}
