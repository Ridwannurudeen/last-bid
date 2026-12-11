import {PublicKey} from '@solana/web3.js';
import {SOL,TOKEN} from '../../src/core.ts';
import {PUMP,PUMP_SWAP} from '../../src/pump-acquisition.ts';
import {ata,pda} from './server/abi.ts';

const pump=new PublicKey(PUMP),amm=new PublicKey(PUMP_SWAP),quote=new PublicKey(SOL);
export function pumpAddresses(venue:'pump'|'pumpswap',mint:string,tokenProgram:string){
  const base=new PublicKey(mint),token=new PublicKey(tokenProgram),curve=venue==='pump';
  // Pump's migrate instruction creates only this index-zero SOL pool.
  const owner=PublicKey.findProgramAddressSync([Buffer.from(curve?'bonding-curve':'pool-authority'),base.toBuffer()],pump)[0];
  const authority=curve?owner:PublicKey.findProgramAddressSync([
    Buffer.from('pool'),Buffer.alloc(2),owner.toBuffer(),base.toBuffer(),quote.toBuffer(),
  ],amm)[0];
  return {authority:authority.toBase58(),baseVault:ata(authority,base,token).toBase58(),
    quoteVault:curve?null:ata(authority,quote,new PublicKey(TOKEN)).toBase58(),
    eventAuthority:pda(curve?pump:amm,'__event_authority').toBase58()};
}
