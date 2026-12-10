import assert from 'node:assert/strict';
import {test} from 'node:test';
import {supportedMintLayout} from '../lib/server/mint-layout.ts';

function tlv(tag:number,n:number){
  const out=Buffer.alloc(4+n);
  out.writeUInt16LE(tag);
  out.writeUInt16LE(n,2);
  return out;
}
const base=Buffer.alloc(82);base[45]=1;
const header=Buffer.concat([base,Buffer.alloc(83),Buffer.of(1)]);
const mint=(...entries:Buffer[])=>Buffer.concat([header,...entries]);

test('raw mint guard agrees with metadata-only policy and rejects bad TLV',()=>{
  const pointer=tlv(18,64),metadata=tlv(19,80);
  assert.ok(supportedMintLayout(base,false));
  assert.ok(supportedMintLayout(base,true));
  assert.ok(supportedMintLayout(mint(pointer,metadata),true));
  assert.ok(supportedMintLayout(mint(pointer,metadata,Buffer.alloc(2)),true));
  assert.equal(supportedMintLayout(mint(pointer),false),false);
  for(const tag of [1,9,12,14,65535])
    assert.equal(supportedMintLayout(mint(pointer,metadata,tlv(tag,80)),true),false);
  for(const bytes of [mint(pointer,pointer),mint(tlv(18,63)),mint(tlv(19,79)),mint(metadata).subarray(0,-1),mint(metadata,Buffer.of(1,0)),mint(),mint(metadata,Buffer.of(0,0,1,0))])
    assert.equal(supportedMintLayout(bytes,true),false);
  const wrongType=mint(pointer);wrongType[165]=2;
  assert.equal(supportedMintLayout(wrongType,true),false);
});
