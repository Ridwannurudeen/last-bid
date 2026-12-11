import {rpcProxy} from '../../../lib/server/rpc-proxy';
export const runtime='nodejs';
export const maxDuration=15;
const rpcUrl=process.env.LAST_BID_MAINNET_RPC_URL||process.env.MAINNET_RPC_URL||'https://api.mainnet-beta.solana.com';
export function POST(req:Request){return rpcProxy(req,rpcUrl);}
