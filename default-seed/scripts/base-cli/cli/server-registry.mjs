import { rerInvocation } from './shared.mjs';
import { createConnection, createServer } from 'node:net';
import { randomUUID, createHash } from 'node:crypto';
import { chmod, realpath, unlink, lstat, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { processInfo, replaced, unverifiedStart } from '../modules/job-queue/processes.mjs';
import { identity, alive, probeIdentity } from '../modules/job-queue/identity.mjs';
import { socketPath } from '../modules/job-queue/socket-path.mjs';
import { transaction } from '../modules/job-queue/storage.mjs';
import { refuse, invalid } from './errors.mjs';
import { serverDefaults } from './contract.mjs';
import { allowedMinutes, loadScale, slowNote } from './load-scale.mjs';
import { serverLimitFile } from './server-limit-file.mjs';
import { rerHome } from './rer-home.mjs';
import { availableMemory } from '../modules/job-queue/resources.mjs';

export function positive(value, name, fallback) {
 if(value===undefined)return fallback;
 if(!/^[1-9][0-9]*$/.test(String(value)) || !Number.isSafeInteger(Number(value)))throw invalid(`${name} must be positive integer seconds/count.`);
 return Number(value);
}
export const stopInstruction = record => `${rerInvocation()} ${record.mode} --cwd ${JSON.stringify(record.checkout)} --stop`;
// Plain-words listing of one running server for the limit refusal.
const listing = record => `  ${record.mode} on port ${record.port ?? '(starting)'} in ${record.checkout}\n    stop it with: ${stopInstruction(record)}`;
export const description = record => `${record.mode} ${record.url ?? '(starting)'} for ${record.checkout}; stop it with: ${stopInstruction(record)}`;
// A test or CI journey declares itself, the way RER_SERVERS_LOAD_THRESHOLD
// declares load. It serves on its own port and never counts toward the cap.
export const declaresJourney = env => {
 if(env.RER_SERVER_JOURNEY===undefined)return false;
 if(env.RER_SERVER_JOURNEY==='1')return true;
 throw invalid('RER_SERVER_JOURNEY must be 1 to declare a test or CI journey.');
};
async function request(record, action, {timeoutMs=35000,signal}={}) {
 return new Promise((resolveRequest,reject)=>{
  const socket=createConnection({path:record.control,signal});let text='';
  const timer=setTimeout(()=>socket.destroy(Error('Managed server did not complete cleanup.')),timeoutMs);
  socket.once('close',()=>clearTimeout(timer));
  socket.on('connect',()=>socket.end(JSON.stringify({token:record.token,checkout:record.checkout,generation:record.generation,action})));
  socket.on('data',chunk=>{text+=chunk;if(text.length>16384)socket.destroy(Error('Invalid managed server reply.'));});
  // A server that closes without a reply has exited or failed mid-request: say so, never parse nothing.
  socket.on('end',()=>{
   if(!text){reject(Object.assign(Error('The managed server closed the connection without a reply.'),{code:'NO_REPLY'}));return;}
   let value;
   try{value=JSON.parse(text);}catch{reject(Error('The managed server returned an incomplete or invalid reply.'));return;}
   if(value?.token!==record.token||value?.checkout!==record.checkout||value?.generation!==record.generation){reject(Error('Unverified checkout server'));return;}
   resolveRequest(value);
  });
  socket.on('error',reject);
 });
}
export const serverStatus = record => request(record,'status');
const departed=(owner,current)=>current===null||current?.zombie||Boolean(current&&replaced(owner,current));
// A server that closed a stop without answering is given ten seconds to exit.
async function stillRunning(owner){
 for(const deadline=performance.now()+10000;;){
  // Failure to authenticate a socket does not establish that its owner
  // exited. Only a confirmed departure or a different birth releases it.
  const current=await processInfo(owner.pid).catch(error=>{if(!error.processUnread)throw error;});
  if(departed(owner,current))return false;
  const live=current&&current.start!==unverifiedStart&&current.start===owner.start?true:undefined;
  if(performance.now()>=deadline){
   if(live===undefined)throw refuse(`Could not verify whether the recorded server (PID ${owner.pid}) has exited. Inspect its process state and retry the stop.`);
   return live;
  }
  await delay(250);
 }
}

// A new server starts only while this much memory is available. An idle dev
// server holds 0.5-1.3 GiB (preview 0.4-0.8 GiB), so 1.5 GiB leaves room for the
// largest one measured to start and settle. Below it the OS is already compressing
// and swapping, and one more server makes every running one slower.
export const defaultMemoryFloor=1.5*1024**3;
export function memoryFloor(env=process.env){
 const value=env.RER_SERVERS_MIN_MEMORY_BYTES;
 if(value===undefined)return defaultMemoryFloor;
 if(!/^(0|[1-9][0-9]*)$/.test(value)||!Number.isSafeInteger(Number(value)))throw invalid('RER_SERVERS_MIN_MEMORY_BYTES must be a number of bytes, 0 for no floor.');
 return Number(value);
}
function memoryMessage(counted,available,floor,mode) {
 const gib=bytes=>(bytes/1024**3).toFixed(1);
 const head=`Not started: this computer is short of memory. ${gib(available)} GiB is available and a new server starts only at ${gib(floor)} GiB or more.`;
 const list=counted.length?`Running now:\n${counted.map(listing).join('\n')}\nA dev server holds about 0.5-1.3 GiB and a preview 0.4-0.8 GiB; stopping one with its command above frees that.`:'No dev or preview server is running, so something else is using the memory.';
 return `${head}\n${list}\nTo start anyway, lower the floor, for example RER_SERVERS_MIN_MEMORY_BYTES=${Math.floor(floor/2)} ${rerInvocation()} ${mode} (0 turns it off).`;
}
function limitMessage(counted,cap,explicit,mode,file) {
 const holders=explicit?[]:counted.filter(item=>item.explicit&&item.limit===cap);
 const head=`Not started: ${counted.length} dev or preview ${counted.length===1?'server is':'servers are'} running on this computer and the limit is ${cap}.`;
 const list=`Running now:\n${counted.map(listing).join('\n')}`;
 const raise=file
  ?`The limit is ${cap} because ${file} (RER_SERVER_LIMIT_FILE) says ${cap}; to allow more, raise the number in that file and start again.`
  :holders.length
  ?`The limit is ${cap} because ${holders.length===1?'a server was':'servers were'} started with RER_SERVER_LIMIT=${cap} (${holders.map(item=>item.checkout).join(', ')}). Stop ${holders.length===1?'it':'them'} and start again, or start everything with a higher RER_SERVER_LIMIT=N.`
  :explicit?`This start set RER_SERVER_LIMIT=${cap}; to allow more, start it with a higher RER_SERVER_LIMIT=N.`
  :`To allow more, start this one with a higher limit, for example RER_SERVER_LIMIT=${cap*2} ${rerInvocation()} ${mode}. Servers started without RER_SERVER_LIMIT allow ${defaultServerLimit}.`;
 return `${head}\n${list}\nTo make room, stop one with its command above. ${raise}`;
}
// A server is only ever stopped by the checkout that owns it, through its own
// --stop, idle timeout or signal. Capacity never stops another checkout's
// server: a request over the cap is refused with the running servers named.
// Lock order: short machine transaction -> reserve checkout; release transaction
// before queue admission/local operation. Stop waits for process+state cleanup,
// which never needs the machine transaction. Generation removal happens last.
// The limit is 10 unless the person sets RER_SERVER_LIMIT. Every record keeps the
// limit it started with and whether the person set it. A start that sets
// RER_SERVER_LIMIT is capped by that value alone, higher or lower than any
// running server's. A start that sets nothing is capped by the lowest limit a
// running server's person set explicitly, so a deliberate "RER_SERVER_LIMIT=3"
// keeps holding starts that do not say otherwise. A recorded default (including
// the old default of 2 in records written before this rule) never lowers the cap
// below the current default. When RER_SERVER_LIMIT_FILE names a file holding a
// positive integer, that value (read at this start) is the cap and overrides both
// RER_SERVER_LIMIT and every running record's limit: records started under the
// file are counted, and the limit they recorded lowers nothing.
export const defaultServerLimit=serverDefaults.serverLimit;
export const serversDirectory=(env=process.env)=>resolve(env.RER_SERVERS_DIR??join(rerHome(env),'servers'));
export async function serverRegistry(root,{env=process.env,memory=availableMemory}={}) {
 const floor=memoryFloor(env),explicit=env.RER_SERVER_LIMIT!==undefined,limit=positive(env.RER_SERVER_LIMIT,'RER_SERVER_LIMIT',defaultServerLimit),journey=declaresJourney(env);
 const checkout=await realpath(root), lifetime=await identity();
 const directory=serversDirectory(env);
 let secured;
 async function secure(){
  for(const path of [directory,join(directory,'locks')]){
   await mkdir(path,{recursive:true,mode:0o700});const info=await lstat(path);
   if(info.isSymbolicLink()||!info.isDirectory()||info.uid!==process.getuid())throw refuse('Server registry directory is foreign or linked. Preserve it and choose an owned RER_SERVERS_DIR.');
   await chmod(path,0o700);
  }
 }
 async function validateState(path){
  // Hold the transaction lock before inspecting the state inode. A concurrent
  // atomic replacement can otherwise make lstat report the retired inode with
  // zero links, even though both files are regular and owned by this user.
  try{const info=await lstat(path);if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.uid!==process.getuid())throw refuse('Server registry state is foreign or linked. Preserve it for inspection.');await chmod(path,0o600);}catch(error){if(error.code!=='ENOENT')throw error;}
 }
 const change=async action=>{await (secured??=secure());return transaction(directory,lifetime.info,action,{validateState});};
 let owned, control, closing;
 async function inspect(state,{recover=false}={}) {
  const kept=[];
  for(const record of state.running){
   const owner=record.owner;
   const current=await processInfo(owner?.pid).catch(error=>{if(!error.processUnread)throw error;});
   if(departed(owner,current)){
    // Only a new start in the owning checkout recovers an abandoned runtime.
    if(recover&&record.checkout===checkout&&owner.checkout===checkout&&(current===null||process.platform==='linux'&&current?.zombie)&&record.runtime){
     const { shared }=await import('./shared.mjs');
     const { recoverCommand }=await shared('command-recovery.mjs');
     await recoverCommand(record.runtime);
    }
    process.stderr.write(`Dropped departed ${record.mode} server entry for ${record.checkout}; no stop signal was sent to its recorded PID.\n`);
    continue;
   }
   // A failed identity check cannot release capacity or authorize a request.
   // Other checkouts only count this reservation. Its own checkout needs a
   // positive lifetime reply before approaching the management socket.
   if(record.checkout===checkout){
    const matches=owner.checkout===checkout&&(current?.title===undefined||owner.command===undefined||current.title===owner.command);
    if(!matches||!await probeIdentity(owner).catch(()=>false)){
     throw refuse(`Could not verify the lifetime of the recorded ${record.mode} server for ${checkout} (PID ${owner.pid}). Its reservation was retained. Retry ${stopInstruction(record)}.`);
    }
   }
   kept.push(record);
  }
  state.running=kept;
 }
 async function existing(mode,options) {
  return change(async state=>{
   await inspect(state,{recover:true});const record=state.running.find(item=>item.checkout===checkout);
   if(!record)return null;
   if(record.mode!==mode)throw refuse(`This checkout already owns ${description(record)}.`);
   if(options.supplied.has('--host')&&record.host!==undefined&&options.host!==record.host || options.supplied.has('--port')&&record.port!==undefined&&options.port!==record.port || options.supplied.has('--idle-timeout')&&options.idleTimeout!==record.idleTimeout)throw refuse(`Options conflict with ${description(record)}.`);
   return record;
  });
 }
 async function stop(mode) {
  try{await lstat(join(directory,'state.json'));}catch(error){if(error.code==='ENOENT')return;throw error;}
  // Capture the generations once: a later start is a separate run, even in
  // this root, and must not be caught by a continuing stop lookup.
  const records=await change(async state=>{await inspect(state);return state.running.filter(item=>item.checkout===checkout);});
  for(const record of records){
   if(record.mode!==mode)throw refuse(`This checkout already owns ${description(record)}.`);
   // A status reply proves this root and generation before a stop request.
   try{await serverStatus(record);}
   catch(error){
    if(await stillRunning(record.owner))throw refuse(`The ${mode} server for ${checkout} (PID ${record.owner.pid}) is still running. Its control socket did not confirm its identity (${error.message}). Run ${stopInstruction(record)} again.`);
    await change(state=>{state.running=state.running.filter(item=>item.generation!==record.generation);});
    throw refuse(`The ${mode} server exited before confirming its status or cleanup. Preserve its local state.`);
   }
   let reply;
   try{reply=await request(record,'stop',{timeoutMs:60000});}
   catch(error){
    // No answer: the server ended mid-stop (an older rer whose cleanup failed
    // exits without replying) or is still cleaning up. Only its process says which.
    if(await stillRunning(record.owner))throw refuse(`The ${mode} server for ${checkout} (PID ${record.owner.pid}) did not confirm the stop and is still running (${error.message}). Run ${stopInstruction(record)} again.`);
    await change(state=>{state.running=state.running.filter(item=>item.generation!==record.generation);});
    throw refuse(`The ${mode} server exited without confirming cleanup. Preserve its local state.`);
   }
   await change(state=>{state.running=state.running.filter(item=>item.generation!==record.generation);});
   if(reply?.livePids?.length)throw refuse(`The ${mode} server for ${checkout} could not stop its helper processes (PID ${reply.livePids.join(', ')}). ${reply.unclosed.join('; ')}.`);
   if(reply?.unclosed?.length)throw refuse(`The ${mode} server could not confirm cleanup (${reply.unclosed.join('; ')}). Preserve its local state.`);
  }
 }
 // This checkout's own live server, if any. Nothing is recovered or stopped.
 async function running() {
  try { await lstat(join(directory,'state.json')); }
  catch(error) { if(error.code==='ENOENT')return undefined;throw error; }
  return change(async state=>{await inspect(state);return state.running.find(item=>item.checkout===checkout);});
 }
 async function reserve(mode,options) {
  return change(async state=>{
   await inspect(state,{recover:true});
   const same=state.running.find(item=>item.checkout===checkout);
   if(same)return {existing:same};
   // Journeys are listed but uncounted: they neither use nor lower the cap.
   const fileLimit=await serverLimitFile(env),counted=state.running.filter(item=>!item.journey);
   const cap=fileLimit?fileLimit.limit:explicit?limit:Math.min(limit,...counted.filter(item=>item.explicit).map(item=>item.limit));
   if(!journey&&counted.length>=cap)throw refuse(limitMessage(counted,cap,explicit||Boolean(fileLimit),mode,fileLimit?.path));
   // Unreadable memory is not a reason to refuse; only a reading below the floor is.
   const available=journey||floor===0?NaN:await memory();
   if(available<floor)throw refuse(memoryMessage(counted,available,floor,mode));
   const {title:command}=await processInfo(process.pid);
   owned={checkout,mode,journey,generation:randomUUID(),token:randomUUID(),owner:{...lifetime.info,checkout,command},limit:fileLimit?fileLimit.limit:limit,explicit:explicit||Boolean(fileLimit),startedAt:Number(process.hrtime.bigint()/1000000n),idleTimeout:options.idleTimeout};
   owned.lastActivity=owned.startedAt;owned.active=0;
   owned.control=socketPath(`rer-server-${createHash('sha256').update(owned.generation).digest('hex').slice(0,20)}`);
   owned.runtime={pid:process.pid,token:owned.token};
   state.running.push(owned);return {owned};
  });
 }
 async function serve(handler) {
  control=createServer({allowHalfOpen:true},socket=>{
   let text='';socket.setTimeout(35000,()=>socket.destroy());
   // A timed-out status caller can disconnect while its reply is in flight.
   socket.on('error',()=>socket.destroy());
   socket.on('data',data=>{text+=data;if(text.length>1024)socket.destroy();});
   socket.on('end',async()=>{
    try{
     const request=JSON.parse(text);
     if(request.token!==owned.token||request.action==='stop'&&(request.checkout!==checkout||request.generation!==owned.generation))throw Error('Invalid checkout capability');
     if(request.action==='stop')socket.setTimeout(60000);
     socket.end(JSON.stringify({...await handler(request.action),token:owned.token,checkout,generation:owned.generation}));
    }
    catch{socket.destroy();}
   });
  });
  await new Promise((resolve,reject)=>{control.once('error',reject);control.listen(owned.control,resolve);});await chmod(owned.control,0o600);
 }
 async function update(fields){Object.assign(owned,fields);await change(state=>{const item=state.running.find(item=>item.generation===owned.generation);if(!item)throw Error('Server reservation disappeared');Object.assign(item,fields);});}
 async function updateActivity(fields){await change(state=>{const item=state.running.find(item=>item.generation===owned.generation);if(item)Object.assign(item,fields);});}
 async function waitReady(record,signal,{timeoutMs=allowedMinutes()*60000,now=()=>performance.now()}={}){
  const deadline=now()+timeoutMs;
  while(now()<deadline){
   signal?.throwIfAborted();if(!await alive(record.owner))throw refuse('Concurrent server startup failed. Retry after recovery.');
   const remaining=deadline-now();if(remaining<=0)break;
   try{const status=await request(record,'status',{timeoutMs:Math.min(35000,remaining),signal});if(now()<deadline&&status.ready)return {...record,...status};}
   catch(error){if(signal?.aborted)throw error;}
   if(now()<deadline)await delay(Math.min(250,deadline-now()),undefined,{signal});
  }
  const slow=loadScale();throw refuse(`The existing server is still starting.${slow.busy?` ${slowNote(slow)} It waited ${Math.round(timeoutMs/1000)} seconds for it.`:''} Wait for its ready output.`);
 }

 return {checkout,owner:()=>owned?.owner,existing,running,stop,reserve,serve,update,updateActivity,waitReady,ownerEntry:record=>request(record,'owner-entry'),custodyToken:()=>owned?.token,
  // The sockets close even when the record cannot be removed (its registry
  // deleted under it, say): an open listener would keep this process alive.
  close(){return closing??=(async()=>{
   try{if(owned)await change(state=>{state.running=state.running.filter(item=>item.generation!==owned.generation);});}
   finally{
    try{
     if(control)await new Promise(resolve=>control.close(resolve));
     if(owned)await unlink(owned.control).catch(error=>{if(error.code!=='ENOENT')throw error;});
    }finally{await lifetime.close();}
   }
  })();}
 };
}
