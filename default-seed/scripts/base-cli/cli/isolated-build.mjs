import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { MAX_ARTIFACT } from '../modules/deploy-kit/artifact.mjs';
import { committedBuildFiles, trustedBuildFiles } from './isolated-build-source.mjs';
import { lockedPackages } from './isolated-build-lock.mjs';
import { socketFilter } from './isolated-build-seccomp.mjs';

const image = 'docker.io/library/node:22.20.0-bookworm-slim@sha256:b21fe589dfbe5cc39365d0544b9be3f1f33f55f3c86c87a76ff65a02f8f5848e';
const flags = ['--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--ipc=private',
 '--cgroupns=private','--pids-limit=256','--cpus=2','--log-driver=none'];
const notIsolable = message => Object.assign(new Error(message), {trustedAlternative:true});
const noDocker = (message = 'Isolated deployment requires a running local Docker Engine.') => Object.assign(new Error(message), {trustedAlternative:true, dockerUnavailable:true});
const fileBytes = (files,path) => Buffer.from(files.find(file => file.path === path)?.data ?? '', 'base64');

async function dockerClient() {
 const configured = process.env.DOCKER_HOST;
 if (configured && !configured.startsWith('unix:///')) throw new Error('Isolated builds require a local Unix Docker socket.');
 const candidates = configured ? [configured.slice(7)] : [...(process.platform === 'darwin' ? [join(homedir(),'.docker/run/docker.sock')] : []), '/var/run/docker.sock'];
 for (const socket of candidates) {
  if (!(await stat(socket).catch(() => null))?.isSocket()) continue;
  const env = {PATH:'/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin', HOME:'/nonexistent', DOCKER_CONFIG:'/nonexistent', DOCKER_HOST:'unix://' + socket};
  const run = (args,options={}) => docker(args,env,options);
  let info;
  try { info = await run(['info','--format','{{json .SecurityOptions}}']); }
  catch (cause) {
   if (!Object.hasOwn(cause, 'exitCode')) throw cause;
   throw Object.assign(noDocker(), {cause});
  }
  const security = JSON.parse(info);
  if (!security.includes('name=seccomp,profile=builtin')) throw new Error('Isolated builds require Docker’s built-in seccomp policy.');
  return run;
 }
 throw noDocker();
}

function docker(args,env,{input,signal,limit=4096,timeout=60_000}={}) {
 return new Promise((resolve,reject) => {
  const child = spawn('docker',args,{env,cwd:'/',signal,killSignal:'SIGKILL',timeout,stdio:['pipe','pipe','ignore']});
  const chunks = []; let size = 0;
  child.stdout.on('data',chunk => {
   size += chunk.length;
   if (size <= limit) chunks.push(chunk);
   else child.kill('SIGKILL');
  });
  child.stdin.on('error',() => {});
  child.once('error',error => reject(signal?.aborted ? signal.reason : Object.assign(noDocker('Local Docker Engine unavailable.'), {cause:error})));
  child.once('close',code => {
   if (size > limit) reject(new Error('Isolated build output exceeds the permitted size.'));
   else if (code !== 0) reject(Object.assign(new Error('Isolated container operation failed.'), {exitCode:code}));
   else resolve(Buffer.concat(chunks));
  });
  child.stdin.end(input);
 });
}

export async function isolatedBuild({root,sourceSha,expectedSource,tarballCache,inputs={},signal}) {
 signal?.throwIfAborted();
 if (Buffer.byteLength(JSON.stringify(inputs)) > 65536) throw new Error('Isolated prepare inputs exceed 64 KiB.');
 const [run,source,trusted,provision,guest] = await Promise.all([dockerClient(),committedBuildFiles(root,sourceSha,signal,{site:inputs.site === true}), trustedBuildFiles({site:inputs.site === true}),
  readFile(new URL('./isolated-build-registry.mjs',import.meta.url),'utf8'),readFile(new URL('./isolated-build-guest.mjs',import.meta.url),'utf8')]);
 let manifest;
 try { manifest = JSON.parse(fileBytes(source.files,'package.json')); }
 catch { throw new Error('The isolated build requires a committed package.json.'); }
 if (!/^pnpm@10\.12\.4(?:\+sha\d+\.[a-f0-9]+)?$/.test(manifest?.packageManager ?? ''))
  throw notIsolable('Isolated builds currently require pnpm 10.12.4.');
 const lock = fileBytes(source.files,'pnpm-lock.yaml');
 if (inputs.site === true && (expectedSource?.sha !== sourceSha || expectedSource.tree !== source.tree ||
  expectedSource.lockSha256 !== createHash('sha256').update(lock).digest('hex'))) {
  throw new Error('The committed site source or lockfile differs from the expected identity.');
 }
 const packages = lockedPackages(lock.toString('utf8'));
 let provisionNetwork = ['--network=bridge'];
 const pull = [];
 if (tarballCache !== undefined) {
  if (inputs.site !== true || typeof tarballCache !== 'string' || !isAbsolute(tarballCache) || /[,"\u0000-\u001f\u007f]/.test(tarballCache) ||
   await realpath(tarballCache) !== tarballCache || !(await stat(tarballCache)).isDirectory())
   throw new Error('The site tarball cache must be an absolute, physical directory.');
  provisionNetwork = ['--network=none','--mount','type=bind,src=' + tarballCache + ',dst=/cache,readonly,bind-recursive=disabled'];
  pull.push('--pull=never');
 }
 const prefix = 'rer-deploy-' + randomUUID(), volume = prefix + '-inputs';
 let active;
 try {
  await run(['volume','create','--driver=local',volume],{signal});
  active = prefix + '-registry';
  try {
   await run(['run','--interactive','--name',active,...flags,...pull,'--entrypoint=/usr/bin/timeout',...provisionNetwork,'--memory=512m',
    '--mount','type=volume,source=' + volume + ',destination=/trusted,volume-nocopy', image,'--kill-after=5','590','/usr/local/bin/node','--input-type=module','-e',provision],
   {input:JSON.stringify({packages,trusted,cached:tarballCache !== undefined}),signal,timeout:10 * 60_000});
  } catch (error) {
   signal?.throwIfAborted();
   if (tarballCache !== undefined) throw new Error('Could not provision the local pinned image and verified site tarballs offline.', {cause:error});
   throw new Error('Could not provision the pinned Node image and locked public registry tarballs for the isolated build.',{cause:error});
  }
  await run(['rm',active]); active = prefix + '-build';
  let result;
  try {
   result = await run(['run','--interactive','--name',active,...flags,...pull,'--entrypoint=/usr/bin/perl','--network=none','--user=1000:1000','--memory=5g','--memory-swap=5g',
    '--tmpfs','/work:rw,exec,nosuid,nodev,uid=1000,gid=1000,mode=0700,size=4g','--tmpfs','/tmp:rw,nosuid,nodev,mode=1777,size=256m',
    '--mount','type=volume,source=' + volume + ',destination=/trusted,readonly,volume-nocopy', image,'-e',socketFilter,'/usr/bin/timeout','--kill-after=5','1190','/usr/local/bin/node','--input-type=module','-e',guest],
   {input:JSON.stringify({files:source.files,inputs,source:{sha:sourceSha,tree:source.tree}}),limit:MAX_ARTIFACT + 1024 ** 2,signal,timeout:20 * 60_000});
  } catch (error) {
   signal?.throwIfAborted();
   const stages = {41:'cache the locked dependencies', 42:'install the locked dependencies offline',
    43:'load the declared project adapter',
    45:'build the project', 46:'package the Worker artifact', 47:'apply the public prepare inputs',
    48:'return the prepared product', 49:'install its Linux socket isolation policy',
    50:'build the declared static run site', 51:'prepare a static run site without a runtime'};
   if (error.exitCode === 44) throw Object.assign(notIsolable('The project hook could not prepare an isolated deployment. Use a public ownerDeploy preparation and a declarative owner bootstrap. Self-upload and hooks requiring credentials need an operator-trusted checkout.'), {cause:error});
   const stage = stages[error.exitCode] ?? 'prepare the project';
   throw new Error('The isolated container could not ' + stage + '.', {cause:error});
  }
  await run(['rm',active]); active = undefined;
  try { return JSON.parse(result); }
  catch { throw new Error('The isolated prepare driver did not return one JSON result.'); }
 } finally {
  // The Docker client can be interrupted before the daemon acknowledges its command.
  // A unique preallocated name allows removal even if the client never returned an ID.
  if (active) await run(['rm','--force',active]).catch(() => {});
  await run(['volume','rm',volume]);
 }
}
