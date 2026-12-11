import {pubkey,raw,SOL,TOKEN,TOKEN22} from './core.ts';

export const PUMP='6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
export const PUMP_SWAP='pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
const OBSERVED_WSOL_RENT=2_039_280;
const SYSTEM='11111111111111111111111111111111';
const ABC='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
type Venue='pump'|'pumpswap';
type Addresses=(venue:Venue,mint:string,program:string)=>{authority:string;baseVault:string;quoteVault:string|null;eventAuthority:string};
type Account={address:string;mint:string;program:string;decimals:number};
type Ix={programId:string;stackHeight:number;accounts?:string[];data?:string;parsed?:{type:string;info:{
  source?:string;destination?:string;authority?:string;account?:string;owner?:string;mint?:string;lamports?:number;
  newAccount?:string;space?:number;amount?:string;
  tokenAmount?:{amount:string;decimals:number};
}}};
type Balance={accountIndex:number;mint:string;owner:string;programId:string;uiTokenAmount:{amount:string;decimals:number}};
type ParsedTx={blockTime:number;transaction:{signatures:string[];message:{
  accountKeys:{pubkey:string;signer:boolean}[];instructions:Ix[];
}};meta:{err:unknown;preTokenBalances:Balance[];postTokenBalances:Balance[];innerInstructions:{index:number;instructions:Ix[]}[]}};

export function hasPumpInteraction(value:unknown){
  const tx=value as ParsedTx;
  const found=(ixs:Ix[])=>Array.isArray(ixs)&&ixs.some(ix=>ix?.programId===PUMP||ix?.programId===PUMP_SWAP);
  return found(tx?.transaction?.message?.instructions)||Array.isArray(tx?.meta?.innerInstructions)&&
    tx.meta.innerInstructions.some(group=>found(group?.instructions));
}

function decode(s:unknown){
  if(typeof s!=='string'||!s.length||s.length>680)return null;
  let n=0n;
  for(const c of s){const i=ABC.indexOf(c);if(i<0)return null;n=n*58n+BigInt(i);}
  const bytes:number[]=[];
  for(;n;n>>=8n)bytes.push(Number(n&255n));
  return Buffer.concat([Buffer.alloc(s.match(/^1+/)?.[0].length??0),Buffer.from(bytes.reverse())]);
}
function bound(bytes:Buffer,offset:number,key:string){
  const decoded=decode(key);
  return decoded?.length===32&&bytes.subarray(offset,offset+32).equals(decoded);
}

// Preserve invocation order. Sibling transfers and rent funding are never swap inputs.
function flatten(tx:ParsedTx){
  const top=tx.transaction.message.instructions,groups=tx.meta.innerInstructions;
  if(!Array.isArray(top)||!Array.isArray(groups))return null;
  const inner=new Map<number,Ix[]>();
  for(const g of groups){
    if(!Number.isInteger(g?.index)||g.index<0||g.index>=top.length||inner.has(g.index)||!Array.isArray(g.instructions))return null;
    inner.set(g.index,g.instructions);
  }
  const all:Ix[]=[];
  for(const [i,ix] of top.entries()){
    if(!ix||ix.stackHeight!==1)return null;
    all.push(ix);
    let depth=1;
    for(const child of inner.get(i)??[]){
      if(!Number.isInteger(child?.stackHeight)||child.stackHeight<2||child.stackHeight>depth+1)return null;
      all.push(child);depth=child.stackHeight;
    }
  }
  return all;
}

function balances(tx:ParsedTx,wallet:string,a:Account,authority:string,vault:string){
  const keys=tx.transaction.message.accountKeys;
  let gain=0n,loss=0n;
  for(const [rows,sign] of [[tx.meta.preTokenBalances,-1n],[tx.meta.postTokenBalances,1n]] as const){
    const seen=new Set<number>();
    for(const row of rows){
      const key=keys[row?.accountIndex]?.pubkey;
      if(!key||!Number.isInteger(row.accountIndex)||seen.has(row.accountIndex))return null;
      seen.add(row.accountIndex);
      if(key!==a.address&&key!==vault){
        if(row.mint===a.mint&&row.owner===wallet)return null;
        continue;
      }
      if(row.mint!==a.mint||row.programId!==a.program||row.uiTokenAmount?.decimals!==a.decimals||
        row.owner!==(key===vault?authority:wallet)||!raw(row.uiTokenAmount.amount))return null;
      if(key===vault)loss-=sign*BigInt(row.uiTokenAmount.amount);
      else gain+=sign*BigInt(row.uiTokenAmount.amount);
    }
    if(!seen.has(keys.findIndex(k=>k.pubkey===vault)))return null;
  }
  return gain>0n&&gain===loss?gain:null;
}

// BuyEvent records the WSOL reserve just before this invocation. Reconcile it
// against the wallet's previous tokens or the two observed temporary-account
// funding layouts. Neither the rent reserve nor sibling debits are trade cost.
function walletQuote(tx:ParsedTx,all:Ix[],buy:number,end:number,payer:string,wallet:string,reserve:bigint,spent:bigint){
  const index=tx.transaction.message.accountKeys.findIndex(k=>k.pubkey===payer);
  const [pre,post]=[tx.meta.preTokenBalances,tx.meta.postTokenBalances].map(rows=>rows.find(b=>b.accountIndex===index));
  for(const b of [pre,post]){
    if(b&&(b.owner!==wallet||b.programId!==TOKEN||b.mint!==SOL||b.uiTokenAmount?.decimals!==9||!raw(b.uiTokenAmount.amount)))return false;
  }
  if(reserve<spent)return false;
  let available=pre?BigInt(pre.uiTokenAmount.amount):0n,remainder=reserve-spent;
  let created=false,initialized=!!pre,wrapped=false,synced=false,closed=false;
  for(const [i,z] of all.entries()){
    const q=z.parsed?.info,type=z.parsed?.type;
    if(!q){
      if([TOKEN,TOKEN22,SYSTEM].includes(z.programId)&&z.accounts?.includes(payer))return false;
      continue;
    }
    if(q.newAccount===payer){
      if(created||initialized||i>=buy||z.programId!==SYSTEM||type!=='createAccount'||q.owner!==TOKEN||q.source!==wallet||
        q.space!==165||typeof q.lamports!=='number'||!Number.isSafeInteger(q.lamports)||q.lamports<OBSERVED_WSOL_RENT)return false;
      available=BigInt(q.lamports-OBSERVED_WSOL_RENT);
      created=true;
    }
    if(q.destination===payer){
      if(!initialized||wrapped||i>=buy||z.programId!==SYSTEM||type!=='transfer'||q.source!==wallet||
        typeof q.lamports!=='number'||!Number.isSafeInteger(q.lamports)||q.lamports<=0)return false;
      wrapped=true;available+=BigInt(q.lamports);
    }
    if(![TOKEN,TOKEN22].includes(z.programId))continue;
    if(q.account===payer){
      if(z.programId!==TOKEN||closed)return false;
      if(type==='initializeImmutableOwner'&&created&&!initialized&&i<buy)continue;
      if(type==='initializeAccount3'&&created&&!initialized&&i<buy&&q.owner===wallet&&q.mint===SOL)initialized=true;
      else if(type==='syncNative'&&wrapped&&!synced&&i<buy)synced=true;
      else if(type==='closeAccount'&&!post&&i>=end&&q.owner===wallet&&q.destination===wallet)closed=true;
      else return false;
    }
    if(q.source===payer&&(i<buy||i>=end)){
      if(i<buy||closed||z.programId!==TOKEN||type!=='transfer'||q.authority!==wallet||!raw(q.amount)||BigInt(q.amount)>remainder)return false;
      remainder-=BigInt(q.amount);
    }
  }
  return initialized&&wrapped===synced&&available===reserve&&(post?BigInt(post.uiTokenAmount.amount)===remainder:closed);
}

// Only the observed native-SOL V3 and wrapped-SOL exact-input layouts are supported.
// The amount returned is the buyer's gross in-scope debit, including venue fees.
export function pumpAcquisition(value:unknown,wallet:string,a:Account,signature:string,derive:Addresses){
  const tx=value as ParsedTx,m=tx?.transaction?.message;
  if(tx?.meta?.err!==null||!Number.isSafeInteger(tx.blockTime)||tx.blockTime<=0||!Number.isSafeInteger(tx.blockTime*1000)||
    !Array.isArray(tx.transaction?.signatures)||tx.transaction.signatures[0]!==signature||decode(signature)?.length!==64||
    !Array.isArray(m?.accountKeys)||!Array.isArray(tx.meta.preTokenBalances)||!Array.isArray(tx.meta.postTokenBalances)||
    !pubkey(wallet)||!pubkey(a.address)||!pubkey(a.mint)||a.mint===SOL||![TOKEN,TOKEN22].includes(a.program)||
    !Number.isInteger(a.decimals)||a.decimals<0||a.decimals>255)return null;
  const keys=new Set(m.accountKeys.map(k=>k?.pubkey));
  if(keys.size!==m.accountKeys.length||!m.accountKeys.every(k=>pubkey(k?.pubkey))||
    !m.accountKeys.some(k=>k.pubkey===wallet&&k.signer===true))return null;
  const all=flatten(tx);
  if(!all)return null;
  let buy=-1;
  for(const [i,ix] of all.entries()){
    if(ix.programId!==PUMP&&ix.programId!==PUMP_SWAP)continue;
    const type=decode(ix.data)?.subarray(0,8).toString('hex');
    if(type==='e445a52e51cb9a1d'||ix.programId===PUMP_SWAP&&type==='f945a4da9667548a')continue;
    if(buy!==-1||type!==(ix.programId===PUMP?'e1f7501ed5b38488':'c62e1552b4d9e870'))return null;
    buy=i;
  }
  if(buy<0)return null;
  const ix=all[buy],accounts=ix.accounts,curve=ix.programId===PUMP,venue:Venue=curve?'pump':'pumpswap';
  const args=decode(ix.data)!;
  if(!Array.isArray(accounts)||accounts.some(k=>!pubkey(k)||!keys.has(k))||
    (curve?accounts.length!==17||args.length!==25||args[24]!==0:
      ![26,27].includes(accounts.length)||args.length!==24))return null;
  const {authority,baseVault,quoteVault,eventAuthority}=derive(venue,a.mint,a.program);
  if(accounts[15]!==eventAuthority||accounts[16]!==ix.programId)return null;
  if(curve){
    if(accounts[1]!==a.mint||accounts[2]!==SOL||accounts[3]!==a.program||accounts[4]!==TOKEN||
      accounts[5]!==authority||accounts[6]!==baseVault||accounts[8]!==wallet||accounts[9]!==a.address||accounts[14]!==SYSTEM)return null;
  }else if(accounts[0]!==authority||accounts[1]!==wallet||accounts[3]!==a.mint||accounts[4]!==SOL||
    accounts[5]!==a.address||accounts[7]!==baseVault||accounts[8]!==quoteVault||accounts[11]!==a.program||
    accounts[12]!==TOKEN||accounts[13]!==SYSTEM)return null;

  const delta=balances(tx,wallet,a,authority,baseVault);
  const spent=args.readBigUInt64LE(8),minimum=args.readBigUInt64LE(16);
  if(!delta||!spent||delta<minimum)return null;
  let end=buy+1;
  while(end<all.length&&all[end].stackHeight>ix.stackHeight)end++;
  const scope=all.slice(buy+1,end);
  if(scope.some(z=>z.stackHeight!==ix.stackHeight+1))return null;
  const events=scope.filter(z=>z.programId===ix.programId);
  if(events.length!==1||events[0].accounts?.length!==1||events[0].accounts[0]!==eventAuthority)return null;
  const e=decode(events[0].data);
  if(!e)return null;
  const transfers=all.filter(z=>[TOKEN,TOKEN22].includes(z.programId)&&
    (z.parsed?.info?.source===a.address||z.parsed?.info?.destination===a.address));
  const output=transfers[0],info=output?.parsed?.info;
  if(transfers.length!==1||!scope.includes(output)||output.programId!==a.program||output.parsed?.type!=='transferChecked'||
    info?.authority!==authority||info.source!==baseVault||info.destination!==a.address||info.mint!==a.mint||
    info.tokenAmount?.amount!==String(delta)||info.tokenAmount.decimals!==a.decimals)return null;
  const rest=scope.filter(z=>z!==output&&z!==events[0]);
  if(curve){
    const payment=rest[0],q=payment?.parsed?.info;
    if(rest.length!==1||payment.programId!==SYSTEM||payment.parsed?.type!=='transfer'||q?.source!==wallet||
      q.destination!==authority||!Number.isSafeInteger(q.lamports)||String(q.lamports)!==String(spent))return null;
    if(e.length!==413||e.subarray(0,16).toString('hex')!=='e445a52e51cb9a1dbddb7fd34ee661ee'||
      !bound(e,16,a.mint)||e.readBigUInt64LE(56)!==delta||e[64]!==1||!bound(e,65,wallet)||
      e.readBigInt64LE(97)!==BigInt(tx.blockTime)||e.readUInt32LE(266)!==18||e.toString('utf8',270,288)!=='buy_exact_quote_in'||
      e.readUInt32LE(321)!==0||!e.subarray(325,357).equals(Buffer.alloc(32))||
      e.readBigUInt64LE(48)===0n||e.readBigUInt64LE(48)!==e.readBigUInt64LE(357)||
      e.readBigUInt64LE(48)+e.readBigUInt64LE(177)+e.readBigUInt64LE(225)!==spent)return null;
  }else{
    const payer=accounts[6],destinations=[accounts[8],accounts[10],accounts[17],accounts[25]];
    if(new Set([payer,...destinations]).size!==5||![463,488].includes(e.length)||
      !walletQuote(tx,all,buy,end,payer,wallet,e.readBigUInt64LE(48),spent))return null;
    const debits=rest.filter(z=>z.programId===TOKEN);
    if(debits.length!==4||rest.some(z=>z.programId!==TOKEN&&z.programId!=='pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ'&&
      !(z.programId===SYSTEM&&['allocate','assign'].includes(z.parsed?.type??''))))return null;
    const amounts:bigint[]=[];
    for(const [i,z] of debits.entries()){
      const q=z.parsed?.info;
      if(z.parsed?.type!=='transferChecked'||q?.authority!==wallet||q.source!==payer||q.mint!==SOL||
        q.destination!==destinations[i]||q.tokenAmount?.decimals!==9||!raw(q.tokenAmount.amount)||q.tokenAmount.amount==='0')return null;
      amounts.push(BigInt(q.tokenAmount.amount));
    }
    // Historical BuyEvent layouts are pinned to observed transfers. Never infer
    // a payment from an amount limit or a newer IDL's field names.
    const [pool,protocol,creator,buyback]=amounts;
    if(pool+protocol+creator+buyback!==spent||
      e.subarray(0,16).toString('hex')!=='e445a52e51cb9a1d67f4521f2cf57777'||e.readBigInt64LE(16)!==BigInt(tx.blockTime)||
      e.readBigUInt64LE(24)!==delta||e.readBigUInt64LE(32)!==spent||e.readBigUInt64LE(72)!==spent||
      e.readBigUInt64LE(104)!==protocol+buyback||e.readBigUInt64LE(112)!==pool||
      e.readBigUInt64LE(88)+e.readBigUInt64LE(120)!==pool||e.readBigUInt64LE(360)!==creator||
      e.readBigUInt64LE(401)!==minimum||e.readUInt32LE(409)!==18||e.toString('utf8',413,431)!=='buy_exact_quote_in'||
      e.readBigUInt64LE(455)!==buyback||![0,1,5,6,9,10].every((n,i)=>bound(e,128+32*i,accounts[n])))return null;
  }
  return {delta,spent,paidMint:SOL,ts:tx.blockTime*1000,venue,consideration:'gross_swap_debit' as const};
}
