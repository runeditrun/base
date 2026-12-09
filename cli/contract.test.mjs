import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, cp, readFile, realpath, writeFile, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { exportCLI } from './export.mjs';
import { verbs, aliases, pins } from './contract.mjs';
import { isolatedQueue } from './fixtures/queue.mjs';
const base = resolve(import.meta.dirname, '..');
const common = [...Object.keys(verbs), 'release'];

// A first-party seed with every declaration check reads and no runnable app.
async function structuralSeed(t) {
 const parent = await mkdtemp(join(tmpdir(), 'rer-structural-')), root = join(parent, 'seed with spaces');
 t.after(() => rm(parent, { recursive: true, force: true }));
 await exportCLI(base, root); await cp(join(base, 'onboarding'), join(root, 'scripts/base-onboarding'), { recursive: true });
 await writeFile(join(root, '.node-version'), pins.node + '\n');
 const pkg = { engines: { node: pins.node }, packageManager: `pnpm@${pins.pnpm}`, scripts: Object.fromEntries(Object.entries(aliases).map(([alias, verb]) => [alias, `node scripts/rer.mjs${verb ? ' ' + verb : ''}`])) };
 const descriptor = { version: 2, project: 'example/seed', requiredEnvironment: [], runtime: { requirements: [] }, seedContract: { version: 1, profile: 'first-party', adapter: 'adapter.mjs' }, commands: Object.fromEntries(common.map(verb => [verb, { argv: ['node', 'scripts/rer.mjs', verb], inputs: ['scripts/rer.mjs'], effects: 'Structural fixture target; this check must never execute it.' }])) };
 const adapter = `import{localInstaller}from './scripts/base-onboarding/adapter.mjs';import{commandAdapter}from './scripts/base-cli/cli/adapter.mjs';const lifecycle=localInstaller({dependencies:['node',['never-execute.mjs']],build:['node',['never-execute.mjs']],migrate:['node',['never-execute.mjs']],start:['node',['never-execute.mjs']],owner:{},signIn:{}});const adapter=commandAdapter(lifecycle,{preview:['node',['never-execute.mjs']],verify:['node',['never-execute.mjs']],deploy:()=>{},portability:{export:()=>{},import:()=>{}},input:{names:{email:'email',name:'displayName'},validate:value=>value}});export{adapter as commandAdapter};\n`;
 await writeFile(join(root, 'never-execute.mjs'), "throw Error('Structural checks executed an effect')");
 const save = async (declaration = descriptor, packageJson = pkg, extra = '') => { await writeFile(join(root, 'OPERATIONS.json'), JSON.stringify(declaration)); await writeFile(join(root, 'package.json'), JSON.stringify(packageJson)); await writeFile(join(root, 'adapter.mjs'), adapter + extra); };
 const check = () => {
  const result = spawnSync(process.execPath, [join(root, 'scripts/rer.mjs'), 'check', '--profile', 'first-party', '--json'], { cwd: root, encoding: 'utf8', timeout: 10000 });
  assert.ifError(result.error);
  const report = JSON.parse(result.stdout.trim()); return { ...result, report };
 };
 await save();
 return { parent, root, descriptor, save, check };
}

test('check diagnoses command and deployment declarations, accepts corrections and refuses missing runtime code without effects', async t => {
 const { parent, root, descriptor, save, check } = await structuralSeed(t);
 const accepted = check();
 assert.equal(accepted.status, 0, accepted.stderr);
 for (const [path, wrap] of [
  ['rer-packaging.json', spec => ({ artifact: { specInputs: spec } })],
  ['packaging.json', spec => ({ artifact: { specInputs: spec } })],
  ['scripts/delivery/base/packaging.json', spec => ({ artifact: { specInputs: spec } })],
  ['management/integration/deployment-spec.json', spec => spec],
 ]) {
  await mkdir(dirname(join(root, path)), { recursive: true });
  for (const [first, second] of [['app', 'page'], ['app', 'websitePreview'], ['page', 'websitePreview']]) {
   const spec = { surfaces: { app: { path: '/' }, [first]: { path: '/', originVariable: 'APP_URL' }, [second]: { path: '/preview', originVariable: 'APP_URL' } } };
   await writeFile(join(root, path), JSON.stringify(wrap(spec)));
   const duplicate = check();
   assert.equal(duplicate.status, 1, `${path}: repeated origins must fail check`);
   assert.ok(duplicate.report.clauses.some(clause => !clause.ok && ['APP_URL', `surfaces.${first}`, `surfaces.${second}`].every(name => clause.message?.includes(name))));
   const deploy = spawnSync(process.execPath, [join(root, 'scripts/rer.mjs'), 'deploy', '--dry-run'], { cwd: root, env:{...process.env,RER_DEPLOY_TRUST:'operator-trusted'}, encoding: 'utf8', timeout: 10000 });
   assert.equal(deploy.status, 1);
   for (const name of ['APP_URL', `surfaces.${first}`, `surfaces.${second}`]) assert.ok((deploy.stdout + deploy.stderr).includes(name));
   spec.surfaces[second].originVariable = 'PREVIEW_URL';
   await writeFile(join(root, path), JSON.stringify(wrap(spec)));
   assert.equal(check().status, 0, `${path}: distinct origins must pass check`);
  }
  await rm(join(root, path));
 }
 // The installed-style launcher and the vendored dispatcher both pass --env-file to rer.
 const envFile = '.rer/local/deploy.env';
 await mkdir(join(root, dirname(envFile)), { recursive: true });
 await writeFile(join(root, envFile), '# private deploy settings\ninvalid checkout line\n', { mode: 0o600 });
 const env = await isolatedQueue(t, { RER_DEPLOY_TRUST: 'operator-trusted', PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR });
 const dryRun = (program, prefix) => {
  const result = spawnSync(program, [...prefix, 'deploy', '--env-file', envFile, '--cwd', basename(root), '--dry-run', '--json'], { cwd: parent, env, encoding: 'utf8', timeout: 15000 });
  assert.ifError(result.error);
  assert.equal(result.status, 2, result.stderr);
  return result.stdout.trim().split('\n').map(JSON.parse).find(event => event.event === 'error').message;
 };
 const launcher = join(base, 'global/rer.mjs');
 const vendored = ['--', join(root, 'scripts/rer.mjs')];
 // Without an operator selection the external launcher must refuse before
 // evaluating an adapter, even for an offline plan.
 const adapterFile = join(root, descriptor.seedContract.adapter);
 const original = await readFile(adapterFile, 'utf8');
 const marker = join(parent, 'adapter-loaded');
 await writeFile(adapterFile, `import {writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'loaded');\n` + original);
 try {
  const caller = { ...env, HOME: join(parent, 'operator') }; delete caller.RER_DEPLOY_TRUST; delete caller.RER_DEPLOY_CONTROL;
  await mkdir(caller.HOME);
  // The reference declaration as Base makes it. Its PUBLIC_ORIGIN is declared but unset here, so the Worker keeps its
  // own workers.dev origin, as isolated owner bootstrap requires.
  const declaration = JSON.parse(await readFile(join(base, 'default-seed/deploy.json'), 'utf8'));
  declaration.turnstile = {siteKey:'TURNSTILE_SITE_KEY', secret:'TURNSTILE_SECRET'};
  for (const binding of Object.values(declaration.turnstile)) declaration.secrets.push({binding, environment:binding, optional:true});
  await writeFile(join(root, 'deploy.json'), JSON.stringify(declaration));
  await cp(join(base, 'default-seed/rer-setup.json'), join(root, 'rer-setup.json'));
  const git = args => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args], {stdio:'ignore'});
  git(['init', '-q']); git(['add', '-A', '--', '.', ':(exclude).rer']); git(['commit', '-qm', 'fixture']);
  // A repository's own push workflow deploying the commit it runs at takes the trusted route (here it reaches the
  // env-file check); a grant, an event running someone else's proposal, another commit, or a project folder in the
  // workspace that the commit does not hold (someone else's release downloaded there) still refuses.
  const head = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], {encoding:'utf8'}).trim();
  const ownWorkflow = {GITHUB_ACTIONS:'true', GITHUB_EVENT_NAME:'push', GITHUB_REPOSITORY:'example/seed', GITHUB_SHA:head,
   GITHUB_WORKFLOW_SHA:head, GITHUB_WORKFLOW_REF:'example/seed/.github/workflows/run-site.yml@refs/heads/main', GITHUB_WORKSPACE:root};
  const ci = (extra, cwd = basename(root)) => spawnSync(process.execPath, ['--', launcher, 'deploy', '--env-file', envFile, '--cwd', cwd, '--dry-run', '--json'],
   {cwd:parent, env:{...caller, ...ownWorkflow, ...extra}, encoding:'utf8', timeout:15000});
  const ownRun = ci({});
  assert.equal(ownRun.status, 2, ownRun.stderr);
  assert.match(ownRun.stderr, /Operator-trusted deploy: example\/seed's own GitHub Actions workflow/);
  const downloaded = join(root, 'release');
  await mkdir(downloaded);
  for (const file of ['OPERATIONS.json', 'package.json']) await cp(join(root, file), join(downloaded, file));
  for (const [extra, cwd] of [[{RER_BUSINESS_GRANT:'grant-fixture'}], [{GITHUB_EVENT_NAME:'pull_request_target'}], [{GITHUB_SHA:'0'.repeat(40)}], [{}, downloaded]]) {
   const refused = ci(extra, cwd);
   assert.equal(refused.status, 4, refused.stderr);
   assert.doesNotMatch(refused.stderr, /Operator-trusted deploy/);
  }
  await rm(downloaded, {recursive:true});
  await rm(marker, {force:true});
  const refusal = (mode, extra = {}) => {
   const result = spawnSync(process.execPath, ['--', launcher, 'deploy', ...mode, '--cwd', root, '--dry-run', '--json'], {cwd:parent,env:{...caller, ...extra},encoding:'utf8'});
   assert.equal(result.status, 4, result.stderr);
   return {...result.stdout.trim().split('\n').map(JSON.parse).find(event => event.event === 'error').nextSteps, output:result.stdout + result.stderr};
  };
  // Under a Business grant or a caller-chosen control folder, trusting the checkout is not the agent's choice: no
  // operator-trusted command is printed anywhere, whichever route the release has.
  const bound = () => {
   for (const extra of [{RER_BUSINESS_GRANT:'grant-fixture'}, {RER_DEPLOY_CONTROL:'relative-control'}]) {
    const printed = refusal([], extra).output;
    assert.ok(!/RER_DEPLOY_TRUST|operator-trusted/.test(printed), printed);
   }
  };
  assert.ok(refusal(['--site']).trusted);
  await assert.rejects(stat(marker), {code:'ENOENT'});
  // A checkout the isolated build cannot take (its hook is not ownerDeploy) is sent to the trusted route first,
  // with a private settings file naming every input; one that can (read as text, never run) gets the isolated folder.
  const trusted = refusal([]);
  assert.equal(trusted.route, 'operator-trusted');
  bound();
  execFileSync('sh', ['-c', trusted.prepare], {cwd:parent, env:caller});
  assert.equal((await stat(trusted.settings)).mode & 0o777, 0o600);
  assert.deepEqual((await readFile(trusted.settings, 'utf8')).trim().split('\n').map(line => line.split('=')[0]).slice(0, trusted.inputs.length), trusted.inputs);
  assert.ok(trusted.inputs.includes('OWNER_EMAIL') && trusted.trusted.every(line => line.startsWith('RER_DEPLOY_TRUST=operator-trusted ') && line.includes(`--env-file ${trusted.settings}`)));
  // A hook that wraps ownerDeploy in its own module (keeping its own trusted pipeline) builds isolated as the guest runs
  // it; an owner hook without a path takes the guest's /auth/bootstrap.
  await writeFile(join(root, 'wrapped-deploy.mjs'), `import { ownerDeploy } from '@runeditrun/rer/deploy';\nexport const wrappedDeploy = lifecycle => ownerDeploy('deploy.json', lifecycle);\n`);
  const unwrapped = await readFile(adapterFile, 'utf8');
  assert.ok(unwrapped.includes('owner:{}') && unwrapped.includes('deploy:()=>{}'));
  await writeFile(adapterFile, `import { wrappedDeploy } from './wrapped-deploy.mjs';\n${unwrapped.replace('owner:{}', "owner:{existingOwnerViaSignIn:true,returnTo:'/setup'}").replace('deploy:()=>{}', 'deploy:wrappedDeploy(lifecycle)')}`);
  // The isolated build installs only from a pnpm v9 lockfile of exact public registry versions.
  await writeFile(join(root, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n\nimporters: {}\n\npackages: {}\n");
  const isolated = refusal([]);
  assert.equal(isolated.route, 'isolated', isolated.isolationUnavailable);
  bound();
  execFileSync('sh', ['-c', isolated.prepare], {cwd:parent, env:caller});
  const { protectedControl } = await import('./isolated-deploy-controller-authority.mjs');
  const { approvedInstallation } = await import('./isolated-deploy-installation.mjs');
  const { control } = await protectedControl(root, isolated.control);
  const approved = (await approvedInstallation(control, 'production')).target;
  assert.equal(approved.worker, 'default-seed-reference-production');
  assert.deepEqual(approved.owner, {path:'/auth/bootstrap', returnTo:'/setup'});
  const cwd = await realpath(root);
  assert.ok(isolated.isolated.every(line => line.startsWith(`RER_DEPLOY_CONTROL=${isolated.control} `) && line.includes(` deploy --cwd '${cwd}' --env-file ${isolated.settings}`)));
  await assert.rejects(stat(marker), {code:'ENOENT'});
  // Even with an approved target and a grant, the Business cannot promise a widget for exactly this host.
  git(['add', descriptor.seedContract.adapter, 'wrapped-deploy.mjs']); git(['commit', '-qm', 'Approve isolated adapter']);
  const network = join(parent, 'network-called'), edge = join(parent, 'network.mjs');
  await writeFile(edge, `import {writeFileSync} from 'node:fs'; globalThis.fetch = () => { writeFileSync(${JSON.stringify(network)}, 'called'); throw Error('Unexpected network request'); };\n`);
  const credential = randomBytes(32).toString('hex');
  for (const selection of [{RER_DEPLOY_CONTROL:control}, {}]) {
   const denied = spawnSync(process.execPath, ['--import', edge, launcher, 'deploy', '--cwd', root, '--non-interactive', '--json'], {
    cwd:parent, encoding:'utf8', timeout:30000, env:{...caller, ...selection, RER_BUSINESS_GRANT:'fixture-grant',
     CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32), CLOUDFLARE_API_TOKEN:credential},
   });
   assert.ifError(denied.error);
   const output = denied.stdout + denied.stderr;
   assert.ok(!output.includes(credential), 'the refusal exposed the command credential');
   assert.equal(denied.status, 4, denied.stderr);
   const error = denied.stdout.trim().split('\n').map(JSON.parse).find(event => event.event === 'error');
   assert.match(error.message, /turnstile\.widget can include additional domains/);
   assert.match(error.message, /Managed hosting has no widget operation/);
   assert.equal(error.nextSteps, undefined);
   assert.doesNotMatch(output, /operator-trusted/);
  }
  await assert.rejects(stat(network), {code:'ENOENT'});
  await assert.rejects(stat(marker), {code:'ENOENT'});
  // A companion public Worker (no Turnstile widget beside it) is approved by name in the printed target.json.
  delete declaration.turnstile;
  declaration.secrets = declaration.secrets.filter(item => !item.binding.startsWith('TURNSTILE_'));
  declaration.publicWorker = {suffix:'page', hostSetting:'PAGE_HOST', appHostSetting:'APP_HOST', serviceBinding:'PUBLIC_PAGE_WORKER'};
  await writeFile(join(root, 'deploy.json'), JSON.stringify(declaration));
  git(['add', 'deploy.json']); git(['commit', '-qm', 'Declare a public Worker']);
  const paired = refusal([]);
  assert.equal(paired.route, 'isolated', paired.isolationUnavailable);
  assert.ok(paired.prepare.includes('"publicWorker":"default-seed-reference-page-production"'), paired.prepare);
  await rm(join(root, '.git'), {recursive:true, force:true});
  for (const file of ['deploy.json', 'rer-setup.json', 'pnpm-lock.yaml', 'wrapped-deploy.mjs']) await rm(join(root, file));
 } finally { await writeFile(adapterFile, original); }

 assert.match(dryRun(launcher, []), /deploy\.env:2 is not a NAME=VALUE line/);
 await rm(join(root, envFile));
 await mkdir(join(parent, dirname(envFile)), { recursive: true });
 await writeFile(join(parent, envFile), 'RER_DEMO=1\n', { mode: 0o600 });
 const missing = dryRun(process.execPath, vendored);
 assert.match(missing, /--env-file .*no such file/);
 assert.ok(missing.includes(join(await realpath(root), envFile)), missing);

 const broken = structuredClone(descriptor);
 delete broken.commands.dev;
 await save(broken);
 const refused = check();
 assert.equal(refused.status, 1);
 assert.ok(refused.report.clauses.some(clause => !clause.ok && clause.message), 'the rejected declaration gives a correction');
 await save();
 const corrected = check();
 assert.equal(corrected.status, 0, corrected.stderr);
 const secret = randomBytes(16).toString('hex');
 const token = 'ghp_' + randomBytes(18).toString('hex');
 const resolvedAdapter = join(await realpath(root), 'adapter.mjs');
 // Diagnostics abbreviate the home directory when TMPDIR lives inside it.
 const displayedAdapter = resolvedAdapter.replace(homedir() + '/', '~/');
 const install = () => spawnSync(process.execPath, [join(root, 'scripts/rer.mjs'), 'install', '--cwd', root], { cwd: dirname(root), encoding: 'utf8', timeout: 10000,
  env: { ...process.env, PWD: dirname(resolvedAdapter), RER_TEST_SECRET: secret } });
 await save(descriptor, undefined, `import './unavailable-adapter-input.mjs';\n`);
 const unresolved = install();
 assert.equal(unresolved.status, 2, unresolved.stderr);
 for (const messagePart of ['"adapter.mjs"', displayedAdapter, 'unavailable-adapter-input.mjs']) assert.ok(unresolved.stderr.includes(messagePart));
 await save(descriptor, undefined, `throw new Error(${JSON.stringify(`Adapter input ${homedir()}/private.mjs rejected ${secret} ${token}\nPrivate detail below the first line`)});\n`);
 const redacted = install();
 assert.equal(redacted.status, 2, redacted.stderr);
 assert.ok(redacted.stderr.includes('~/private.mjs'));
 for (const privatePart of [homedir(), secret, token, 'Private detail below the first line']) assert.ok(!redacted.stderr.includes(privatePart));
 await rm(join(root, 'adapter.mjs'));
 const absent = install();
 assert.equal(absent.status, 3, absent.stderr);
 assert.ok(absent.stderr.includes(displayedAdapter));
 await save();
 // Missing actual exported implementation is a supply-chain failure, not a
 // declaration pin: keep the real refusal even when the declaration is valid.
 await rm(join(root, 'scripts/base-cli/cli/lifecycle.mjs'));
 const incompleteRuntime = check();
 assert.equal(incompleteRuntime.status, 1);
 assert.ok(incompleteRuntime.report.clauses.some(clause => !clause.ok && clause.message));
 await assert.rejects(stat(join(root, '.wrangler')), { code: 'ENOENT' }, 'read-only check creates no local state or credentials');
});

test("check validates a seed's CONTRACT.md Status table and names the line of each failure", async t => {
 const { root, check } = await structuralSeed(t);
 assert.equal(check().status, 0, 'a seed without CONTRACT.md is unaffected');
 const contract = ['# Example contract', '', '## Product target', '', '| | |', '| --- | --- |', '| Category | Team notes |', '| Incumbents a buyer switches from | Notion, Confluence |', '| First buyer | A US team of 20 |', '',
  '## Pages', '', '- **PAGE-001 — Create a page.** A member creates a page.', '- **PAGE-002 — Share a page.** A member shares a page.', '', '## Target clauses', '', '### Writing together', '', '#### LIVE-001 — Live editing.', 'Two members type at once.', '', '*Status:* missing.', '',
  '## Status', '', 'Judged from the code and tests at commit `0123abc` (17 October 2026).', '', '| Clause | Title | Kind | Status | Evidence | Gap |', '| --- | --- | --- | --- | --- | --- |',
  '| `PAGE-001` | Create a page | published | done | `tests/pages.test.mjs` |  |', '| `PAGE-002` | Share a page | published | partial | `src/share.mjs` | no journey |', '| `LIVE-001` | Live editing | target | missing |  | no implementation |', ''];
 const row = id => contract.findIndex(line => line.startsWith(`| \`${id}\``)) + 1;
 await mkdir(join(root, 'tests'), { recursive: true }); await mkdir(join(root, 'src'), { recursive: true });
 await writeFile(join(root, 'tests/pages.test.mjs'), ''); await writeFile(join(root, 'src/share.mjs'), '');
 // Each failure is one clause whose message starts with the CONTRACT.md line.
 const failures = async lines => {
  await writeFile(join(root, 'CONTRACT.md'), lines.join('\n')); const result = check();
  return { status: result.status, failed: result.report.clauses.filter(clause => !clause.ok).map(clause => [clause.id, /^CONTRACT\.md:(\d+): /.exec(clause.message)?.[1], clause.message]) };
 };
 assert.deepEqual(await failures(contract), { status: 0, failed: [] });
 const duplicate = [...contract]; duplicate.splice(row('PAGE-002'), 0, contract[row('PAGE-001') - 1]);
 const twice = await failures(duplicate);
 assert.equal(twice.status, 1);
 assert.deepEqual(twice.failed.map(([id, line]) => [id, Number(line)]), [['CONTRACT.status', row('PAGE-002') + 1]]);
 assert.match(twice.failed[0][2], /PAGE-001/);
 await rm(join(root, 'tests/pages.test.mjs'));
 const unproven = await failures(contract);
 assert.equal(unproven.status, 1);
 assert.deepEqual(unproven.failed.map(([id, line]) => [id, Number(line)]), [['CONTRACT.evidence.PAGE-001', row('PAGE-001')]]);
 assert.match(unproven.failed[0][2], /tests\/pages\.test\.mjs/);
});

// A managed copy is the platform's install of a published release: it carries the committed `rer-upstream.json`
// release record and none of the publisher's repository automation except `.github/workflows/rer-managed.yml`.
test("check does not require a managed copy to carry the publisher's .github automation cited as evidence", async t => {
 const { root, check } = await structuralSeed(t);
 const contract = ['# Example contract', '', '## Product target', '', '| | |', '| --- | --- |', '| Category | Team notes |', '| Incumbents a buyer switches from | Notion, Confluence |', '| First buyer | A US team of 20 |', '',
  '## Pages', '', '- **PAGE-001 — Create a page.** A member creates a page.', '- **PAGE-002 — Share a page.** A member shares a page.', '',
  '## Status', '', 'Judged from the code and tests at commit `0123abc` (17 October 2026).', '', '| Clause | Title | Kind | Status | Evidence | Gap |', '| --- | --- | --- | --- | --- | --- |',
  '| `PAGE-001` | Create a page | published | done | `.github/workflows/journeys.yml` |  |', '| `PAGE-002` | Share a page | published | done | `tests/share.test.mjs` |  |', ''];
 await mkdir(join(root, '.github/workflows'), { recursive: true }); await mkdir(join(root, 'tests'), { recursive: true });
 await writeFile(join(root, '.github/workflows/rer-managed.yml'), 'name: Managed release\non: workflow_dispatch\njobs: {}\n'); await writeFile(join(root, 'tests/share.test.mjs'), '');
 await writeFile(join(root, 'CONTRACT.md'), contract.join('\n'));
 const evidence = result => result.report.clauses.filter(clause => clause.id.startsWith('CONTRACT.evidence.'));
 const upstream = JSON.stringify({ schema: 1, repository: 'runeditrun/base', tag: 'v1.2.3', commit: '0123456789abcdef0123456789abcdef01234567' }) + '\n';

 // An authoring checkout (no release record) keeps the hard existence check.
 const authoring = check();
 assert.equal(authoring.status, 1);
 assert.deepEqual(evidence(authoring).filter(clause => !clause.ok).map(clause => clause.id), ['CONTRACT.evidence.PAGE-001']);
 assert.match(evidence(authoring)[0].message, /\.github\/workflows\/journeys\.yml, which is not in this checkout/);

 // Rehearse a candidate source through the same first-party check after the
 // projection removes publisher evidence. The branch is a fixture label, not a release tag.
 const git = (...args) => execFileSync('git', ['-C', root, ...args], {encoding:'utf8', stdio:'pipe'}).trim();
 await writeFile(join(root, '.github/workflows/journeys.yml'), 'name: Publisher\non: push\n');
 await writeFile(join(root, 'rer-project.json'), JSON.stringify({schema:1, projectId:'example/seed', sourceRepository:'runeditrun/base', deployment:{target:'cloudflare-workers'}, operations:{
  build: `node -e "const {execFileSync:g}=require('node:child_process');if(g('git',['rev-list','--count','HEAD']).toString().trim()!=='2'||g('git',['remote']).toString().trim())process.exit(1)"`,
  verify: 'node scripts/rer.mjs check --profile first-party',
 }}));
 git('init','-q'); git('config','user.name','Fixture'); git('config','user.email','fixture@example.invalid');
 git('add','.'); git('commit','-qm','Synthetic candidate source');
 const label = 'v1.2.3-rc1'; git('branch', label);
 const rehearsal = spawnSync(process.execPath, [join(root, 'scripts/rer.mjs'), 'rehearse', '--cwd', root, '--ref', label, '--json', '--keep'], {encoding:'utf8', timeout:45000});
 const rehearsed = JSON.parse(rehearsal.stdout.trim().split('\n').at(-1));
 if (rehearsed.captureLog) t.after(() => rm(dirname(rehearsed.captureLog), {recursive:true, force:true}));
 if (rehearsed.scratch) t.after(() => rm(dirname(rehearsed.scratch), {recursive:true, force:true}));
 assert.equal(rehearsal.status, 0, rehearsal.stdout + rehearsal.stderr + (rehearsed.captureLog ? await readFile(rehearsed.captureLog,'utf8') : ''));
 assert.ok(rehearsed.operations.every(operation => operation.status === 'PASS'));
 await rm(join(root, '.github/workflows/journeys.yml'));

 // A record that is not exactly the platform's, or not a regular file, does not mark a managed copy.
 for (const bad of ['{}', upstream.replace('"schema":1', '"schema":2'), upstream.replace('v1.2.3', 'latest'), upstream.replace('v1.2.3', 'v1.2.3-01'), upstream.replace('v1.2.3', 'v1.2.3-rc..1'), JSON.stringify({ ...JSON.parse(upstream), extra: 1 }), 'not json']) {
  await writeFile(join(root, 'rer-upstream.json'), bad);
  assert.equal(check().status, 1, `${bad.slice(0, 30)} must not mark a managed copy`);
 }
 await rm(join(root, 'rer-upstream.json')); await mkdir(join(root, 'rer-upstream.json'));
 assert.equal(check().status, 1, 'a directory is not a release record');
 await rm(join(root, 'rer-upstream.json'), { recursive: true });

 // A managed copy: the .github evidence is skipped, and the skip is named.
 await writeFile(join(root, 'rer-upstream.json'), upstream);
 const managed = check();
 assert.equal(managed.status, 0, managed.stdout);
 const skipped = evidence(managed).find(clause => clause.id === 'CONTRACT.evidence.PAGE-001');
 assert.ok(skipped.ok);
 assert.match(skipped.message, /skipped in a managed copy/);
 assert.match(skipped.message, /\.github\/workflows\/journeys\.yml/);

 // Candidate and build labels use the same narrow automation exception.
 for (const tag of ['v1.2.3-rc1', '1.2.3-rc.1+stage.2', 'v1.2.3+build.2']) {
  await writeFile(join(root, 'rer-upstream.json'), JSON.stringify({...JSON.parse(upstream), tag}));
  const candidate = check(); assert.equal(candidate.status, 0, candidate.stdout);
  assert.ok(evidence(candidate).every(clause => clause.ok));
 }

 // Every other evidence path is still a hard existence check in a managed copy, and so are paths that only look like .github.
 await rm(join(root, 'tests/share.test.mjs'));
 const missing = check();
 assert.equal(missing.status, 1);
 assert.deepEqual(evidence(missing).filter(clause => !clause.ok).map(clause => clause.id), ['CONTRACT.evidence.PAGE-002']);
 for (const sneaky of ['.github/../src/gone.mjs', 'src/.github/workflows/x.yml', '.githubx/workflows/x.yml', '.github-extra/x.yml']) {
  await writeFile(join(root, 'tests/share.test.mjs'), ''); // restore PAGE-002 so only the sneaky path can fail
  await writeFile(join(root, 'CONTRACT.md'), contract.join('\n').replace('`.github/workflows/journeys.yml`', `\`${sneaky}\``));
  const result = check();
  assert.equal(result.status, 1, `${sneaky} stays a hard check in a managed copy`);
  assert.deepEqual(evidence(result).filter(clause => !clause.ok).map(clause => clause.id), ['CONTRACT.evidence.PAGE-001']);
 }
});
