import { execFileSync } from 'node:child_process';
import { mkdir, writeFile, readdir, rm } from 'node:fs/promises';
import { resolve, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assert, hash, localPath } from './validation.mjs';
import { assetsIgnore, collectFiles, regularBytes, validateArtifact, MAX_ARTIFACT } from './artifact.mjs';
import { collectBuildModules } from './build-modules.mjs';
import { refuseLocalEnvFiles, refuseLocalModels } from './local-only.mjs';
import { readMigrationRewrites, withRewrites } from './migrations.mjs';
import { migrationDirectory } from './migration-directory.mjs';
import { validateOwnerMigrations } from './owner-ledgers.mjs';

export function assertCredentialFree(env) {
  for (const [key,value] of Object.entries(env)) if (value && /(?:TOKEN|SECRET|PASSWORD|API_KEY|PRIVATE_KEY|AUTHORIZATION|COOKIE|CREDENTIAL)/i.test(key)) throw new Error('prepare-credential-environment-forbidden');
  assert(!env.NODE_OPTIONS && !env.NODE_PATH,'prepare-node-injection-forbidden');
}
function run(argv, cwd, env) {
  try { return execFileSync(argv[0],argv.slice(1),{cwd,env,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:15*60*1000,maxBuffer:1024*1024}); }
  catch { throw new Error('prepare-command-failed'); }
}
/** The checkout's released version, its root package.json `version`, read where the commit is (a staged product
 * directory has no package.json), for /health (RER_DEPLOY_VERSION); none when it has none. */
async function releasedVersion(root) {
  const manifest = await regularBytes(join(root,'package.json'),1024*1024).then(bytes => JSON.parse(bytes),error => { if (error.code === 'ENOENT') return null; throw error; });
  const version = manifest?.version;
  return typeof version === 'string' && /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/.test(version) ? version : undefined;
}
/** A declared owner ledger's files (deploy.json d1[].ownerMigrations, directory relative to the product directory),
 * as Base's owner-migrations runner and Wrangler select them: the directory's .sql files, by name. */
async function ownerMigrationFiles(product, core, declaration) {
  validateOwnerMigrations(declaration?.d1);
  const migrations = [];
  for (const {binding, ownerMigrations = []} of declaration?.d1 ?? []) for (const {directory, ledger} of ownerMigrations) {
    const path = join(product, directory);
    assert(resolve(path) !== resolve(core), 'owner-migrations-repeat-core');
    const names = await readdir(path).catch(error => { throw error.code === 'ENOENT' ? new Error('missing-owner-migration-directory') : error; });
    for (const name of names.filter(name => name.endsWith('.sql')).sort()) {
      assert(/^[0-9]+_[a-zA-Z0-9_-]+\.sql$/.test(name), 'unexpected-migration-file');
      const sql = (await regularBytes(join(path, name), 512000)).toString('utf8');
      migrations.push({binding, ledger, name, sql, sha256:hash(sql)});
    }
  }
  return migrations;
}
/** `declaration`: the deployment declaration, whose owner ledgers are packaged after the core migrations. */
export async function packageBuild({root,source,runIdentity,productDirectory = 'default-seed',declaration}) {
  assert(productDirectory === '' || localPath(productDirectory), 'invalid-product-directory');
  const product = join(root,productDirectory);
  await refuseLocalModels(root);
  if (product !== root) await refuseLocalModels(product);
  await refuseLocalEnvFiles(root, [join(productDirectory,'dist/server'), join(productDirectory,'dist/client')]);
  const build = join(product,'dist/server');
  const config = JSON.parse(await regularBytes(join(build,'wrangler.json'),1024*1024));
  const main = localPath(relative(build,resolve(build,config.main)));
  const modules = await collectBuildModules(build,config,main);
  const ignored = assetsIgnore(await regularBytes(join(product,'dist/client/.assetsignore'),65536).then(String,error => { if (error.code === 'ENOENT') return ''; throw error; }));
  const assets = (await collectFiles(join(product,'dist/client'))).filter(file => !ignored(file.path));
  const directory = await migrationDirectory(product,'DB',{fallback:'migrations/core'});
  localPath(relative(product,directory));
  let migrations = [];
  for (const name of (await readdir(directory)).sort()) {
    assert(/^[0-9]+_[a-zA-Z0-9_-]+\.sql$/.test(name),'unexpected-migration-file');
    const sql = (await regularBytes(join(directory,name),512000)).toString('utf8'); migrations.push({binding:'DB',name,sql,sha256:hash(sql)});
  }
  migrations = [...withRewrites(migrations, await readMigrationRewrites(product)), ...await ownerMigrationFiles(product, directory, declaration)];
  const released = await releasedVersion(root);
  const artifact = {version:1,source:{...source,...(released ? {version:released} : {})},run:runIdentity,main,modules,assets,migrations,
    ...(config.limits === undefined ? {} : {limits:config.limits})}; validateArtifact(artifact);
  return artifact;
}
export async function prepare(env = process.env) {
  assertCredentialFree(env);
  assert(process.platform === 'linux' && env.RER_PREPARE_ISOLATION === 'ephemeral-credential-free-job','prepare-requires-isolated-linux-job');
  assert(/^[a-f0-9]{40}$/.test(env.RER_DEPLOY_SOURCE_SHA ?? '') && /^\d+$/.test(env.RER_DEPLOY_RUN_ID ?? '') && /^\d+$/.test(env.RER_DEPLOY_RUN_ATTEMPT ?? ''),'missing-prepare-identity');
  const root = process.cwd();
  assert(env.RER_DEPLOY_ARTIFACT && resolve(env.RER_DEPLOY_ARTIFACT) !== root && !resolve(env.RER_DEPLOY_ARTIFACT).startsWith(root+'/'),'artifact-must-be-outside-checkout');
  const home = resolve(env.RER_PREPARE_HOME ?? ''); assert(home !== root && !home.startsWith(root+'/') && env.RER_PREPARE_HOME,'missing-isolated-home');
  await mkdir(home,{recursive:false,mode:0o700});
  try {
  const cleanEnv = {PATH:env.PATH,HOME:home,CI:'true',WRANGLER_SEND_METRICS:'false',CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV:'false'};
  const git = (...args) => run(['git',...args],root,cleanEnv).trim();
  const source = {sha:git('rev-parse','HEAD'),tree:git('rev-parse','HEAD^{tree}')};
  assert(source.sha === env.RER_DEPLOY_SOURCE_SHA && !git('status','--porcelain','--untracked-files=no'),'prepare-source-mismatch');
  run(['pnpm','install','--frozen-lockfile'],root,cleanEnv);
  run(['pnpm','--dir','default-seed','build'],root,cleanEnv);
  assert(git('rev-parse','HEAD') === source.sha && !git('status','--porcelain','--untracked-files=no'),'source-changed-during-build');
  const artifact = await packageBuild({root,source,runIdentity:{id:env.RER_DEPLOY_RUN_ID,attempt:env.RER_DEPLOY_RUN_ATTEMPT}});
  const bytes = JSON.stringify(artifact); assert(Buffer.byteLength(bytes) <= MAX_ARTIFACT,'artifact-too-large');
  await writeFile(env.RER_DEPLOY_ARTIFACT,bytes,{flag:'wx',mode:0o600});
  // Public digest only. The trusted artifact service binds it to the run/source; stdout alone is not custody.
  return {sha256:hash(bytes),source,run:artifact.run};
  } finally { await rm(home,{recursive:true,force:true}); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { assert(process.argv.length === 2,'prepare-no-arguments'); console.log(JSON.stringify(await prepare())); }
  catch { console.error('deploy-kit-prepare-failed'); process.exitCode=1; }
}
