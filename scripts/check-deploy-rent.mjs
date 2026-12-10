import {createHash} from 'node:crypto';
import {CONFIG_SIZE} from '../src/chain-layout.ts';
import {readFile} from 'node:fs/promises';

// Read-only: uses a verified cluster's public RPC, never a signer.
const rpc={
  'mainnet-beta':['https://api.mainnet-beta.solana.com','5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'],
  'devnet':['https://api.devnet.solana.com','EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG']
};
const [binary,expected,cluster]=process.argv.slice(2);
if(!binary||!(/^[a-f0-9]{64}$/).test(expected??'')||!Object.hasOwn(rpc,cluster??''))throw Error('Usage: node scripts/check-deploy-rent.mjs EXACT_ELF EXPECTED_SHA256 devnet|mainnet-beta');
const bytes=await readFile(binary);
if(bytes.length<64||bytes.subarray(0,4).toString('hex')!=='7f454c46'||bytes[4]!==2||bytes[5]!==1||bytes.readUInt16LE(18)!==247||bytes.readUInt32LE(48)!==3)
  throw Error('Expected a 64-bit little-endian SBPFv3 deployment ELF; do not quote the legacy emulator binary');
const actual=createHash('sha256').update(bytes).digest('hex');
if(actual!==expected)throw Error('ELF SHA-256 does not match');
const [url,genesis]=rpc[cluster];
let id=0;
async function read(method,params=[]){
  const res=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},cache:'no-store',signal:AbortSignal.timeout(12_000),body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params})});
  if(!res.ok)throw Error('RPC HTTP '+res.status);
  const out=await res.json();
  if(!Object.hasOwn(out,'result'))throw Error('RPC '+method+' unavailable');
  return out.result;
}
if(await read('getGenesisHash')!==genesis)throw Error('Unexpected cluster genesis');
const sizes={program:36,programData:45+bytes.length,temporaryBuffer:37+bytes.length,config:CONFIG_SIZE,splTokenAccount:165,token2022Account:170};
const rent={};
for(const [name,n] of Object.entries(sizes)){
  const amount=await read('getMinimumBalanceForRentExemption',[n,{commitment:'finalized'}]);
  if(!Number.isSafeInteger(amount)||amount<0)throw Error('Invalid RPC rent');
  rent[name]=amount;
}
const threshold=rent.program+rent.programData+rent.temporaryBuffer+rent.config;
console.log(JSON.stringify({cluster,observedAt:new Date().toISOString(),artifactBytes:bytes.length,sha256:actual,sbpfFlag:bytes.readUInt32LE(48),
  rentLamports:rent,peakLamportsExcludingFeesAndFixtures:threshold,peakSolExcludingFeesAndFixtures:threshold/1e9,
  steadyLamportsExcludingFeesAndFixtures:rent.program+rent.programData+rent.config,
  note:'Exact binary length used as max len. Rent-exempt deposits are not network fees. Temporary buffer rent can be returned. Add network fees, treasury and fixture deposits. Devnet and Mainnet may differ.'},null,2));
