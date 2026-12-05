// Miniflare keeps an inspector WebSocket open, and Vite keeps its module
// runner open. workerd needs the clients' close frames before it can drain
// requests and destroy its isolates. Only track upgrades to ports announced
// on the private control pipe of this exact child.
import {subscribe,unsubscribe} from 'node:diagnostics_channel';
import {once} from 'node:events';
import {createInterface} from 'node:readline';

export function workerdWebSockets(child) {
 const ports=new Set(), clients=new Map();
 const control=createInterface({input:child.stdio[3]});
 control.on('line',line=>{
  let value;
  try{value=JSON.parse(line);}catch{return;}
  if(value.event==='listen'||value.event==='listen-inspector')ports.add(value.port);
 });
 const observe=({request})=>{
  if(String(request.getHeader('upgrade')).toLowerCase()!=='websocket')return;
  request.once('upgrade',(_,socket)=>queueMicrotask(()=>{
   if(!ports.has(socket.remotePort)||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(socket.remoteAddress))return;
   // The pinned ws client stores its protocol owner on the upgraded socket.
   const key=Object.getOwnPropertySymbols(socket).find(symbol=>symbol.description==='websocket');
   clients.set(socket,socket[key]);
   socket.once('close',()=>clients.delete(socket));
  }));
 };
 subscribe('http.client.request.start',observe);
 child.once('exit',()=>{unsubscribe('http.client.request.start',observe);control.close();});
 return async()=>{
  while(clients.size)await Promise.all([...clients].map(async([socket,client])=>{
   if(typeof client?.close!=='function')throw Error('Cannot close a local runtime WebSocket.');
   const closed=once(socket,'close');
   client.close(1000);
   await closed;
  }));
 };
}
