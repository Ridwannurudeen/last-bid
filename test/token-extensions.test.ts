import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Net} from '../src/providers.ts';
import {TOKEN22,USDC,TOKEN} from '../src/core.ts';

const row={address:USDC,mint:USDC,program:TOKEN22,state:'initialized',tokenExtensions:['immutableOwner']};
const names=(...xs:string[])=>xs.map(extension=>({extension,state:{}}));
function rpc(mintExtensions:unknown, accountExtension?:unknown){
  return new Net({},async (_url,req)=>{
    const {method,params}=JSON.parse(req?.body as string);
    if(method==='getTokenAccountsByOwner'){
      return Response.json({result:{value:params[1].programId===TOKEN?[]:[{
        pubkey:USDC,account:{owner:TOKEN22,lamports:1500000,data:{parsed:{info:{
          mint:USDC,owner:USDC,state:'initialized',tokenAmount:{amount:'42',decimals:6},extensions:accountExtension
        }}}}
      }]}});
    }
    assert.equal(method,'getAccountInfo');
    return Response.json({result:{value:{owner:TOKEN22,data:{parsed:{info:{extensions:mintExtensions}}}}}});
  });
}
test('allows extension-free and metadata-only mints, preserving unsafe mint fail-closed',async()=>{
  for(const allowed of [undefined,names('metadataPointer'),names('metadataPointer','tokenMetadata')]){
    assert.equal((await rpc(allowed).transfer(row,USDC)).kind,'ok');
  }
  for(const bad of ['transferFeeConfig','transferHook','nonTransferable','permanentDelegate','unknown']){
    assert.equal((await rpc(names('metadataPointer','tokenMetadata',bad)).transfer(row,USDC)).kind,'blocked');
  }
  assert.equal((await rpc(names('metadataPointer','metadataPointer')).transfer(row,USDC)).kind,'unknown');
  assert.equal((await rpc({name:'invalid'}).transfer(row,USDC)).kind,'unknown');
});
test('account extensions use a separate immutable-owner-only policy',async()=>{
  for(const [extension,status] of [[names('immutableOwner'),'ok'],[names('memoTransfer'),'blocked'],[names('cpiGuard'),'blocked'],[[null],'unknown']] as const){
    const net=rpc(names('metadataPointer'),extension);
    const [account]=await net.accounts(USDC);
    assert.equal((await net.transfer(account,USDC)).kind,status);
  }
});
