import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {LiteSVM} from 'litesvm';
import {getBase58Decoder,getTransactionDecoder} from '@solana/kit';
import {Keypair,PublicKey,Transaction} from '@solana/web3.js';
import {getAccount,getAssociatedTokenAddressSync,getMint,TOKEN_2022_PROGRAM_ID as token} from '@solana/spl-token';
import {parseConfig,pda} from '../../web/lib/server/abi.ts';
import {run} from '../scripts/operator.mjs';

const {LAST_BID_OPERATOR_TEST_PROGRAM:address,LAST_BID_OPERATOR_TEST_ELF:binary}=process.env;
test('LiteSVM executes all four journaled setup operations once, including a lost funding response',{
  skip:address===undefined&&binary===undefined?'Requires a disposable program ID and its matching ELF. The operator excludes the fixed local address.':false,
},async t=>{
  assert(address&&binary,'Supply both LAST_BID_OPERATOR_TEST_PROGRAM and LAST_BID_OPERATOR_TEST_ELF');
  const dir=await mkdtemp(join(tmpdir(),'last-bid-operator-'));
  t.after(()=>rm(dir,{recursive:true}));
  const svm=new LiteSVM(),program=new PublicKey(address),payer=Keypair.generate();
  const authority=payer.publicKey.toBase58(),seller=Keypair.generate().publicKey,attestor=Keypair.generate().publicKey;
  const loader=new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
  svm.addProgramWithLoader(address,await readFile(binary),loader.toBase58());
  const [programData]=PublicKey.findProgramAddressSync([program.toBuffer()],loader);
  const deployed=svm.getAccount(programData.toBase58()),data=Buffer.from(deployed.data);
  assert.equal(data.readUInt32LE(0),3);
  data[12]=1;payer.publicKey.toBuffer().copy(data,13);
  svm.setAccount({...deployed,data});
  svm.airdrop(authority,100_000_000_000n);
  svm.warpToSlot(2n);
  const records=new Map(),calls={sends:0,keys:0};
  // The adapter emulates Devnet RPC and finality. LiteSVM executes the signed wire and charges fees.
  const rpc={
    async getGenesisHash(){return 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';},
    async getLatestBlockhash(){return {blockhash:svm.latestBlockhash(),lastValidBlockHeight:500};},
    async getMinimumBalanceForRentExemption(size){return Number(svm.minimumBalanceForRentExemption(BigInt(size)));},
    async getBalance(key){return Number(svm.getBalance(key.toBase58())??0n);},
    async getAccountInfo(key){
      const a=svm.getAccount(key.toBase58());
      return a.exists?{owner:new PublicKey(a.programAddress),data:Buffer.from(a.data),executable:a.executable,lamports:Number(a.lamports)}:null;
    },
    async sendRawTransaction(wire,options){
      calls.sends++;
      assert.deepEqual(options,{skipPreflight:false,preflightCommitment:'finalized'});
      const tx=Transaction.from(wire),message=tx.compileMessage();
      const signatures=tx.signatures.map(s=>getBase58Decoder().decode(s.signature));
      const journals=await Promise.all((await readdir(dir)).map(async file=>JSON.parse(await readFile(join(dir,file),'utf8'))));
      const saved=journals.find(row=>row.signature===signatures[0]);
      assert(saved,'The exact public signature must be on disk before submission');
      const sum=()=>message.accountKeys.reduce((n,key)=>n+(svm.getBalance(key.toBase58())??0n),0n);
      const before=sum();
      const result=svm.sendTransaction(getTransactionDecoder().decode(wire));
      assert.equal(typeof result.err,'undefined',result.meta?.().logs().join('\n'));
      const signature=getBase58Decoder().decode(result.signature()),fee=Number(before-sum());
      assert.equal(signature,saved.signature);assert.equal(fee,5000*signatures.length);
      records.set(signature,{slot:Number(svm.getClock().slot),version:message.version,transaction:{message,signatures},meta:{err:null,fee,status:{Ok:null}}});
      if(saved.command==='fund-treasury')throw Error('Funding landed but the response was lost');
      return signature;
    },
    async confirmTransaction({signature},commitment){
      assert.equal(commitment,'finalized');assert(svm.getTransaction(signature));
      return {context:{slot:records.get(signature).slot},value:{err:null}};
    },
    async getTransaction(signature,options){
      assert.equal(options.commitment,'finalized');
      return svm.getTransaction(signature)?records.get(signature):null;
    },
  };
  const deps={connection:async(cluster,noRetries)=>{assert.equal(cluster,'devnet');assert(noRetries);return rpc;},
    keyFromFile:async()=>{calls.keys++;return payer;}};
  const env={LAST_BID_CONFIRM_DEVNET_WRITE:'OWNER_APPROVED_DEVNET_ONLY'};
  async function execute(command,...args){
    const journal=['--operation-id',command,'--journal-dir',dir];
    const argv=[command,...journal,'--authority',authority,'--operator-file','synthetic-only',...args,'--execute','DEVNET'];
    const attempt=run(argv,env,deps);
    if(command==='fund-treasury')await assert.rejects(attempt,/Do not resend/);
    else assert.equal((await attempt).state,'FINALIZED_DEVNET');
    const result=await run(['operation-status',...journal],{},deps);
    assert.equal(result.state,'FINALIZED_DEVNET');
    assert.equal((await run(argv,env,deps)).signature,result.signature);
    assert.deepEqual(calls,{keys:records.size,sends:records.size});
    return result;
  }
  const init=await execute('initialize','--program',address,'--price','25000','--fee','100000','--resale-price','0','--attestor',attestor.toBase58());
  assert.equal(init.config,pda(program,'config').toBase58());
  const config=parseConfig(Buffer.from(svm.getAccount(init.config).data));
  assert(config.admin.equals(payer.publicKey)&&config.signer.equals(attestor));
  assert.deepEqual([config.price,config.fee,config.resale,config.paused,config.configVersion],[25000n,100000n,0n,false,0n]);
  const funding=await execute('fund-treasury','--program',address,'--fund-lamports','25000000','--max-fund-lamports','50000000');
  assert.equal(funding.treasury,pda(program,'treasury').toBase58());
  assert.equal(svm.getBalance(funding.treasury),25_000_000n);
  const created=await execute('create-mint','--token-program','token-2022');
  const mint=new PublicKey(created.mint),initial=await getMint(rpc,mint,'finalized',token);
  assert(initial.mintAuthority.equals(payer.publicKey));assert.equal(initial.freezeAuthority,null);
  assert.equal(initial.decimals,0);assert.equal(initial.supply,0n);
  env.LAST_BID_DEVNET_FIXTURE_MINTS=created.mint;
  const fixture=await execute('mint-fixture','--mint',created.mint,'--seller',seller.toBase58(),'--units','250','--token-program','token-2022');
  const ata=getAssociatedTokenAddressSync(mint,seller,false,token);
  assert.equal(fixture.tokenAccount,ata.toBase58());
  const account=await getAccount(rpc,ata,'finalized',token);
  assert(account.owner.equals(seller)&&account.mint.equals(mint));assert.equal(account.amount,250n);
  assert.equal((await getMint(rpc,mint,'finalized',token)).supply,250n);
  assert.equal((await readdir(dir)).length,4);assert.deepEqual(calls,{keys:4,sends:4});
});
