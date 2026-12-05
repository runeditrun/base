// Run the macOS stop path on Linux CI as well. The registry owner, lifetime
// socket, management socket, HTTP listener and public dispatcher are real.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createServer as createSocket} from 'node:net';
import {randomUUID} from 'node:crypto';
import {socketPath} from '../../modules/job-queue/socket-path.mjs';
import {join,resolve} from 'node:path';
import {serverRegistry} from '../server-registry.mjs';

const root=process.cwd();
const registry=await serverRegistry(root);
const http=createServer((_,response)=>response.end('serving'));
http.listen(0,'127.0.0.1');
await once(http,'listening');
const records=async()=>JSON.parse(await readFile(join(process.env.RER_SERVERS_DIR,'state.json'),'utf8')).running;
let stops=0,statusRequests=0,confirmStatus=false,confirmLifetime=false;
let lifetime;

async function stop(expectedCode){
 const client=spawn(process.execPath,[...process.execArgv,resolve('scripts/rer.mjs'),'preview','--stop','--json'],{stdio:['ignore','pipe','inherit']});
 let text='';
 client.stdout.on('data',chunk=>{text+=chunk;});
 const [code]=await once(client,'close');
 const events=text.trim().split('\n').map(JSON.parse);
 assert.equal(code,expectedCode,text);
 assert.equal(events.at(-1).ok,code===0);
 if(code===4)assert.ok(events.some(event=>event.code==='safety_refusal'));
}

try{
 const {owned}=await registry.reserve('preview',{idleTimeout:60});
 await registry.serve(async action=>{
  if(action==='status'){
   statusRequests++;
   if(!confirmStatus)throw Error('Unconfirmed control response.');
  }
  if(action==='stop')stops++;
  return {};
 });
 const retains=async()=>{
  assert.ok((await records()).some(row=>row.generation===owned.generation));
  assert.equal(stops,0);
  assert.equal(await (await fetch('http://127.0.0.1:'+http.address().port)).text(),'serving');
 };
 await stop(4);
 await retains();
 assert.equal(statusRequests,1);

 // This fixture owns both endpoints. A transient empty lifetime reply must
 // keep the reservation without approaching the healthy management endpoint.
 confirmStatus=true;
 lifetime=createSocket(client=>client.end(confirmLifetime?owned.owner.token:''));
 const socket=socketPath(`rer-test-${randomUUID()}`);
 lifetime.listen(socket);
 await once(lifetime,'listening');
 await registry.update({owner:{...owned.owner,socket}});
 await stop(4);
 await retains();
 assert.equal(statusRequests,1);

 confirmLifetime=true;
 await stop(0);
 assert.equal(stops,1);
 assert.equal((await records()).length,0);
}finally{
 await registry.close();
 if(lifetime?.listening)await new Promise(resolve=>lifetime.close(resolve));
 http.closeAllConnections();
 await new Promise(resolve=>http.close(resolve));
}
