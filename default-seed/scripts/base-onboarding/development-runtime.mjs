import {createRequire} from 'node:module';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {developmentFileScope} from './development-file-scope.mjs';
import {firstRunDevelopment} from './first-run-input.mjs';
import {unchangedSettingsEvents} from './development-settings-events.mjs';
import {developmentWorkerReload} from './development-worker-reload.mjs';
import {manageWorkerd} from './workerd-drain.mjs';
import {runtimeShutdown} from './runtime-drain.mjs';

// Bind first, then announce the actual application listener over the private
// parent channel. No free-port probe is released before Vite binds.
const finishWorkers=manageWorkerd();
const projectDirectory=process.cwd();
let configFile;
function reportStartupFailure(error) {
 const message=String(error?.message ?? '');
 const resolvedId=message.match(/ \(resolved id: (.+)\) in /)?.[1];
 const missingMain=message.match(/^The provided Wrangler config main field \((.+)\) doesn't point to an existing file$/)?.[1];
 const attempted=resolvedId ?? missingMain ?? error?.id ?? error?.path ?? configFile;
 const pathDetail=attempted ? ` Path tried: ${JSON.stringify(attempted)}.` : '';
 console.error(`Vite startup failed in project directory ${JSON.stringify(projectDirectory)}.${pathDetail}`);
}
process.once('uncaughtExceptionMonitor',reportStartupFailure);
process.send?.({type:'rer-startup-phase',phase:'build'});
const require=createRequire(join(projectDirectory,'package.json'));
const {createServer}=await import(pathToFileURL(require.resolve('vite')).href);
const {ssrImportKey}=await import(pathToFileURL(require.resolve('vite/module-runner')).href);
const workerReload=developmentWorkerReload(ssrImportKey);
const args=process.argv.slice(2),port=Number(args[args.indexOf('--port')+1]);
const starting=createServer({
 plugins:[
  developmentFileScope(projectDirectory),
  firstRunDevelopment(),
  unchangedSettingsEvents(projectDirectory),
  workerReload.plugin,
  {name:'rer:dev-startup-context',configResolved(config){configFile=config.configFile;}},
 ],
 server:{
  host:'127.0.0.1',port,strictPort:true,
  // Coalesce writes until the file settles. Chokidar's default instead
  // drops changes for 50ms after reporting a save, including a quick undo.
  watch:{awaitWriteFinish:{stabilityThreshold:10,pollInterval:10}},
 },
});
let closing=false;
const stop=runtimeShutdown(async()=>{
 closing=true;
 const server=await starting;
 try { await workerReload.stop(); }
 finally {
  await server.close();
  await finishWorkers();
 }
});
const server=await starting;
try {
 process.send?.({type:'rer-startup-phase',phase:'bind'});
 if(!closing)await server.listen();
 process.removeListener('uncaughtExceptionMonitor',reportStartupFailure);
 if(!closing){
  const actual=server.httpServer.address().port;
  process.send?.({type:'rer-listening',requestedPort:port,port:actual});
  server.printUrls();
 }
}catch(error){await stop();throw error;}
