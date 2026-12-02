import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { fixture, hostStatus } from './fixtures/reference.mjs';
import { devEntryBrowser } from './fixtures/dev-entry-browser.mjs';

const events = child => child.stdoutText.trim().split('\n').filter(Boolean).map(JSON.parse);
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
 manifest.fields.push({name:'WORKSPACE_TIMEZONE',label:'Time zone',kind:'text',default:'UTC'});
 await writeFile(join(f.root,'src/first-run.json'),JSON.stringify({opens:'online booking',takes:{offers:{label:'services'},hours:{label:'weekly hours',default:{mon:'09:00-17:00'}}}}));
 await writeFile(manifestPath,JSON.stringify(manifest));
 const declarationPath = join(f.root, 'deploy.json');
 const declaration = JSON.parse(await readFile(declarationPath, 'utf8'));
 declaration.r2 = [{ binding: 'FILES' }];
 await writeFile(declarationPath, JSON.stringify(declaration));
 // A hosted-only choice is refused by name before setup can save it.
 const answers=join(f.root,'hosted-mail-answers.json');
 // Settings the installer's setup does not declare (the relay sender's answer as given) are ignored and named once.
 await writeFile(answers,JSON.stringify({MAIL_PROVIDER:'none',TEXT_RELAY_URL:'https://relay.example.test/text',MAIL_SUBSCRIBE_SITE_KEY:'1x00000000000000000000AA'}),{mode:0o600});
 const refusedEvents=events(await f.run(['setup','--answers','hosted-mail-answers.json','--owner-email','migration-owner@example.test','--non-interactive','--json'],1));
 const refusedMail=refusedEvents.find(event=>event.event==='error')?.message;
 assert.match(refusedMail,/MAIL_PROVIDER[^]*none[^]*development/);
 assert.doesNotMatch(refusedMail,/undeclared|TEXT_RELAY_URL/);
 assert.deepEqual(refusedEvents.find(event=>event.code==='undeclared_setup_answer')?.names,['TEXT_RELAY_URL','MAIL_SUBSCRIBE_SITE_KEY']);
 const companyAnswers=join(f.root,'..','company-answers.json');
 await writeFile(companyAnswers,JSON.stringify({company:{name:'Thistlewood Physical Therapy',timeZone:'America/Denver',website:'thistlewood-physical-therapy.example',offers:[{name:'First visit',minutes:60}],people:[{name:'Marit Halvorsrud'}]}}),{mode:0o600});
 const setupReady = events(await f.run(['setup', '--answers', companyAnswers, '--owner-email', 'migration-owner@example.test', '--non-interactive', '--json'])).find(event => event.event === 'setup-ready');
 // The company reached the seed's declared field and its first-run file; what was not given is named as assumed.
 assert.equal(JSON.parse(await readFile(join(f.root,'.seed/installer/setup-answers.json'),'utf8')).WORKSPACE_TIMEZONE,'America/Denver');
 const firstRun=JSON.parse(await readFile(join(f.root,'src/first-run.json'),'utf8'));
 assert.deepEqual(firstRun.content.offers,[{name:'First visit',minutes:60}]);
 assert.deepEqual(firstRun.content.hours,{mon:'09:00-17:00'});
 assert.equal(firstRun.content.website,'https://thistlewood-physical-therapy.example');
 assert.ok(setupReady.company.applied.some(line=>line.includes('WORKSPACE_TIMEZONE')),JSON.stringify(setupReady.company));
 for(const key of ['locale','currency','hours'])assert.ok(setupReady.company.assumed.some(line=>line.includes(key)),JSON.stringify(setupReady.company));
 assert.deepEqual(setupReady.company.notTaken,['people']);
 assert.ok(setupReady?.neededForDeploy?.some(item => item.includes('CLOUDFLARE_API_TOKEN')), JSON.stringify(setupReady));
 assert.ok(setupReady.neededForDeploy.some(item => item.includes('MAIL_API_KEY (or RESEND_API_KEY)')), JSON.stringify(setupReady));
 const credentials = setupReady.neededForDeploy.find(item => item.includes('CLOUDFLARE_API_TOKEN'));
 for (const [resource, permission] of [['d1', 'D1: Edit'], ['r2', 'Workers R2 Storage: Edit'], ['kv', 'Workers KV Storage: Edit'], ['queues', 'Queues: Edit']]) {
  assert.equal(credentials.includes(permission), Boolean(declaration[resource]?.length), `setup token permissions follow the declared ${resource} resources`);
 }
 const setupLog = await readFile(join(f.root, '.seed/installer/install.log'), 'utf8');
 assert.ok((setupLog.match(/Migrations to be applied:/g) ?? []).length <= 1);
 assert.ok((setupLog.match(/│ name[^\n]*status/g) ?? []).length <= 1);
 const applied = setupLog.split('\n').find(line => line.startsWith('Applied local migrations:'));
 for (const name of history) assert.ok(applied?.includes(name), `setup names ${name}`);
 t.diagnostic(`setup history: ${history.length} synthetic migrations; 0 repeated tables; all applied names present`);
 // A checkout that already stored that choice is repaired by ordinary setup.
 const settingsPath=join(f.root,'.dev.vars');
 const originalSettings=await readFile(settingsPath,'utf8');
 await writeFile(settingsPath,originalSettings.replace('MAIL_PROVIDER=development','MAIL_PROVIDER=none'),{mode:0o600});
 const savedAnswersPath=join(f.root,'.seed/installer/setup-answers.json');
 const savedAnswers=JSON.parse(await readFile(savedAnswersPath,'utf8'));
 await writeFile(savedAnswersPath,JSON.stringify({...savedAnswers,MAIL_PROVIDER:'none'}),{mode:0o600});
 const rejectedMail=events(await f.run(['preview','--foreground','--json'],3)).find(event=>event.event==='error')?.message;
 assert.match(rejectedMail,/MAIL_PROVIDER[^]*none[^]*development[^]*rer\.mjs['"]? setup\b/);
 const setupStarted=performance.now();
 const setup=await f.run(['setup','--owner-email','migration-owner@example.test','--non-interactive']);
 const setupText=setup.stdoutText+setup.stderrText;
 assert.doesNotMatch(setupText,/dynamic import cannot be analyzed|VITE_CONFIG_NATIVE_IGNORE_WARNING|vite:import-analysis/);
 const setupCapture=await readFile(join(f.root,'.seed/installer/install.log'),'utf8');
 assert.match(setupCapture,/vite:import-analysis/,'source-import diagnostics remain in the redacted capture');
 assert.match(setupText,/Full output: \S*install\.log/);
 assert.match(setupText,/MAIL_PROVIDER[^]*development/);
 assert.equal(await readFile(settingsPath,'utf8'),originalSettings,'repeat setup repairs mail without changing the owner or secrets');
 await f.run(['setup','--non-interactive','--json']);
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
 await writeFile(config,configBytes+'\nawait new Promise(resolve=>setTimeout(resolve,70000));\n');
 let ready,upgradeCapture;
 const startupStarted=performance.now();
 const startup=f.start(['dev','--foreground','--json']);
 try{
  ready=await awaitReady(startup);
  assert.equal((await fetch(ready.url+'/health')).status,200);
  assert.match(startup.stderrText,/Still starting/,'startup reports progress before it becomes ready');
  t.diagnostic(`no-timeout managed rer dev: ${((performance.now()-startupStarted)/1000).toFixed(2)} s to real readiness`);
  upgradeCapture=await readFile(join(f.root,'.seed/installer/install.log'),'utf8');
 }finally{
  await f.stop(startup);
  await writeFile(adapter,adapterBytes);await writeFile(config,configBytes);
 }
 const serving=f.start(['dev','--foreground','--json']);
 ready = await awaitReady(serving);
 assert.ok(ready);
 assert.equal((await fetch(ready.url + '/health')).status, 200);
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
 await f.stop(restarted);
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
  await f.run(['dev','--stop']);
 }finally{await new Promise(resolve=>stranger.close(resolve));}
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
 await f.sql("UPDATE oa_operators SET status='active' WHERE role='owner'");
 for(const [field,value,expected] of [['AUTH_LOCAL','false','true'],['SESSION_SECRET','','set']]){
  await writeFile(settingsPath,settings.toString().replace(new RegExp(`^${field}=.*$`,'m'),`${field}=${value}`),{mode:0o600});
  const diagnostic=events(await f.run(['preview','--foreground','--json'],3)).find(event=>event.event==='error')?.message;
  assert.ok(diagnostic.includes(field)&&diagnostic.includes(expected),diagnostic);
  assert.ok(!diagnostic.includes(/^SESSION_SECRET=(.*)$/m.exec(settings.toString())[1]),'secret value stays private');
 }
 await writeFile(settingsPath,settings,{mode:0o600});

 await writeFile(join(f.root, 'migrations/core/9999_broken_upgrade.sql'), 'INSERT INTO missing_upgrade_table VALUES (1);\n');
 const failed = events(await f.run(['dev', '--foreground', '--json'], 1));
 assert.ok(!failed.some(event => event.event === 'ready'));
 const message = failed.find(event => event.event === 'error')?.message;
 assert.match(message, /missing_upgrade_table/);
 assert.match(message, /rer\.mjs['"]? setup\b/);
 await assert.rejects(fetch(ready.url + '/health'), 'failed migration never serves the app');
 assert.deepEqual((await f.sql("SELECT name FROM d1_migrations WHERE name='9999_broken_upgrade.sql'"))[0].results, []);
});
