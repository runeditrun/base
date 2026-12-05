// Prepare inside the disconnected, time-limited build container. Only the immutable input volume and private
// tmpfs are available here. Nothing accepts a project-provided command on the host.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const {files,inputs,source} = JSON.parse(Buffer.concat(chunks));
const cwd = '/work/project';
await mkdir(cwd);
await mkdir('/work/home');
await mkdir('/work/bin');
await writeFile('/work/inputs.json', JSON.stringify(inputs), {flag:'wx',mode:0o600});
for (const {path,data,executable} of files) {
 const target = cwd + '/' + path;
 await mkdir(dirname(target), {recursive:true});
 await writeFile(target, Buffer.from(data, 'base64'), {flag:'wx',mode:executable ? 0o755 : 0o644});
}
const env = {PATH:'/work/bin:/usr/local/bin:/usr/bin:/bin', HOME:'/work/home', CI:'true',
 npm_config_store_dir:'/work/store', npm_config_manage_package_manager_versions:'false', COREPACK_ENABLE_NETWORK:'0',
 RER_BUILD_SOURCE_SHA:source.sha, RER_BUILD_SOURCE_TREE:source.tree, WRANGLER_SEND_METRICS:'false',
 CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV:'false'};
function run(command,args, {environment=env, output='ignore'}={}) {
 return new Promise((resolve,reject) => {
  const child = spawn(command,args,{cwd,env:environment,stdio:['ignore',output,'ignore']});
  child.once('error',reject);
  child.once('close',(code,signal) => code === 0 && !signal ? resolve() : reject(Object.assign(new Error('Isolated build step failed.'),{code})));
 });
}
const digest = await readFile('/trusted/pnpm-digest','utf8');
await mkdir('/work/pnpm');
await run('/bin/tar',['-xzf','/trusted/tarballs/' + digest,'--strip-components=1','-C','/work/pnpm']);
await symlink('/work/pnpm/bin/pnpm.cjs','/work/bin/pnpm');
const paths = new Map(Object.entries(JSON.parse(await readFile('/trusted/registry.json','utf8'))));
const server = createServer((req,res) => {
 const hash = req.method === 'GET' && paths.get(req.url);
 if (!hash) { res.writeHead(404).end(); return; }
 const content = createReadStream('/trusted/tarballs/' + hash);
 content.on('error',() => res.destroy());
 content.pipe(res);
});
await new Promise((resolve,reject) => {server.once('error',reject); server.listen(0,'127.0.0.1',resolve);});
try {
 const registry = 'http://127.0.0.1:' + server.address().port + '/';
 await run('/work/bin/pnpm',['fetch','--ignore-scripts','--store-dir=/work/store','--registry=' + registry,
  '--config.fetch-retries=0','--config.verify-store-integrity=true']);
} catch { process.exit(41); }
finally { server.closeAllConnections(); server.close(); }
try {
 await run('/work/bin/pnpm',['install','--offline','--frozen-lockfile','--store-dir=/work/store']);
} catch { process.exit(42); }
try {
 const driver = inputs.site === true ? 'isolated-site-prepare.mjs' : 'isolated-build-prepare.mjs';
 await run('/usr/local/bin/node',['/trusted/cli/' + driver],{output:'inherit',environment:{...env,npm_config_offline:'true'}});
} catch (error) { process.exitCode = error.code >= 43 && error.code <= 51 ? error.code : 1; }
