// Run the macOS stop path on Linux CI as well. The registry owner, lifetime
// socket, refused control reply, HTTP listener and public dispatcher are real.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join,resolve} from 'node:path';
import {serverRegistry} from '../server-registry.mjs';

const root=process.cwd();
const registry=await serverRegistry(root);
const http=createServer((_,response)=>response.end('serving'));
http.listen(0,'127.0.0.1');
await once(http,'listening');
let stops=0;
try{
 await registry.reserve('preview',{idleTimeout:60});
 await registry.serve(async action=>{
  if(action==='status')throw Error('Unconfirmed control response.');
  if(action==='stop')stops++;
  return {};
 });
 const records=async()=>JSON.parse(await readFile(join(process.env.RER_SERVERS_DIR,'state.json'),'utf8')).running;
 const [record]=await records();
 const client=spawn(process.execPath,[...process.execArgv,resolve('scripts/rer.mjs'),'preview','--stop','--json'],{stdio:['ignore','pipe','inherit']});
 let text='';
 client.stdout.on('data',chunk=>{text+=chunk;});
 const [code]=await once(client,'close');
 assert.equal(code,4);
 const events=text.trim().split('\n').map(JSON.parse);
 assert.ok(events.some(event=>event.code==='safety_refusal'));
 assert.equal(events.at(-1).ok,false);
 assert.ok((await records()).some(row=>row.generation===record.generation));
 assert.equal(stops,0);
 assert.equal(await (await fetch('http://127.0.0.1:'+http.address().port)).text(),'serving');
}finally{
 await registry.close();
 http.closeAllConnections();
 await new Promise(resolve=>http.close(resolve));
}
