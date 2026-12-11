import type {TestContext} from 'node:test';
import {execFileSync,spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';

export async function isolatedRedis(t:TestContext){
  const dir=mkdtempSync(join(tmpdir(),'last-bid-credits-'));
  const socket=join(dir,'redis.sock');
  const server=spawn('redis-server',['--port','0','--unixsocket',socket,'--save','','--dir',dir],{timeout:12000});
  t.after(async()=>{
    if(server.pid&&server.exitCode===null&&server.signalCode===null){
      const closed=once(server,'close');
      server.kill();
      await closed;
    }
    rmSync(dir,{recursive:true});
  });
  const cli=(...args:string[])=>execFileSync('redis-cli',['-s',socket,'--raw',...args],{encoding:'utf8'}).trim();
  const command=(...args:string[]):unknown=>JSON.parse(execFileSync('redis-cli',['-s',socket,'--json',...args],{encoding:'utf8'}));
  await once(server,'spawn');
  let log='';
  for await(const chunk of server.stdout){
    log+=String(chunk);
    if(log.toLowerCase().includes('ready to accept connections'))break;
  }
  const redis=async (_url:string|URL|Request,init?:RequestInit)=>Response.json({result:command(...JSON.parse(String(init?.body)))});
  return {cli,command,redis};
}
