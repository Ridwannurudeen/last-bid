import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {PauseError,pauseConnection,pausedVersion,pauseIdentity,pauseProof,preparePause,prepareRepause,prepareResume,verifyPause,verifyResume} from '../web/lib/server/program-pause.ts';
import type {PauseRpc} from '../web/lib/server/program-pause.ts';

const usage='Usage: node scripts/prepare-program-pause.ts --prepare CLUSTER PROGRAM ADMIN or (--prepare-resume | --prepare-repause) CLUSTER PROGRAM ADMIN EXPECTED_PAUSED_CONFIG_VERSION or (--verify | --verify-resume) CLUSTER PROGRAM ADMIN SIGNATURE MESSAGE_SHA256 PRIOR_CONFIG_VERSION';

export async function runPause(argv:string[],env=process.env,
  connect:(...args:Parameters<typeof pauseConnection>)=>PauseRpc=pauseConnection){
  const [mode,cluster,program,admin,signatureOrVersion,messageSha256,priorConfigVersion]=argv;
  const preparing=mode==='--prepare'&&argv.length===4;
  const reviewing=(mode==='--prepare-resume'||mode==='--prepare-repause')&&argv.length===5;
  const verifying=(mode==='--verify'||mode==='--verify-resume')&&argv.length===7;
  if(!preparing&&!reviewing&&!verifying)throw new PauseError(usage);
  const id=pauseIdentity(cluster,program,admin,env);
  const proof=verifying?pauseProof(signatureOrVersion,messageSha256,priorConfigVersion):null;
  if(reviewing)pausedVersion(signatureOrVersion);
  const rpc=connect(id.cluster,env,AbortSignal.timeout(25_000));
  if(proof)return mode==='--verify-resume'?verifyResume(rpc,id,proof):verifyPause(rpc,id,proof);
  if(mode==='--prepare-resume')return prepareResume(rpc,id,signatureOrVersion);
  if(mode==='--prepare-repause')return prepareRepause(rpc,id,signatureOrVersion);
  return preparePause(rpc,id);
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  runPause(process.argv.slice(2)).then(result=>{
    console.log(JSON.stringify(result,null,2));
    if(result.status==='awaiting-finality')process.exitCode=2;
  }).catch(error=>{
    const action=['--prepare-resume','--verify-resume'].includes(process.argv[2])?'resume':'pause';
    console.error(error instanceof PauseError?error.message:`The program ${action} could not be verified against the trusted RPC.`);
    process.exitCode=1;
  });
}
