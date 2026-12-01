import { createServer,createConnection } from 'node:net';
import { chmod,mkdir,unlink } from 'node:fs/promises';
import { unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { jobsDirectory } from './config.mjs';
import { identity,alive } from './identity.mjs';
import { descendantOf } from './membership.mjs';

async function inherited(value) {
 if(!value)return null;
 try {
  const claim=JSON.parse(value);
  if(!await alive(claim.owner)||!await descendantOf(claim.owner.pid))return null;
  return await new Promise((resolve,reject)=>{
   const socket=createConnection(claim.path);let text='';
   socket.setTimeout(3000,()=>socket.destroy(Error('Policy probe timed out')));
   socket.on('data',data=>{text+=data;if(text.length>4096)socket.destroy();});
   socket.on('error',reject);socket.on('end',()=>{try{const policy=JSON.parse(text);resolve(policy.token===claim.token?policy:null);}catch{resolve(null);}});
  });
 }catch{return null;}
}
export async function callerPolicy(env=process.env) {
 const value=env.RER_JOB_POLICY, policy=await inherited(value);
 if(policy)return {ci:policy.ci,environment:{RER_JOB_POLICY:value},close:async()=>{}};
 const lifetime=await identity(),token=randomUUID();
 // In rer's own jobs folder (inside the working folder with a folder home), else the temp folder where that path would
 // pass the socket path limit (104 bytes on macOS). Removed on close and when the process exits.
 const jobs=jobsDirectory(env),inJobs=join(jobs,`policy-${token}.sock`),path=Buffer.byteLength(inJobs)<100?inJobs:join(tmpdir(),`rer-policy-${token}.sock`);
 if(path===inJobs)await mkdir(jobs,{recursive:true,mode:0o700});
 const gone=()=>{try{unlinkSync(path);}catch{}};
 // An invalid inherited claim fails closed even when the child changes CI.
 const ci=!value&&env.CI==='true';
 // As with identity: a prober that closed first reports that itself.
 const server=createServer(socket=>{socket.on('error',()=>{});socket.end(JSON.stringify({token,ci}));});
 const close=async()=>{
  try {
   if(server.listening){
    await new Promise(resolve=>server.close(resolve));
    await unlink(path).catch(error=>{if(error.code!=='ENOENT')throw error;});
   }
  }finally{process.off('exit',gone);await lifetime.close();}
 };
 try {
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(path,resolve);});
  process.once('exit',gone);
  await chmod(path,0o600);
  return {ci,environment:{RER_JOB_POLICY:JSON.stringify({path,token,owner:lifetime.info})},close};
 }catch(error){
  await close().catch(()=>{});
  throw error;
 }
}
