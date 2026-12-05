// Built-in runtimes accept a private stop request. The parent retains group
// custody until the runtime has closed its owner and acknowledged the drain.
import {commandFailure} from './failures.mjs';

export function runtimeShutdown(close) {
 let stopping;
 function stop() {
  stopping??=Promise.resolve().then(close).then(
   ()=>finish('closed'),
   error=>finish(error?.code==='DRAIN_TIMEOUT'?'timeout':'failed'),
  );
  return stopping;
 }
 function finish(outcome) {
  if(outcome!=='closed'){
   process.exitCode=1;
   process.stderr.write('Local runtime storage drain failed. Preserve the installation and its recovery files.\n');
  }
  if(process.connected)process.send({type:'rer-runtime-stopped',outcome},()=>{
   if(process.connected)process.disconnect();
  });
 }
 process.on('message',message=>{if(message?.type==='rer-stop-runtime')void stop();});
 for(const name of ['SIGINT','SIGTERM','disconnect'])process.on(name,()=>void stop());
 return stop;
}

export function drainRuntime(child) {
 return new Promise((resolve,reject)=>{
  const finish=outcome=>{
   clearTimeout(timer);
   child.off('message',message);
   child.off('exit',exit);
   if(outcome==='closed'){resolve();return;}
   const cause=outcome==='timeout'?'timed out':outcome==='failed'?'failed':'was not confirmed by the application';
   reject(commandFailure(`Local runtime storage drain ${cause}. Preserve the installation and its recovery files.`));
  };
  const message=value=>{if(value?.type==='rer-runtime-stopped')finish(value.outcome);};
  const exit=()=>finish('unconfirmed');
  const timer=setTimeout(()=>finish('timeout'),16000);
  child.on('message',message);
  child.once('exit',exit);
  if(!child.connected){exit();return;}
  child.send({type:'rer-stop-runtime'},error=>{if(error)exit();});
 });
}
