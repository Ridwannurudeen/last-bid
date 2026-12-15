import test from 'node:test';
import assert from 'node:assert/strict';
import {AddressLookupTableAccount,ComputeBudgetProgram,PublicKey,TransactionInstruction,TransactionMessage,VersionedTransaction} from '@solana/web3.js';
import {TOKEN,TOKEN22} from '../../src/core.ts';
import {PUMP} from '../../src/pump-acquisition.ts';
import {rpcProxy} from '../lib/server/rpc-proxy.ts';
import {LIGHTHOUSE_PROGRAM,PUMP_CLOSE_ACCUMULATOR,pumpAccumulator} from '../lib/server/exit.ts';

const site='https://last-bid.test';
function fixture(ip:string){
  const sent:string[]=[];
  const upstream:typeof fetch=async (_url,init)=>{
    sent.push(JSON.parse(String(init?.body)).method);
    return Response.json({jsonrpc:'2.0',id:1,result:'ok'});
  };
  const call=(body:unknown,origin:string|null=site,configured=site,host='last-bid.test')=>
    rpcProxy(new Request('http://127.0.0.1/api/rpc',{method:'POST',headers:{
      'content-type':'application/json',host,...(origin===null?{}:{origin}),'x-real-ip':ip,
    },body:JSON.stringify(body)}),'https://rpc.example',upstream,configured);
  return {sent,call};
}
const read={method:'getGenesisHash'};
const send=(data:string)=>({method:'sendTransaction',params:[data,{encoding:'base64'}]});

// Structural v0 order, static programs and a writable source loaded from a table. No signing or network.
const jupiter='JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
function order(program=jupiter){
  const pk=(n:number)=>new PublicKey(Buffer.alloc(32,n));
  const source=pk(2);
  const table=new AddressLookupTableAccount({key:pk(3),state:{deactivationSlot:2n**64n-1n,lastExtendedSlot:0,lastExtendedSlotStartIndex:0,addresses:[source]}});
  const msg=new TransactionMessage({payerKey:pk(1),recentBlockhash:pk(4).toBase58(),instructions:[
    ComputeBudgetProgram.setComputeUnitLimit({units:200000}),
    new TransactionInstruction({programId:new PublicKey(program),keys:[{pubkey:source,isSigner:false,isWritable:true}],data:Buffer.alloc(0)}),
  ]}).compileToV0Message([table]);
  assert.equal(msg.addressTableLookups.length,1);
  return Buffer.from(new VersionedTransaction(msg).serialize()).toString('base64');
}

test('the mainnet RPC proxy forwards only the calls the sale flow needs',async()=>{
  const {sent,call}=fixture('192.0.2.1');
  for(const method of ['getGenesisHash','simulateTransaction','sendTransaction','getSignatureStatuses']){
    const params=method==='sendTransaction'?send(order()).params:method==='simulateTransaction'?[order(),{sigVerify:false,encoding:'base64'}]:[];
    const r=await call({jsonrpc:'2.0',id:1,method,params});
    assert.equal(r.status,200);
    assert.deepEqual(await r.json(),{jsonrpc:'2.0',id:1,result:'ok'});
  }
  for(const body of [{jsonrpc:'2.0',id:1,method:'getProgramAccounts',params:[]},[{jsonrpc:'2.0',id:1,method:'getGenesisHash'}],{jsonrpc:'2.0',id:1}]){
    assert.equal((await call(body)).status,400);
  }
  assert.deepEqual(sent,['getGenesisHash','simulateTransaction','sendTransaction','getSignatureStatuses']);
});

test('RPC needs the configured site origin, or the same HTTPS host with a local development exception',async()=>{
  const {sent,call}=fixture('192.0.2.2');
  for(const r of [await call(read,null),await call(read,'https://other.test'),await call(read,'https://other.test',site,'other.test'),
    await call(read,'http://last-bid.test',''),await call(read,'https://other.test',''),await call(read,site,'bad origin')]){
    assert.equal(r.status,403);
    assert.deepEqual(await r.json(),{error:'Not allowed.'});
  }
  assert.equal(sent.length,0);
  assert.equal((await call(read,site,site+'/','127.0.0.1')).status,200);
  assert.equal((await call(read,site,'')).status,200);
  assert.equal((await call(read,'http://localhost:3000','','localhost:3000')).status,200);
  assert.equal((await call(read,'http://127.0.0.1:3000','','127.0.0.1:3000')).status,200);
});

test('only canonical packets with approved top-level programs reach the mock RPC',async()=>{
  const {sent,call}=fixture('192.0.2.3');
  for(const body of [send(order(new PublicKey(Buffer.alloc(32,8)).toBase58())),send('invalid'),{method:'sendTransaction',params:[]}]){
    const r=await call(body);
    assert.equal(r.status,400);
    assert.deepEqual(await r.json(),{error:'Transaction not allowed.'});
  }
  assert.equal(sent.length,0);
  for(const id of [PUMP,TOKEN,TOKEN22])assert.equal((await call(send(order(id)))).status,200);
  assert.equal(sent.length,3);
  const routers=fixture('192.0.2.5');
  for(const id of ['DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH','proVF4pMXVaYqmy4NjniPh4pqKNfMmsihgd4wdkCX3u'])
    assert.equal((await routers.call(send(order(id)))).status,200);
  assert.equal(routers.sent.length,2);
});

test('relay accepts bounded wallet overhead only on exact reclaim instructions',async()=>{
  const {call,sent}=fixture('192.0.2.21');
  const pk=(n:number)=>new PublicKey(Buffer.alloc(32,n)),payerKey=pk(1);
  const packet=(...instructions:TransactionInstruction[])=>{
    const message=new TransactionMessage({payerKey,recentBlockhash:pk(4).toBase58(),instructions}).compileToV0Message();
    return send(Buffer.from(new VersionedTransaction(message).serialize()).toString('base64'));
  };
  const limit=ComputeBudgetProgram.setComputeUnitLimit({units:13000});
  const price=ComputeBudgetProgram.setComputeUnitPrice({microLamports:5000});
  const lighthouse=new TransactionInstruction({programId:new PublicKey(LIGHTHOUSE_PROGRAM),keys:[],data:Buffer.from([3])});
  const withdraw=(id:string,destination=payerKey)=>new TransactionInstruction({programId:new PublicKey(id),data:Buffer.from([38]),
    keys:[pk(2),destination,payerKey].map((pubkey,i)=>({pubkey,isWritable:i<2,isSigner:i===2}))});
  for(const id of [TOKEN,TOKEN22])assert.equal((await call(packet(limit,price,withdraw(id),lighthouse))).status,200);
  const expensive=ComputeBudgetProgram.setComputeUnitPrice({microLamports:77000000});
  for(const body of [packet(limit,expensive,withdraw(TOKEN)),packet(limit,expensive,withdraw(TOKEN),lighthouse),
    packet(limit,price,withdraw(TOKEN,pk(3)),lighthouse),packet(price,withdraw(TOKEN),limit,lighthouse)])
    assert.equal((await call(body)).status,400);
  assert.equal(sent.length,2);

  const pump=fixture('192.0.2.22'),programId=new PublicKey(PUMP);
  const [event]=PublicKey.findProgramAddressSync([Buffer.from('__event_authority')],programId);
  const close=(account:PublicKey)=>new TransactionInstruction({programId,data:PUMP_CLOSE_ACCUMULATOR,
    keys:[payerKey,account,event,programId].map((pubkey,i)=>({pubkey,isWritable:i<2,isSigner:i===0}))});
  const pumpLimit=ComputeBudgetProgram.setComputeUnitLimit({units:100000});
  const accumulator=new PublicKey(pumpAccumulator(payerKey.toBase58()));
  assert.equal((await pump.call(packet(pumpLimit,price,lighthouse,close(accumulator)))).status,200);
  assert.equal((await pump.call(packet(pumpLimit,price,lighthouse,close(pk(3))))).status,400);
  assert.equal((await pump.call(packet(limit,price,withdraw(TOKEN)))).status,200);
  assert.equal((await pump.call(packet(limit,limit,price,withdraw(TOKEN),lighthouse))).status,400);
  assert.equal((await pump.call(packet(limit,price,withdraw(TOKEN),...Array(9).fill(lighthouse)))).status,400);
  assert.equal((await pump.call(packet(limit,price,withdraw(TOKEN),lighthouse,close(accumulator)))).status,400);
  assert.equal(pump.sent.length,2);
});

test('60 calls and 6 sends per rolling minute per IP, including simulation traffic',async t=>{
  let now=100000;
  t.mock.method(Date,'now',()=>now);
  const {sent,call}=fixture('192.0.2.4');
  const tx=send(order());
  for(let i=0;i<6;i++)assert.equal((await call(tx)).status,200);
  assert.equal((await call(tx)).status,429);
  now+=59000;
  for(let i=0;i<53;i++)assert.equal((await call({method:'simulateTransaction',params:[tx.params[0],{encoding:'base64',sigVerify:false}]})).status,200);
  assert.equal((await call(read)).status,429);
  assert.equal(sent.length,59);
  assert.equal((await fixture('2001:db8::1').call(tx)).status,200);
  now+=1000;
  assert.equal((await call(tx)).status,200);
  for(let i=0;i<6;i++)assert.equal((await call(read)).status,200);
  assert.equal((await call(read)).status,429);
});

test('block height accepts only the finalized recovery config',async()=>{
  const {sent,call}=fixture('192.0.2.6');
  const method='getBlockHeight',config={commitment:'finalized'};
  for(const params of [undefined,null,config,[],[null],[{}],['finalized'],[{commitment:'confirmed'}],
    [{commitment:'processed'}],[{...config,minContextSlot:1}],[config,config]]){
    assert.equal((await call({method,params})).status,400);
  }
  assert.deepEqual(sent,[]);
  assert.equal((await call({method,params:[config]})).status,200);
  assert.deepEqual(sent,[method]);
});

test('reclaim can read one confirmed base64 transaction only with the exact versioned lookup options',async()=>{
  const {sent,call}=fixture('192.0.2.5');
  const signature='3'.repeat(88),options={encoding:'base64',commitment:'confirmed',maxSupportedTransactionVersion:0};
  for(const params of [[signature],[signature,{...options,encoding:'json'}],[signature,{...options,commitment:'processed'}],
    [signature,{...options,maxSupportedTransactionVersion:1}],[signature,{...options,extra:true}],[signature,options,1],
    ['invalid',options],['1'.repeat(64),options]]){
    assert.equal((await call({method:'getTransaction',params})).status,400);
  }
  assert.equal(sent.length,0);
  assert.equal((await call({method:'getTransaction',params:[signature,options]})).status,200);
  assert.deepEqual(sent,['getTransaction']);
});

const hosted={NODE_ENV:'production',LAST_BID_KV_REST_URL:'https://rpc-fixture.upstash.io',LAST_BID_KV_REST_TOKEN:'mock',
  LAST_BID_MAINNET_RPC_PREVIEW_RPM:'12',LAST_BID_MAINNET_RPC_SALE_RPM:'3',LAST_BID_JUPITER_PREVIEW_RPM:'2',LAST_BID_JUPITER_SALE_RPM:'1'};
const request=(body:unknown,signal?:AbortSignal)=>new Request(site+'/api/rpc',{method:'POST',signal,
  headers:{origin:site,'x-real-ip':'192.0.2.10'},body:JSON.stringify(body)});

test('hosted relay checks shared RPC capacity before fetch and keeps reads out of the sale allowance',async()=>{
  const calls:string[]=[];
  let admission='limited';
  const transport:typeof fetch=async(url,init)=>{
    const body=JSON.parse(String(init?.body));
    if(url===hosted.LAST_BID_KV_REST_URL){
      calls.push(body[3]+':'+body[4]);
      return Response.json({result:admission});
    }
    calls.push(body.method);
    return Response.json({result:'ok'});
  };
  const call=(body:unknown)=>rpcProxy(request(body),'https://rpc.example',transport,site,hosted);
  assert.equal((await call(read)).status,429);
  assert.equal((await call(send(order()))).status,429);
  admission='allowed';
  assert.equal((await call(read)).status,200);
  assert.equal((await call({method:'simulateTransaction',params:[order(),{encoding:'base64',sigVerify:false}]})).status,200);
  assert.equal((await call(send(order()))).status,200);
  const preview='last-bid:v1:upstream:mainnet-beta:rpc:preview:12',sale='last-bid:v1:upstream:mainnet-beta:rpc:sale:3';
  assert.deepEqual(calls,[preview,sale,preview,'getGenesisHash',preview,'simulateTransaction',sale,'sendTransaction']);
});

test('cancellation during admission or transport stops the relay without a late success',async()=>{
  for(const stage of ['admission','transport']){
    const controller=new AbortController();
    const calls:string[]=[];
    let interrupted=false;
    const transport:typeof fetch=async(url,init)=>{
      const here=url===hosted.LAST_BID_KV_REST_URL?'admission':'transport';
      calls.push(here);
      if(here===stage){
        controller.abort();
        interrupted=init?.signal?.aborted===true;
      }
      return Response.json({result:'allowed'});
    };
    const reply=await rpcProxy(request(read,controller.signal),'https://rpc.example',transport,site,hosted);
    assert.equal(reply.status,504);
    assert.equal(interrupted,true);
    assert.deepEqual(calls,stage==='admission'?['admission']:['admission','transport']);
  }
});

test('the relay deadline also ends a stalled request body before any provider work',{timeout:2000},async t=>{
  const controller=new AbortController();
  const timeouts:number[]=[];
  t.mock.method(AbortSignal,'timeout',(ms:number)=>{timeouts.push(ms);return controller.signal;});
  const init={method:'POST',headers:{origin:site},body:new ReadableStream<Uint8Array>(),duplex:'half'};
  const reply=rpcProxy(new Request(site+'/api/rpc',init),'https://rpc.example',async()=>assert.fail('unexpected RPC'),site,{});
  controller.abort();
  assert.equal((await reply).status,504);
  assert.deepEqual(timeouts,[9000]);
});

test('relay caps actual provider response bytes and preserves a complete result at the limit',async()=>{
  const limit=1024*1024;
  const body=Buffer.from(JSON.stringify({result:'x'.repeat(limit-13)}));
  assert.equal(body.length,limit);
  const relay=(response:Response)=>rpcProxy(request(read),'https://rpc.example',async()=>response,site,{});
  const complete=await relay(new Response(body));
  assert.equal(complete.status,200);
  assert.equal((await complete.arrayBuffer()).byteLength,limit);
  const large=new Response(new ReadableStream<Uint8Array>({
    start(controller){controller.enqueue(body);controller.enqueue(Buffer.from(' '));controller.close();}
  }));
  const rejected=await relay(large);
  assert.equal(rejected.status,502);
  assert.equal(rejected.headers.get('cache-control'),'no-store');
  const declared=new Response('{}',{headers:{'content-length':String(limit+1)}});
  assert.equal((await relay(declared)).status,502);
});

test('a rejected send carries the preflight error code into the message web3.js keeps',async()=>{
  const upstream:typeof fetch=async ()=>Response.json({jsonrpc:'2.0',id:1,error:{code:-32002,message:'Transaction simulation failed',data:{err:{InstructionError:[0,'InvalidInstructionData']},logs:[]}}});
  const r=await rpcProxy(new Request('http://127.0.0.1/api/rpc',{method:'POST',headers:{'content-type':'application/json',host:'last-bid.test',origin:site,'x-real-ip':'192.0.2.77'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,...send(order())})}),'https://rpc.example',upstream,site);
  assert.equal((await r.json()).error.message,'Transaction simulation failed: {"InstructionError":[0,"InvalidInstructionData"]}');
});
