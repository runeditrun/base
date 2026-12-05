import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {projectMiniflare} from './production-options.mjs';
import {watchProductionAssets} from './production-assets.mjs';

// Preview's resident process. Wrangler resolves the Worker's options in a
// short-lived child that exits before serving starts; this process then holds
// only the pinned Miniflare, which owns one workerd and no bundler or
// source/config watcher. Built-asset changes refresh its manifest.
import {manageWorkerd} from './workerd-drain.mjs';
import {runtimeShutdown} from './runtime-drain.mjs';

const finishWorkers=manageWorkerd();
let planner,stopping,runtime,closeAssets;
const stop=runtimeShutdown(async()=>{stopping=true;planner?.kill('SIGTERM');await closeAssets?.();await runtime?.dispose();await finishWorkers();});
async function plan(){
 let text='';
 planner=spawn(process.execPath,[fileURLToPath(new URL('./production-plan.mjs',import.meta.url))],{cwd:process.cwd(),env:process.env,stdio:['ignore',2,'inherit','pipe']});
 planner.stdio[3].setEncoding('utf8').on('data',chunk=>{text+=chunk;});
 const code=await new Promise((done,fail)=>{planner.once('error',fail);planner.once('close',done);});
 if(stopping)return undefined;
 if(code!==0)throw Error('Resolving the Worker configuration failed.');
 try{return JSON.parse(text);}catch{throw Error('Resolving the Worker configuration failed.');}
}
try{
 const options=await plan();
 if(options){
  const {Miniflare,convertV4MiniflareOptions}=await projectMiniflare(process.cwd());
  if(stopping)throw Error('Preview stopped during startup.');
  runtime=new Miniflare({...convertV4MiniflareOptions(options),resourcePersistencePath:resolve(process.cwd(),'.wrangler/state/v3')});
  if(stopping)await runtime.dispose();
  else {
   const address=await runtime.ready;
   process.send?.({type:'rer-listening',requestedPort:options.port,port:Number(address.port)});
   options.port=Number(address.port);
   if (!stopping) closeAssets=watchProductionAssets(runtime,options,value=>({...convertV4MiniflareOptions(value),resourcePersistencePath:resolve(process.cwd(),'.wrangler/state/v3')}),error=>{process.stderr.write(`Preview asset refresh failed: ${error.message}\n`);process.exitCode=1;void stop();});
  }
 }
}catch(error){await stop();throw error;}
