import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {PublicKey} from '@solana/web3.js';

const [program,elf,expected,...extra]=process.argv.slice(2);
if(!program||!elf||!/^[a-f0-9]{64}$/.test(expected??'')||extra.length)
  throw Error('Usage: node scripts/check-release-elf.mjs PROGRAM_ID EXACT_ELF EXPECTED_SHA256');
if(new PublicKey(program).toBase58()!==program)throw Error('Expected a canonical Solana program ID');
const bytes=await readFile(elf);
if(createHash('sha256').update(bytes).digest('hex')!==expected)throw Error('ELF SHA-256 does not match');
if(bytes.length<64||bytes.subarray(0,4).toString('hex')!=='7f454c46'||bytes[4]!==2||bytes[5]!==1||
  bytes.readUInt16LE(18)!==247||bytes.readUInt32LE(48)!==3)throw Error('Expected a 64-bit little-endian SBPFv3 ELF');
const cwd=fileURLToPath(new URL('../',import.meta.url));
const files=(await readdir(join(cwd,'tests'))).filter(name=>name.endsWith('.test.mjs')).sort();
for(const name of ['local','lookup-table','operator','operator-lifecycle','program-pause']){
  if(!files.includes(name+'.test.mjs'))throw Error('Missing required release suite: '+name);
}
const temp=await mkdtemp(join(tmpdir(),'last-bid-release-'));
try{
  // Every worker reads the already hashed bytes, even if the input path is replaced during the run.
  const pinned=join(temp,'last_bid.so');
  await writeFile(pinned,bytes,{flag:'wx',mode:0o400});
  const env={...process.env,LAST_BID_TEST_PROGRAM:program,LAST_BID_TEST_ELF:pinned,
    LAST_BID_OPERATOR_TEST_PROGRAM:program,LAST_BID_OPERATOR_TEST_ELF:pinned};
  delete env.NODE_OPTIONS;
  delete env.NODE_TEST_CONTEXT;
  const result=spawnSync(process.execPath,['--test','--test-reporter=tap',...files.map(name=>join('tests',name))],
    {cwd,env,encoding:'utf8'});
  if(result.stdout)process.stdout.write(result.stdout);
  if(result.stderr)process.stderr.write(result.stderr);
  if(result.error)throw result.error;
  if(result.status!==0)throw Error('Exact-ELF suite failed');
  const counters=Object.fromEntries(['tests','pass','fail','cancelled','skipped','todo'].map(name=>{
    const matches=[...result.stdout.matchAll(new RegExp('^# '+name+' (\\d+)\\r?$','gm'))];
    if(matches.length!==1)throw Error('Missing or ambiguous TAP counter: '+name);
    return [name,Number(matches[0][1])];
  }));
  if(counters.tests<1||counters.pass!==counters.tests||counters.fail||counters.cancelled||counters.skipped||counters.todo||
    !/^ok \d+ - LiteSVM executes all four journaled setup operations once, including a lost funding response\r?$/m.test(result.stdout))
    throw Error('The entire suite, including the operator lifecycle, must pass with zero skips');
  console.log(JSON.stringify({program,elfSha256:expected,elfBytes:bytes.length,...counters}));
}finally{
  await rm(temp,{recursive:true,force:true});
}
