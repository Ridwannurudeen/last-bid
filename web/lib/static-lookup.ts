import {Buffer} from 'buffer';
import {AddressLookupTableAccount,PublicKey,SystemProgram,SYSVAR_INSTRUCTIONS_PUBKEY} from '@solana/web3.js';

export function staticSaleAddresses(program:PublicKey):PublicKey[]{
  const pda=(s:string)=>PublicKey.findProgramAddressSync([Buffer.from(s)],program)[0];
  return [pda('config'),pda('treasury'),pda('vault'),new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'),
    new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'),new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'),
    SystemProgram.programId,SYSVAR_INSTRUCTIONS_PUBKEY,pda('__event_authority'),program];
}
export function verifiedStaticTable(table:AddressLookupTableAccount|null,program:PublicKey,slot:number){
  const expected=staticSaleAddresses(program);
  return Boolean(table?.isActive()&&!table.state.authority&&table.state.lastExtendedSlot<slot&&
    table.state.addresses.length===expected.length&&table.state.addresses.every((key,i)=>key.equals(expected[i])));
}
export const MAX_WIRE_BYTES=1232;
export function allocatePacketFee(total:bigint,count:number):bigint[]{
  if(total<0n||!Number.isInteger(count)||count<1||count>5)throw Error('Invalid packet fee or item count.');
  const n=BigInt(count);
  return Array.from({length:count},(_,i)=>total/n+(BigInt(i)<total%n?1n:0n));
}
