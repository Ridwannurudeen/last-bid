import type {TransactionInstruction} from '@solana/web3.js';

export const COMPUTE_BUDGET='ComputeBudget111111111111111111111111111111';
export const LIGHTHOUSE='L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95';
export const MAX_WALLET_PRIORITY_LAMPORTS=1_000_000n;

export function walletPriorityFee(instructions:TransactionInstruction[]){
  const seen=new Set<number>();
  let limit=200_000n,price=0n,lighthouse=0;
  for(const ix of instructions){
    const program=ix.programId.toBase58();
    if(program===LIGHTHOUSE&&++lighthouse>8)throw Error('The wallet returned a different transaction (too many Lighthouse instructions). Nothing sent.');
    if(program!==COMPUTE_BUDGET)continue;
    const kind=ix.data[0];
    if(ix.keys.length||seen.has(kind)||!((kind===2&&ix.data.length===5)||(kind===3&&ix.data.length===9)||(kind===4&&ix.data.length===5)))
      throw Error('The wallet returned a different transaction (unsupported ComputeBudget instruction added). Nothing sent.');
    seen.add(kind);
    if(kind===2)limit=BigInt(ix.data.readUInt32LE(1));
    if(kind===3)price=ix.data.readBigUInt64LE(1);
  }
  const fee=(price*limit+999_999n)/1_000_000n;
  if(fee>MAX_WALLET_PRIORITY_LAMPORTS)throw Error('The wallet returned a different transaction (the wallet added a priority fee above 0.001 SOL). Nothing sent.');
  return fee;
}
