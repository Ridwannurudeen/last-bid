// SPL Token-2022 Mint base layout (82 bytes), padded to the account-type byte
// at offset 165. TLV after it: LE u16 extension, LE u16 length, value bytes.
// Only metadata that has no transfer behavior is admitted. On-chain validation
// and transaction simulation independently enforce the mint policy.
export function supportedMintLayout(data:Buffer, token2022:boolean) {
  if(data.length===82)return data[45]===1;
  if(!token2022||data.length<170||data[45]!==1||data[165]!==1
      ||data.subarray(82,165).some(x=>x!==0))return false;
  const seen=new Set<number>();
  for(let i=166;i<data.length;){
    if(data.length-i<4)return seen.size>0&&data.subarray(i).every(x=>x===0);
    const tag=data.readUInt16LE(i),size=data.readUInt16LE(i+2);
    if(tag===0)return seen.size>0&&data.subarray(i).every(x=>x===0);
    if(seen.has(tag)||i+4+size>data.length||(tag===18?size!==64:tag===19?size<80:true))return false;
    seen.add(tag);
    i+=4+size;
  }
  return seen.size>0;
}
