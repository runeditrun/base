// Built-in runtimes accept a private stop request. The parent retains group
// custody until the runtime has closed its owner and acknowledged the drain.
export function runtimeShutdown(close) {
 let stopping;
 const stop=()=>stopping??=Promise.resolve().then(close).then(
  ()=>finish(true),
  ()=>finish(false),
 );
 function finish(ok){
  if(!ok){process.exitCode=1;process.stderr.write('Local runtime storage drain failed. Preserve the installation and its recovery files.\n');}
  if(process.connected)process.send({type:'rer-runtime-stopped',ok},()=>{if(process.connected)process.disconnect();});
 }
 process.on('message',message=>{if(message?.type==='rer-stop-runtime')void stop();});
 for(const name of ['SIGINT','SIGTERM','disconnect'])process.on(name,()=>void stop());
 return stop;
}

export function drainRuntime(child,timeoutMs=16000){
 return new Promise((resolve,reject)=>{
  const result=ok=>{
   clearTimeout(timer);
   child.off('message',message);
   child.off('exit',exit);
   if(ok)resolve();
   else reject(Error('The application did not confirm a successful storage drain. Preserve its local recovery files.'));
  };
  const message=value=>{if(value?.type==='rer-runtime-stopped')result(value.ok===true);};
  const exit=()=>result(false);
  const timer=setTimeout(exit,timeoutMs);
  child.on('message',message);
  child.once('exit',exit);
  if(!child.connected){exit();return;}
  child.send({type:'rer-stop-runtime'},error=>{if(error)exit();});
 });
}
