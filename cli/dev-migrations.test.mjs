import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { saveState, credentialHandle } from './business/state.mjs';
import { createCredentialStore } from './business/keychain.mjs';
import { fixture, freePort, hostStatus } from './fixtures/reference.mjs';
import { addFirstRunReview, checkFirstRunReview } from './fixtures/first-run-review.mjs';
import { devEntryBrowser } from './fixtures/dev-entry-browser.mjs';
import { checkWorkerReload } from './fixtures/worker-reload.mjs';

const events = child => child.stdoutText.trim().split('\n').filter(Boolean).map(JSON.parse);
// The platform is the network edge: a connected Business whose read_handover gives the website the owner gave at Start.
async function connectedBusiness(t, website) {
 const rpc = (res, id, result) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id, result })); };
 const server = createHttpServer((req, res) => { let text = ''; req.on('data', chunk => text += chunk); req.on('end', () => {
  const body = JSON.parse(text || '{}');
  if (req.url === '/api/business/executors/token') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ access_token: 'bz_task_' + 'a'.repeat(43), token_type: 'Bearer', audience: `${origin}/api/business/mcp`, task_id: null, expires_in: 300, expires_at: new Date(Date.now() + 300_000).toISOString() })); }
  if (body.method === 'initialize') return rpc(res, body.id, { protocolVersion: '2025-11-25', capabilities: {}, serverInfo: { name: 'business' } });
  if (body.method === 'notifications/initialized') { res.writeHead(202); return res.end(); }
  rpc(res, body.id, body.params?.name === 'read_handover' ? { isError: false, structuredContent: { owner_email: 'migration-owner@example.test', website: { address: website, read_by_start: { answered: true, at: '2026-12-02T00:00:00Z' } } } } : { isError: true, content: [{ type: 'text', text: 'unexpected tool' }] });
 }); });
 await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
 const origin = `http://127.0.0.1:${server.address().port}`, home = await mkdtemp(join(tmpdir(), 'rer-business-'));
 t.after(async () => { server.close(); await rm(home, { recursive: true, force: true }); });
 await mkdir(join(home, 'credentials'), { mode: 0o700 });
 const env = { RER_BUSINESS_STATE_DIR: join(home, 'state'), RER_BUSINESS_CREDENTIAL_DIR: join(home, 'credentials') }, before = Object.keys(env).map(name => [name, process.env[name]]);
 Object.assign(process.env, env);
 try {
  await saveState({ version: 1, credentialVersion: 2, origin, businessId: 'biz_1', executorId: 'exe_1', vendorHandles: [], awakeConsent: false });
  await createCredentialStore().set(credentialHandle(origin, 'biz_1'), 'bz_device_' + 'd'.repeat(43));
 } finally { for (const [name, value] of before) value === undefined ? delete process.env[name] : process.env[name] = value; }
 return env;
}
async function awaitReady(child) {
 const deadline=performance.now()+180000;
 while(!child.stdoutText.includes('"event":"ready"')&&child.exitCode===null&&performance.now()<deadline)await new Promise(resolve=>setTimeout(resolve,100));
 const ready=events(child).find(event=>event.event==='ready');
 assert.ok(ready,'the real Vite listener reaches managed readiness');
 return ready;
}

test('install fetches no browser, setup lists what hosting needs, and dev applies newly pulled canonical migrations before serving and stops on a migration error', { timeout: 20 * 60_000 }, async t => {
 const f = await fixture('default-seed', t);
 // The test browser downloads on first need (verify), never during install.
 const browsers = join(f.root, '..', 'browsers-before-verify');
 await mkdir(browsers);
 const installed = f.launch(['scripts/rer.mjs', 'install', '--json'], process.execPath, { PLAYWRIGHT_BROWSERS_PATH: browsers });
 assert.equal(await installed.done, 0, installed.stderrText.slice(-2000));
 assert.deepEqual(await readdir(browsers), [], 'install downloads no browser');
 // The production build ignores the dev entry. Vite can authorize files
 // imported from outside fs.allow, so exercise an explicitly private file.
 const privateInput = join(f.root, '.seed/verify-input.json');
 await mkdir(join(f.root, '.seed'), { recursive: true });
 await writeFile(privateInput, '{}');
 const devEntryPath = join(f.root, 'src/server.dev.ts');
 const devEntryBytes = await readFile(devEntryPath, 'utf8');
 await writeFile(devEntryPath, `import '../.seed/verify-input.json';\n${devEntryBytes}`);
 try {
  const verify = events(await f.run(['verify', '--json'], 1));
  assert.match(verify.find(event => event.event === 'error')?.message, /\.seed\/verify-input\.json matches Vite server\.fs\.deny \(imported by src\/server\.dev\.ts\)/);
 } finally { await writeFile(devEntryPath, devEntryBytes); await rm(privateInput); }
 const browserHome = join(f.root, '..', 'browser-home');
 execFileSync(process.execPath, [join(import.meta.dirname, './fixtures/preview-browser-cache.mjs'), f.root], {
  env: { PATH: process.env.PATH, HOME: browserHome, XDG_CACHE_HOME: join(browserHome, 'cache'),
   RER_HOME: join(browserHome, '.rer'), PLAYWRIGHT_BROWSERS_PATH: join(browserHome, '.rer', 'playwright') },
 });
 // A long source history must not redraw Wrangler's migration table for each
 // file; the final durable ledger still supplies every applied migration name.
 const history = Array.from({ length: 80 }, (_, i) => `${String(8000 + i)}_history.sql`);
 for (const [i, name] of history.entries()) await writeFile(join(f.root, 'migrations/core', name), `CREATE TABLE history_${i}(value TEXT);\n`);
 // Setup ends by naming what a hosted deploy will still need, from deploy.json.
 // An adopting seed can offer these hosted choices in its setup manifest.
 const manifestPath=join(f.root,'rer-setup.json');
 const manifest=JSON.parse(await readFile(manifestPath,'utf8'));
 manifest.fields.push({name:'MAIL_PROVIDER',label:'Mail provider',kind:'select',default:'development',options:[{value:'development',label:'Local'},{value:'none',label:'Off'},{value:'sendgrid',label:'SendGrid'}]});
 // A seed's own time zone field and first-run hook take the company an agent gives setup.
 manifest.fields.push({name:'ONBOARDING_REGION',label:'Region',kind:'text',required:true,localDefault:'local'});
 manifest.fields.push({name:'WORKSPACE_TIMEZONE',label:'Time zone',kind:'text',default:'UTC'});
 manifest.fields.push(
  {name:'NEWSLETTER_ADDRESS',label:'Newsletter postal address',kind:'text',prefill:'company-address'},
  {name:'RETURNS_ADDRESS',label:'Returns address',kind:'text',prefill:'company-address'},
  {name:'WAREHOUSE_ADDRESS',label:'Warehouse address',kind:'text'},
 );
 await writeFile(join(f.root,'src/first-run.json'),JSON.stringify({opens:'online booking',takes:{offers:{label:'services'},hours:{label:'weekly hours',default:{mon:'09:00-17:00'}}}}));
 await writeFile(manifestPath,JSON.stringify(manifest));
 const declarationPath = join(f.root, 'deploy.json');
 const declaration = JSON.parse(await readFile(declarationPath, 'utf8'));
 declaration.r2 = [{ binding: 'FILES' }];
 declaration.secrets.push(
  {binding:'NEWSLETTER_ADDRESS',environment:'PUBLICATION_POSTAL_ADDRESS'},
  {binding:'RETURNS_ADDRESS',environment:'RETURNS_ADDRESS'},
  {binding:'WAREHOUSE_ADDRESS',environment:'WAREHOUSE_ADDRESS'},
 );
 await writeFile(declarationPath, JSON.stringify(declaration));
 // An answer the manifest does not offer is refused by name before setup can save it.
 const answers=join(f.root,'hosted-mail-answers.json');
 // Settings the installer's setup does not declare (the relay sender's answer as given) are ignored and named once.
 await writeFile(answers,JSON.stringify({MAIL_PROVIDER:'pigeon',TEXT_RELAY_URL:'https://relay.example.test/text',MAIL_SUBSCRIBE_SITE_KEY:'1x00000000000000000000AA'}),{mode:0o600});
 const refusedEvents=events(await f.run(['setup','--answers','hosted-mail-answers.json','--owner-email','migration-owner@example.test','--non-interactive','--json'],3));
 const refusedMail=refusedEvents.find(event=>event.event==='error')?.message;
 assert.match(refusedMail,/MAIL_PROVIDER[^]*"development" \| "none" \| "sendgrid"/);
 assert.doesNotMatch(refusedMail,/undeclared|TEXT_RELAY_URL/);
 assert.deepEqual(refusedEvents.find(event=>event.code==='undeclared_setup_answer')?.names,['TEXT_RELAY_URL','MAIL_SUBSCRIBE_SITE_KEY']);
 // A failed setup names its stage and cause, keeps its own log and gives the exact command that resumes it.
 assert.match(refusedMail,/\nSetup stopped at stage answers: [^\n]*MAIL_PROVIDER/);
 assert.match(refusedMail,/This attempt's output: \.seed\/installer\/setup-\S+\.log/);
 assert.match(refusedMail,/resume with the same answers[^\n]*: cd [^\n]+? && [^\n]*rer\.mjs['"]? setup --answers hosted-mail-answers\.json --owner-email migration-owner@example\.test --non-interactive --json$/m);
 const setupLogs=async()=>(await readdir(join(f.root,'.seed/installer'))).filter(name=>/^setup-.*\.log$/.test(name)).sort();
 const [refusedLog]=await setupLogs();
 assert.match(await readFile(join(f.root,'.seed/installer',refusedLog),'utf8'),/MAIL_PROVIDER[^]*Setup stopped at stage answers/);
 // A field for the company's own site (Uptime's site to watch) declares prefill company-website.
 await writeFile(manifestPath,JSON.stringify({...manifest,fields:[...manifest.fields,{name:'START_URL',label:'Your website',kind:'url',prefill:'company-website'}]}));
 const companyAnswers=join(f.root,'..','company-answers.json');
 // The manifest's hosted mail-off choice is taken: this computer keeps the development outbox.
 await writeFile(companyAnswers,JSON.stringify({
  MAIL_PROVIDER:'none',RETURNS_ADDRESS:'PO Box 5, Astoria, OR 97103',
  company:{name:'Thistlewood Physical Therapy',timeZone:'America/Denver',website:'thistlewood-physical-therapy.example',
   address:'24 Alder Street\nAstoria, OR 97103',offers:[{name:'First visit',minutes:60}],people:[{name:'Marit Halvorsrud'}]},
 }),{mode:0o600});
 const setupReady = events(await f.run(['setup', '--port', String(await freePort()), '--answers', companyAnswers, '--owner-email', 'migration-owner@example.test', '--non-interactive', '--json'])).find(event => event.event === 'setup-ready');
 const receipt=await f.sql('SELECT o.email FROM oa_first_run f JOIN oa_operators o ON o.id=f.completed_by WHERE f.singleton=1');
 assert.deepEqual(receipt[0].results,[{email:'migration-owner@example.test'}], 'first run persisted before any owner sign-in');
 assert.equal(JSON.parse(await readFile(join(f.root,'.seed/installer/setup-answers.json'),'utf8')).ONBOARDING_REGION,'local');
 // The company reached the seed's declared field and its first-run file; what was not given is named as assumed.
 assert.equal(JSON.parse(await readFile(join(f.root,'.seed/installer/setup-answers.json'),'utf8')).WORKSPACE_TIMEZONE,'America/Denver');
 const firstRun=JSON.parse(await readFile(join(f.root,'src/first-run.json'),'utf8'));
 assert.deepEqual(firstRun.content.offers,[{name:'First visit',minutes:60}]);
 assert.deepEqual(firstRun.content.hours,{mon:'09:00-17:00'});
 assert.equal(firstRun.content.website,'https://thistlewood-physical-therapy.example');
 assert.ok(setupReady.company.applied.some(line=>line.includes('WORKSPACE_TIMEZONE')),JSON.stringify(setupReady.company));
 for(const key of ['locale','currency','hours'])assert.ok(setupReady.company.assumed.some(line=>line.includes(key)),JSON.stringify(setupReady.company));
 assert.ok(setupReady.company.notTaken.includes('people'));
 const stored=JSON.parse(await readFile(join(f.root,'.seed/installer/setup-answers.json'),'utf8'));
 assert.equal(stored.START_URL,'https://thistlewood-physical-therapy.example');
 assert.equal(stored.NEWSLETTER_ADDRESS,'24 Alder Street, Astoria, OR 97103');
 assert.equal(stored.RETURNS_ADDRESS,'PO Box 5, Astoria, OR 97103');
 assert.ok(setupReady.company.applied.some(line=>line.includes('PUBLICATION_POSTAL_ADDRESS')));
 assert.ok(setupReady.company.notTaken.some(line=>line.includes('RETURNS_ADDRESS')));
 assert.ok(!setupReady.neededForDeploy.some(item=>/PUBLICATION_POSTAL_ADDRESS|RETURNS_ADDRESS/.test(item)));
 assert.ok(setupReady.neededForDeploy.some(item=>item.includes('WAREHOUSE_ADDRESS')));
 assert.ok(setupReady?.neededForDeploy?.some(item => item.includes('CLOUDFLARE_API_TOKEN')), JSON.stringify(setupReady));
 assert.ok(setupReady.neededForDeploy.some(item => item.includes('MAIL_API_KEY (or RESEND_API_KEY)')), JSON.stringify(setupReady));
 const credentials = setupReady.neededForDeploy.find(item => item.includes('CLOUDFLARE_API_TOKEN'));
 for (const [resource, permission] of [['d1', 'D1: Edit'], ['r2', 'Workers R2 Storage: Edit'], ['kv', 'Workers KV Storage: Edit'], ['queues', 'Queues: Edit']]) {
  assert.equal(credentials.includes(permission), Boolean(declaration[resource]?.length), `setup token permissions follow the declared ${resource} resources`);
 }
 const attempts = await setupLogs();
 assert.equal(attempts.length, 2, 'the repeated setup kept the refused attempt\'s log and wrote its own');
 assert.match(await readFile(join(f.root, '.seed/installer', attempts[0]), 'utf8'), /Setup stopped at stage answers/, 'the refused attempt\'s log was not replaced');
 const setupLog = await readFile(join(f.root, '.seed/installer', attempts[1]), 'utf8');
 assert.ok((setupLog.match(/Migrations to be applied:/g) ?? []).length <= 1);
 assert.ok((setupLog.match(/│ name[^\n]*status/g) ?? []).length <= 1);
 const applied = setupLog.split('\n').find(line => line.startsWith('Applied local migrations:'));
 for (const name of history) assert.ok(applied?.includes(name), `setup names ${name}`);
 t.diagnostic(`setup history: ${history.length} synthetic migrations; 0 repeated tables; all applied names present`);
 // Connected to a Business and not given the site, setup fills it from the website the owner gave at Start.
 const answersPath=join(f.root,'.seed/installer/setup-answers.json');
 const {START_URL:_companySite,NEWSLETTER_ADDRESS:_postalAddress,...withoutSavedValues}=JSON.parse(await readFile(answersPath,'utf8'));
 await writeFile(answersPath,JSON.stringify(withoutSavedValues),{mode:0o600});
 const settingsPath=join(f.root,'.dev.vars');
 const heldAddress='30 Wharf Road, Astoria, OR 97103';
 const settingsBeforeEdit=await readFile(settingsPath,'utf8');
 await writeFile(settingsPath,settingsBeforeEdit.replace(/^NEWSLETTER_ADDRESS=.*$/m,`NEWSLETTER_ADDRESS=${JSON.stringify(heldAddress)}`),{mode:0o600});
 // Some seeds keep all existing private settings on repeat setup.
 const adapterPath=join(f.root,'scripts/installer/local.mjs');
 const adapterSource=await readFile(adapterPath,'utf8');
 await writeFile(adapterPath,adapterSource+'\ncommandAdapter.hooks.secrets.keepExisting = true;\n');
 const explicitAddress='PO Box 806, Astoria, OR 97103';
 await writeFile(companyAnswers,JSON.stringify({RETURNS_ADDRESS:explicitAddress,company:{address:'91 Harbour Street, Astoria, OR 97103'}}),{mode:0o600});
 const connected=f.launch(['scripts/rer.mjs','setup','--answers',companyAnswers,'--owner-email','migration-owner@example.test','--non-interactive','--json'],process.execPath,await connectedBusiness(t,'thistlewood.example'));
 assert.equal(await connected.done,0,connected.stdoutText.slice(-2000)+connected.stderrText.slice(-2000));
 const prefill=events(connected).find(event=>event.event==='prefill');
 assert.deepEqual([prefill?.name,prefill?.source,prefill?.value],['START_URL','business','https://thistlewood.example']);
 const reused=JSON.parse(await readFile(answersPath,'utf8'));
 assert.equal(reused.START_URL,'https://thistlewood.example');
 assert.equal(reused.NEWSLETTER_ADDRESS,heldAddress);
 assert.equal(reused.RETURNS_ADDRESS,explicitAddress);
 assert.ok(events(connected).find(event=>event.event==='setup-ready').company.notTaken.some(line=>line.includes('PUBLICATION_POSTAL_ADDRESS')));
 await writeFile(adapterPath,adapterSource);
 // An empty provider is not a choice: preview names setup, which writes the local one.
 const originalSettings=await readFile(settingsPath,'utf8');
 const chosenSettings=originalSettings.replace('MAIL_PROVIDER=development','MAIL_PROVIDER=none');
 await writeFile(settingsPath,originalSettings.replace('MAIL_PROVIDER=development','MAIL_PROVIDER='),{mode:0o600});
 const savedAnswersPath=join(f.root,'.seed/installer/setup-answers.json');
 const savedAnswers=JSON.parse(await readFile(savedAnswersPath,'utf8'));
 await writeFile(savedAnswersPath,JSON.stringify({...savedAnswers,MAIL_PROVIDER:'none'}),{mode:0o600});
 const rejectedMail=events(await f.run(['preview','--foreground','--json'],3)).find(event=>event.event==='error')?.message;
 assert.match(rejectedMail,/MAIL_PROVIDER[^]*empty[^]*development[^]*rer\.mjs['"]? setup\b/);
 // A provider the owner saved is kept: setup leaves the file as it is and says so.
 await writeFile(settingsPath,chosenSettings,{mode:0o600});
 const setupStarted=performance.now();
 const setup=await f.run(['setup','--owner-email','migration-owner@example.test','--non-interactive']);
 const setupText=setup.stdoutText+setup.stderrText;
 assert.doesNotMatch(setupText,/dynamic import cannot be analyzed|VITE_CONFIG_NATIVE_IGNORE_WARNING|vite:import-analysis/);
 const setupCapture=await readFile(join(f.root,'.seed/installer',(await setupLogs()).at(-1)),'utf8');
 assert.match(setupCapture,/vite:import-analysis/,'source-import diagnostics remain in the redacted capture');
 assert.match(setupText,/Full output: \S*setup-\S+\.log/);
 assert.match(setupText,/Kept MAIL_PROVIDER=none from \.dev\.vars[^]*MAIL_PROVIDER=development/);
 assert.equal(await readFile(settingsPath,'utf8'),chosenSettings,'repeat setup keeps the saved mail provider, the owner and the secrets');
 // A lost session secret beside the existing database is replaced only with a word about it; an empty provider becomes the local one.
 await writeFile(settingsPath,originalSettings.replace(/^SESSION_SECRET=.*\n/m,'').replace('MAIL_PROVIDER=development','MAIL_PROVIDER='),{mode:0o600});
 const resecured=await f.run(['setup','--non-interactive','--json']);
 assert.match(resecured.stdoutText+resecured.stderrText,/SESSION_SECRET was missing from \.dev\.vars[^]*already has a local database[^]*sign in again/);
 const resecuredSettings=await readFile(settingsPath,'utf8');
 assert.match(resecuredSettings,/^SESSION_SECRET=\S{32,}$/m);
 assert.match(resecuredSettings,/^MAIL_PROVIDER=development$/m);
 // Preview and dev below run with the provider the owner saved.
 await writeFile(settingsPath,resecuredSettings.replace('MAIL_PROVIDER=development','MAIL_PROVIDER=none'),{mode:0o600});
 t.diagnostic(`human rer setup: ${((performance.now()-setupStarted)/1000).toFixed(2)} s; source warnings only in capture`);
 await f.sql("CREATE TABLE saved_before_upgrade(value TEXT); INSERT INTO saved_before_upgrade VALUES('owner content')");
 const path = join(f.root, 'migrations/core/9998_local_upgrade.sql');
 // Simulate git pull after setup: the old build cannot know this migration.
 await writeFile(path, "CREATE TABLE local_upgrade(value TEXT); INSERT INTO local_upgrade VALUES('applied');\n");
 const settings = await readFile(join(f.root, '.dev.vars'));
 const migrationRefusal=events(await f.run(['preview','--foreground','--json'],3)).find(event=>event.event==='error')?.message;
 assert.match(migrationRefusal,/migration 9998_local_upgrade\.sql[^]*unapplied[^]*applied[^]*rer\.mjs['"]? setup\b/);
 // Uptime supplies its own managed runtime target without an explicit timeout.
 // Delay real Vite configuration beyond the old handshake window, then require
 // actual app health. No fake server or readiness event can make this pass.
 const adapter=join(f.root,'scripts/installer/local.mjs'),adapterBytes=await readFile(adapter,'utf8');
 const config=join(f.root,'vite.config.ts'),configBytes=await readFile(config,'utf8');
 await writeFile(adapter,adapterBytes+`\ncommandAdapter.dev=async context=>{const [program,args,{timeoutMs,...options}]=await developmentTarget(context);return [program,args,options];};\n`);
 await addFirstRunReview(f);
 await writeFile(config,configBytes.replace('./src/server.dev.ts', './src/company-review.dev.ts')+'\nawait new Promise(resolve=>setTimeout(resolve,70000));\n');
 let ready,upgradeCapture;
 const startupStarted=performance.now();
 const startup=f.start(['dev','--foreground','--json']);
 try{
  ready=await awaitReady(startup);
  assert.equal((await fetch(ready.url+'/health')).status,200);
  await checkFirstRunReview(f, ready.url);
  assert.match(startup.stderrText,/Still starting/,'startup reports progress before it becomes ready');
  t.diagnostic(`no-timeout managed rer dev: ${((performance.now()-startupStarted)/1000).toFixed(2)} s to real readiness`);
  upgradeCapture=await readFile(join(f.root,'.seed/installer/install.log'),'utf8');
 }finally{
  await f.stop(startup);
  await writeFile(adapter,adapterBytes);await writeFile(config,configBytes);
  await rm(join(f.root, 'src/company-review.dev.ts'));
 }
 const serving=f.start(['dev','--foreground','--json']);
 ready = await awaitReady(serving);
 assert.ok(ready);
 assert.match(ready.notes.join(' '), /runs until someone stops it[^]*Its scheduled work runs only while it does[^]*sends no email/, 'the start says how long the copy runs and that no mail goes out');
 assert.equal((await fetch(ready.url + '/health')).status, 200);
 // rer logs shows the running app's own log, and the app runs on.
 const shown = events(await f.run(['logs', '--json'])).find(event => event.event === 'log');
 assert.equal(shown.url, ready.url);
 assert.match(shown.text, /Your application is running locally/);
 assert.deepEqual((await f.sql('SELECT value FROM local_upgrade'))[0].results, [{ value: 'applied' }]);
 assert.deepEqual((await f.sql('SELECT value FROM saved_before_upgrade'))[0].results, [{ value: 'owner content' }]);
 assert.deepEqual((await f.sql("SELECT name FROM d1_migrations WHERE name='9998_local_upgrade.sql'"))[0].results, [{ name: '9998_local_upgrade.sql' }]);
 assert.ok(upgradeCapture.split('\n').some(line => line.includes('Applied local migrations:') && line.includes('9998_local_upgrade.sql')), 'startup names the applied migration');
 await devEntryBrowser(ready);
 // rer dev --as takes anyone in the local database by email; an unknown email names the people it takes.
 await f.sql("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('local-member','jordan@example.test','Jordan','member','active',1)");
 assert.equal(events(await f.run(['dev', '--as', 'jordan@example.test', '--json'])).find(event => event.event === 'ready')?.signedInAs, 'jordan@example.test');
 // Someone added at a built-in persona's address is signed in by that email, as the person they are.
 await f.sql("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('local-ada','admin@dev.localhost','Ada','member','active',1)");
 assert.equal(events(await f.run(['dev', '--as', 'admin@dev.localhost', '--json'])).find(event => event.event === 'ready')?.signedInAs, 'admin@dev.localhost');
 const unknown = events(await f.run(['dev', '--as', 'nobody@example.test', '--json'], 2)).find(event => event.event === 'error')?.message;
 assert.match(unknown, /nobody@example\.test[^]*owner \(migration-owner@example\.test\)[^]*jordan@example\.test/);
 await f.stop(serving);
 const restarted=f.start(['dev','--foreground','--json']);
 const repeated = await awaitReady(restarted);
 assert.equal((await fetch(repeated.url + '/health')).status, 200, 'an up-to-date database starts without reapplying SQL');
 // Freeze this fixture's registered runtime while the dispatcher is still
 // responsive. Forced group cleanup must fail both public commands, even
 // though the port and the checkout lock are released afterwards.
 const {running}=JSON.parse(await readFile(join(f.registry,'state.json'),'utf8'));
 const checkout=await realpath(f.root);
 const owner=running.find(record=>record.checkout===checkout);
 // The old Linux-only live-owner check also needs coverage on Linux CI.
 // Select Darwin in both the isolated registry owner and its stopping client.
 const darwin='data:text/javascript,Object.defineProperty(process,%22platform%22,{value:%22darwin%22})';
 const unconfirmed=f.launch(['--import',darwin,join(import.meta.dirname,'./fixtures/unconfirmed-preview.mjs')],process.execPath,{
  RER_SERVERS_DIR:join(f.registry,'unconfirmed-preview'),RER_SERVER_JOURNEY:'1',
 });
 assert.equal(await unconfirmed.done,0,unconfirmed.stderrText);
 const {readOwnedTree}=await import('../onboarding/process-tree.mjs');
 const tree=await readOwnedTree(restarted);
 assert.ok(tree.some(member=>member.pid===owner.runtimeProcess.pid));
 assert.ok(owner.runtimeProcess.pid>1);
 process.kill(owner.runtimeProcess.pid,'SIGSTOP');
 const failedStop=await f.run(['dev','--stop','--json'],4);
 assert.equal(events(failedStop).at(-1).ok,false);
 assert.equal(await restarted.done,4);
 assert.equal(events(restarted).at(-1).ok,false);

 // Another program on [::1] alone takes the saved port: a localhost URL could
 // reach it there. An explicit --port refuses by name; a plain dev moves this
 // run to a free port, serves it on both loopbacks and keeps the saved origin.
 // A host without an IPv6 loopback (a default container) holds 127.0.0.1 instead.
 const savedPort=Number(new URL(repeated.url).port);
 const stranger=createServer(socket=>socket.end('HTTP/1.1 200 OK\r\nContent-Length: 8\r\nConnection: close\r\n\r\nstranger'));
 const hold=host=>new Promise((resolve,reject)=>{stranger.once('error',reject);stranger.listen({host,port:savedPort,exclusive:true},()=>resolve(host));});
 const families=await hold('::1').then(()=>['127.0.0.1','::1'],error=>{if(!['EADDRNOTAVAIL','EAFNOSUPPORT'].includes(error.code))throw error;return hold('127.0.0.1').then(()=>['127.0.0.1']);});
 t.diagnostic(`stranger holds ${families.length===2?'[::1]':'127.0.0.1'}:${savedPort}`);
 try{
  const explicit=events(await f.run(['dev','--port',String(savedPort),'--foreground','--json'],4)).find(event=>event.event==='error');
  assert.equal(explicit?.code,'safety_refusal');
  assert.ok(explicit.message.includes(String(savedPort)),'the refusal names the port');
  // Through the detached launcher, as a plain ~/.local/bin/rer dev runs.
  const moving=events(await f.run(['dev','--detach','--json']));
  const movedReady=moving.find(event=>event.event==='ready');
  const movedPort=new URL(movedReady.url).port;
  assert.notEqual(movedPort,String(savedPort));
  assert.equal(moving.find(event=>event.event==='port')?.url,movedReady.url);
  for(const family of families)assert.equal((await hostStatus(`http://${family==='::1'?'[::1]':family}:${movedPort}/health`,`127.0.0.1:${movedPort}`)),200,`served on ${family}`);
  try { await checkWorkerReload(f.root, movedReady.url); }
  finally { await f.run(['dev','--stop']); }
  assert.deepEqual((await f.sql('SELECT value FROM local_upgrade ORDER BY rowid'))[0].results, [{ value: 'applied' }, { value: 'saved during dev' }]);
  // Setup itself moves a restored copy beside its running original to a free port, saves it and says so.
  const settled=events(await f.run(['setup','--non-interactive','--json'])).find(event=>event.event==='port');
  assert.notEqual(new URL(settled.origin).port,String(savedPort));
  assert.equal((await readFile(join(f.root,'.dev.vars'),'utf8')).match(/^AUTH_ORIGIN=(.*)$/m)[1],settled.origin);
 }finally{await new Promise(resolve=>stranger.close(resolve));}
 await f.run(['setup','--port',String(savedPort),'--non-interactive','--json']);
 assert.deepEqual(await readFile(join(f.root, '.dev.vars')), settings);
 // Setup moves a saved 127.0.0.1 checkout to localhost (a passkey needs a
 // domain name) as it moves a port: only the origin line changes, the data
 // stays, a plain dev serves there, and moving back restores every byte.
 const moved=events(await f.run(['setup','--host','localhost','--non-interactive','--json'])).find(event=>event.event==='port');
 assert.equal(moved?.origin,`http://localhost:${new URL(repeated.url).port}`);
 assert.equal(await readFile(settingsPath,'utf8'),settings.toString().replace(/^AUTH_ORIGIN=.*$/m,`AUTH_ORIGIN=${moved.origin}`));
 const onLocalhost=f.start(['dev','--foreground','--json']);
 assert.equal((await awaitReady(onLocalhost)).url,moved.origin);
 assert.deepEqual((await f.sql('SELECT value FROM saved_before_upgrade'))[0].results, [{ value: 'owner content' }]);
 await f.stop(onLocalhost);
 await f.run(['setup','--host','127.0.0.1','--non-interactive','--json']);
 assert.deepEqual(await readFile(settingsPath), settings);

 // Simulate a damaged installation with no active owner: ordinary writes
 // correctly refuse removing the last owner, so remove that guard in this fixture.
 await f.sql("DROP TRIGGER oa_preserve_last_owner_update; UPDATE oa_operators SET status='inactive' WHERE role='owner'");
 const missingOwner=events(await f.run(['dev','--foreground','--json'],3)).find(event=>event.event==='error')?.message;
 assert.match(missingOwner,/oa_operators active owner[^]*0[^]*at least one[^]*rer\.mjs['"]? setup\b/);
 assert.match(JSON.stringify(events(await f.run(['doctor','--json'],3)).at(-1)),/no active owner, although setup claimed one[^]*import --input BACKUP/);
 await f.sql("UPDATE oa_operators SET status='active' WHERE role='owner'");
 for(const [field,value,expected] of [['AUTH_LOCAL','false','true'],['SESSION_SECRET','','set']]){
  await writeFile(settingsPath,settings.toString().replace(new RegExp(`^${field}=.*$`,'m'),`${field}=${value}`),{mode:0o600});
  const diagnostic=events(await f.run(['preview','--foreground','--json'],3)).find(event=>event.event==='error')?.message;
  assert.ok(diagnostic.includes(field)&&diagnostic.includes(expected),diagnostic);
  assert.ok(!diagnostic.includes(/^SESSION_SECRET=(.*)$/m.exec(settings.toString())[1]),'secret value stays private');
 }
 await writeFile(settingsPath,settings,{mode:0o600});

 // A store that lost a table or its whole database is named by doctor and stops
 // setup and dev, which would otherwise go on with an empty one.
 const lostData=async(expected,commands=['setup','dev'])=>{
  const checked=events(await f.run(['doctor','--json'],3)).at(-1);
  assert.match(JSON.stringify(checked),expected);
  for(const command of commands){
   const refused=events(await f.run([command,...(command==='dev'?['--foreground']:[]),'--non-interactive','--json'],1)).find(event=>event.event==='error')?.message;
   assert.match(refused,expected);
   assert.match(refused,/Nothing was changed or created[^]*state-kept[^]*import --input BACKUP/);
  }
 };
 await f.sql('DROP TABLE history_0');
 await lostData(/has lost the table history_0/);
 assert.deepEqual((await f.sql("SELECT count(*) AS n FROM sqlite_master WHERE name='history_0'"))[0].results,[{n:0}],'the loss is not covered by an empty table');
 await f.sql('CREATE TABLE history_0(value TEXT)');
 const statePath=join(f.root,'.wrangler/state'),keptPath=join(f.root,'.wrangler/state-kept');
 await rename(statePath,keptPath);
 await lostData(/local database of this tool is gone/);
 const databases='v3/d1/miniflare-D1DatabaseObject';
 await mkdir(join(statePath,databases),{recursive:true});
 for(const name of await readdir(join(keptPath,databases)))await writeFile(join(statePath,databases,name),'');
 await lostData(/has lost all its tables/,['dev']);
 await rm(statePath,{recursive:true,force:true});await rename(keptPath,statePath);
 // A new installation key is never written over data only the old one opens.
 await f.sql(`INSERT INTO rer_dependency_keys(interface,private_key) VALUES('oidc-provider@1','{"version":1,"kid":"earlier-key","iv":"a","ciphertext":"b"}')`);
 const withoutKey=settings.toString().replace(/^INSTALLATION_KEY=.*\n/m,'');
 await writeFile(settingsPath,withoutKey,{mode:0o600});
 const keyRefusal=events(await f.run(['setup','--non-interactive','--json'],1)).find(event=>event.event==='error')?.message;
 assert.match(keyRefusal,/INSTALLATION_KEY is missing from \.dev\.vars[^]*the connection oidc-provider@1[^]*Nothing was changed or created[^]*from a copy of that file/);
 assert.equal(await readFile(settingsPath,'utf8'),withoutKey);
 await f.sql('DELETE FROM rer_dependency_keys');await writeFile(settingsPath,settings,{mode:0o600});

 await writeFile(join(f.root, 'migrations/core/9999_broken_upgrade.sql'), 'INSERT INTO missing_upgrade_table VALUES (1);\n');
 const failed = events(await f.run(['dev', '--foreground', '--json'], 1));
 assert.ok(!failed.some(event => event.event === 'ready'));
 const message = failed.find(event => event.event === 'error')?.message;
 assert.match(message, /missing_upgrade_table/);
 assert.match(message, /rer\.mjs['"]? setup\b/);
 await assert.rejects(fetch(ready.url + '/health'), 'failed migration never serves the app');
 assert.deepEqual((await f.sql("SELECT name FROM d1_migrations WHERE name='9999_broken_upgrade.sql'"))[0].results, []);

 // Setup consumes the same answers on continuation and keeps the actual
 // Wrangler failure even when the seed wraps the command in its installer.
 const failedSetup = events(await f.run(['setup', '--answers', companyAnswers, '--non-interactive', '--json'], 1));
 assert.ok(!failedSetup.some(event => event.event === 'setup-ready'));
 const failure = failedSetup.find(event => event.event === 'error');
 assert.equal(failure?.code, 'local_migration_failed');
 assert.equal(failure.step.migration, '9999_broken_upgrade.sql');
 assert.equal(failure.step.exitCode, 1);
 assert.match(failure.step.output.join('\n'), /missing_upgrade_table/);
 assert.ok(failure.step.continuation.includes(`--answers '${companyAnswers}' --non-interactive --json`));
 assert.match(failure.message, /\nSetup stopped at stage migrate:/);
 assert.deepEqual((await f.sql('SELECT value FROM saved_before_upgrade'))[0].results, [{ value: 'owner content' }]);

 // Restored local state with no saved .dev.vars (a take-update worktree): a
 // transient pre-bind workerd socket drop during Vite startup retries once
 // while keeping .wrangler/state; a persistent drop fails at stage start and
 // keeps local state, its own log and the exact resume command.
 await rm(join(f.root, 'migrations/core/9999_broken_upgrade.sql'));
 await rm(settingsPath);
 await rm(savedAnswersPath);
 const dropOnce = join(f.root, '..', 'drop-vite-once');
 const dropAlways = join(f.root, '..', 'drop-vite-always');
 const dropHook = `\nimport { existsSync as _e, unlinkSync as _u } from 'node:fs';\nif (process.env.RER_DEV_ORIGIN && (_e(${JSON.stringify(dropOnce)}) || _e(${JSON.stringify(dropAlways)}))) { if (_e(${JSON.stringify(dropOnce)})) _u(${JSON.stringify(dropOnce)}); const cause = Object.assign(new Error('other side closed'), { name: 'SocketError', code: 'UND_ERR_SOCKET' }); throw Object.assign(new TypeError('fetch failed'), { cause }); }\n`;
 await writeFile(config, configBytes + dropHook);
 try {
  await writeFile(dropOnce, '1');
  const recovered = events(await f.run(['setup', '--answers', companyAnswers, '--owner-email', 'migration-owner@example.test', '--non-interactive', '--json']));
  assert.ok(recovered.some(event => event.event === 'setup-ready'), 'setup recovers from one pre-bind workerd socket drop over restored state');
  const recoveredLog = await readFile(join(f.root, '.seed/installer', (await setupLogs()).at(-1)), 'utf8');
  assert.match(recoveredLog, /retrying startup with existing local state kept/);
  assert.deepEqual((await f.sql('SELECT value FROM saved_before_upgrade'))[0].results, [{ value: 'owner content' }]);

  const logsBeforeDrop = (await setupLogs()).length;
  await writeFile(dropAlways, '1');
  const startFailed = events(await f.run(['setup', '--answers', companyAnswers, '--owner-email', 'migration-owner@example.test', '--non-interactive', '--json'], 1));
  const startErr = startFailed.find(event => event.event === 'error')?.message;
  assert.match(startErr, /Existing local state in \.wrangler\/state was kept/);
  assert.match(startErr, /\nSetup stopped at stage start:/);
  assert.match(startErr, /This attempt's output: \.seed\/installer\/setup-\S+\.log/);
  assert.match(startErr, /resume with the same answers[^\n]*: cd [^\n]+? && [^\n]*rer\.mjs['"]? setup --answers /);
  assert.equal((await setupLogs()).length, logsBeforeDrop + 1, 'persistent start failure writes its own setup attempt log');
 } finally {
  await rm(dropOnce, { force: true });
  await rm(dropAlways, { force: true });
  await writeFile(config, configBytes);
 }

 // The build hides .dev.vars and links it back just before the start; on a
 // loaded Mac the watcher reports that seconds into Vite's startup, mid-request.
 // The same bytes never restart the starting server: setup starts once, no retry.
 const lateEvent = `import { normalizePath as _np } from 'vite';\nconst lateSettingsEvent = () => { let server, fired = false; return { name: 'late-settings-event', configureServer(value) { server = value; }, transform() { if (!fired && server && process.env.RER_DEV_ORIGIN && this.environment?.name === 'ssr') { fired = true; server.watcher.emit('change', _np(process.cwd() + '/.dev.vars')); } } }; };\n`;
 const withLateEvent = configBytes.replace('plugins: [seedIcons(),', 'plugins: [lateSettingsEvent(), seedIcons(),');
 assert.notEqual(withLateEvent, configBytes);
 await writeFile(config, lateEvent + withLateEvent);
 try {
  const lateStart = events(await f.run(['setup', '--answers', companyAnswers, '--owner-email', 'migration-owner@example.test', '--non-interactive', '--json']));
  assert.ok(lateStart.some(event => event.event === 'setup-ready'), 'a late unchanged .dev.vars event does not stop setup');
  assert.doesNotMatch(await readFile(join(f.root, '.seed/installer', (await setupLogs()).at(-1)), 'utf8'), /retrying startup|other side closed/);
 } finally { await writeFile(config, configBytes); }

 // A corrupt SQLite file in restored .wrangler/state is refused cleanly at
 // stage answers without moving or deleting the owner's local state.
 const corruptDb = join(f.root, '.wrangler/state/v3/d1/miniflare-D1DatabaseObject/corrupt-restored.sqlite');
 await writeFile(corruptDb, 'not a sqlite database');
 try {
  const corruptEvents = events(await f.run(['setup', '--answers', companyAnswers, '--owner-email', 'migration-owner@example.test', '--non-interactive', '--json'], 4));
  const corruptMsg = corruptEvents.find(event => event.event === 'error')?.message;
  assert.match(corruptMsg, /corrupt-restored\.sqlite/);
  assert.match(corruptMsg, /Existing local state in \.wrangler\/state was kept/);
  assert.match(corruptMsg, /\nSetup stopped at stage answers:/);
  assert.match(corruptMsg, /resume with the same answers[^\n]*: cd [^\n]+? && [^\n]*rer\.mjs['"]? setup --answers /);
  assert.equal(await readFile(corruptDb, 'utf8'), 'not a sqlite database', 'setup never silently moves or deletes restored state');
 } finally { await rm(corruptDb, { force: true }); }
 assert.deepEqual((await f.sql('SELECT value FROM saved_before_upgrade'))[0].results, [{ value: 'owner content' }]);
});
