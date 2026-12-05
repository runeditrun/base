// Miniflare normally disposes its workerd child with SIGKILL. workerd's own
// SIGTERM handler drains HTTP, but by default exits without destroying its
// server. KJ_CLEAN_SHUTDOWN lets the storage owner close its SQLite handles.
import {subscribe,unsubscribe} from 'node:diagnostics_channel';
import {basename} from 'node:path';
import {workerdWebSockets} from './workerd-websockets.mjs';

export function manageWorkerd() {
 process.env.KJ_CLEAN_SHUTDOWN='1';
 const workers=new Set();
 let failure;
 const observe=({process:child})=>child.once('spawn',()=>{
  const [executable,command,...args]=child.spawnargs;
  if(command!=='serve'||!args.includes('--control-fd=3')||
   (!/^workerd(?:\.exe)?$/i.test(basename(executable))&&executable!==process.env.MINIFLARE_WORKERD_PATH))return;
  const closeSockets=workerdWebSockets(child);
  const kill=child.kill.bind(child);
  let timer,draining=false;
  const exited=new Promise(resolve=>child.once('exit',(code,signal)=>{
   clearTimeout(timer);
   if(code!==0||signal)failure??=Error('The local storage runtime exited without completing its drain.');
   workers.delete(exited);
   resolve();
  }));
  workers.add(exited);
  // Change only Miniflare's disposal of this exact child. Signal delivery
  // is not an acknowledgement: wait for workerd's successful exit.
  child.kill=signal=>{
   if(signal!=='SIGKILL')return kill(signal);
   if(draining)return true;
   draining=true;
   timer=setTimeout(()=>{
    failure??=Object.assign(Error('The local storage runtime timed out while draining.'),{code:'DRAIN_TIMEOUT'});
    kill('SIGKILL');
   },10000);
   void closeSockets().then(()=>kill('SIGTERM')).catch(error=>{
    failure??=error;
    kill('SIGKILL');
   });
   return true;
  };
 });
 subscribe('child_process',observe);
 return async function finish(){
  try{while(workers.size)await Promise.all([...workers]);}
  finally{unsubscribe('child_process',observe);}
  if(failure)throw failure;
 };
}
