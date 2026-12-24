import { checkFirstRestrictedClaim } from './fixtures/first-restricted-claim.mjs';
import { checkFirstAssetPublication } from './fixtures/first-asset-publication.mjs';
import { checkHookPreflight } from './fixtures/hook-preflight.mjs';
import { checkGrantReadback, checkPendingGrantRecovery } from './fixtures/domain-mail-custody.mjs';
import { checkDefaultDoor, checkLegacyDoor, checkChangedDoor } from './fixtures/default-import-door.mjs';
import { checkPinnedDomainMail } from './fixtures/pinned-domain-mail.mjs';
import { checkSelectedDeploy } from './fixtures/selected-deploy.mjs';
import { productionSender } from './fixtures/production-sender.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, readFile, access, chmod, mkdir, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { portabilityFixture } from './fixtures/portability.mjs';
import { deployProviderFixture } from './fixtures/deploy-provider.mjs';
import { applyCompany } from './company-setup.mjs';
import { withDefaults } from './company.mjs';

const giveOwner = seed => writeFile(join(seed.root, '.dev.vars'), 'OWNER_EMAIL=fixture-owner@example.test\n', { mode: 0o600 });

test('credentials-only deploy update uses declared live mail secrets with a valid declared sender', async t => {
 const f=await deployProviderFixture(t,{vars:{MAIL_PROVIDER:'sendgrid'},r2:[],d1:[{binding:'DB'}],secrets:[
  {binding:'MAIL_FROM',environment:'PRODUCT_MAIL_FROM',optional:true},
  {binding:'SENDGRID_API_KEY',environment:'PRODUCT_MAIL_KEY',optional:true},
 ]});
 const packagingPath=join(f.root,'rer-packaging.json');
 await writeFile(packagingPath,JSON.stringify({artifact:{specInputs:{
  publicVariables:{MAIL_FROM:productionSender},
  surfaces:{app:{path:'/workspace',signIn:{path:'/login',loginHint:false}}},
 }}}));
 let signInStatus = 200, localRedirect = false;
 const entryRequests = [];
 globalThis.fetch.mock.mockImplementation((input, init = {}) => {
  const url = new URL(input);
  assert.notEqual(url.origin, 'https://identity.example.test', 'the smoke stays on the deployed origin');
  if (url.hostname.endsWith('.workers.dev')) entryRequests.push(url.pathname);
  if (url.pathname === '/login') return new Response('Sign in', {status:signInStatus});
  if (url.pathname === '/workspace') {
   assert.equal(init.redirect, 'manual');
   assert.equal(init.credentials, 'omit');
   return Response.redirect(localRedirect ? new URL('/start',url) : 'https://identity.example.test/login');
  }
  if (url.pathname === '/start') return new Response(null, {status:503});
  return f.provider.fetch(input, init);
 });
 for(const name of ['PRODUCT_MAIL_FROM','PRODUCT_MAIL_KEY','MAIL_FROM','SENDGRID_API_KEY'])delete process.env[name];
 const output=[],progress=[];
 t.mock.method(process.stdout,'write',chunk=>{output.push(String(chunk));return true;});
 t.mock.method(process.stderr,'write',chunk=>{progress.push(String(chunk));return true;});
 const run=async()=>{output.length=0;progress.length=0;const code=await f.run('--env-file','deploy.env');return {code,events:output.join('').trim().split('\n').filter(Boolean).map(JSON.parse),progress:progress.join('')};};
 const envFile=join(f.root,'deploy.env'), custody=join(f.root,'.rer/deploy/production.secrets.env');
 const blockedValue='synthetic-file-credential';
 const {CLOUDFLARE_API_TOKEN:token,CLOUDFLARE_ACCOUNT_ID:account}=process.env;
 const refusesFile=async (file,location,key)=>{
  const calls=f.provider.state.calls.length;
  await writeFile(file,`# credentials\n\n${key}=${blockedValue}\n`,{mode:0o600});
  const result=await run();
  assert.equal(result.code,4);
  const message=result.events.find(event=>event.event==='error').message;
  assert.ok(message.includes(`${location}:3`) && message.includes(key));
  assert.ok(!message.includes(blockedValue));
  assert.equal(f.provider.state.calls.length,calls);
 };
 await refusesFile(envFile,'deploy.env','CLOUDFLARE_API_TOKEN');
 await refusesFile(envFile,'deploy.env','CLOUDFLARE_ACCOUNT_ID');
 delete process.env.CLOUDFLARE_API_TOKEN;
 try { await refusesFile(envFile,'deploy.env','CF_API_TOKEN'); }
 finally { process.env.CLOUDFLARE_API_TOKEN=token; }
 await writeFile(envFile,'');
 await mkdir(dirname(custody),{recursive:true});
 await refusesFile(custody,'.rer/deploy/production.secrets.env','CLOUDFLARE_API_TOKEN');
 await rm(custody);
 await writeFile(join(f.root,'deploy.env'),'',{mode:0o600});
 const missing=await run();assert.equal(missing.code,4,JSON.stringify(missing.events));
 assert.equal(f.provider.state.writes.length,0);
 const mail=`PRODUCT_MAIL_FROM=${productionSender}\nPRODUCT_MAIL_KEY=synthetic-mail-credential\n`;
 await writeFile(envFile,`CLOUDFLARE_ACCOUNT_ID=${account}\nCLOUDFLARE_API_TOKEN=${token}\n${mail}`);
 delete process.env.CLOUDFLARE_ACCOUNT_ID;delete process.env.CLOUDFLARE_API_TOKEN;
 try { const first=await run();assert.equal(first.code,0,JSON.stringify(first.events)); }
 finally { Object.assign(process.env,{CLOUDFLARE_ACCOUNT_ID:account,CLOUDFLARE_API_TOKEN:token}); }
 // The Worker carries the checkout's released version (package.json) beside its commit, for /health's version.
 const vars=Object.fromEntries(f.provider.state.settings.bindings.filter(row=>row.type==='plain_text').map(row=>[row.name,row.text]));
 assert.equal(vars.RER_DEPLOY_VERSION,'1.4.2');
 assert.equal(vars.RER_DEPLOY_SOURCE,execFileSync('git',['rev-parse','HEAD'],{cwd:f.root,encoding:'utf8'}).trim());
 let writes=f.provider.state.writes.length;
 // A given sender is no conflict with the packaging's public default. The Worker holds MAIL_FROM, so the deploy keeps it
 // and names the one change that replaces it.
 const other=productionSender.replace('@','+other@');
 await writeFile(join(f.root,'deploy.env'),`PRODUCT_MAIL_FROM=${other}\n`);
 const given=await run();
 assert.equal(given.code,0,JSON.stringify(given.events));
 const givenText=JSON.stringify(given.events)+given.progress;
 for(const line of ['keeps the MAIL_FROM it holds','--set-secret MAIL_FROM'])assert.ok(givenText.includes(line),givenText);
 assert.ok(!givenText.includes(other),'the environment-mapped value retains deploy secret redaction');
 // rer's own deploy uploads from deploy.json, so a Wrangler sender the release ships is one more default, never a
 // conflict with a given sender (a Business relay's). The MAIL_FROM this Worker holds still stays, as above.
 await writeFile(join(f.root,'deploy.env'),`PRODUCT_MAIL_FROM=${productionSender}\n`);
 await writeFile(join(f.root,'wrangler.jsonc'),JSON.stringify({vars:{MAIL_FROM:other}}));
 const wranglerDefault=await run();
 assert.equal(wranglerDefault.code,0,JSON.stringify(wranglerDefault.events));
 assert.ok(wranglerDefault.progress.includes('keeps the MAIL_FROM it holds'),wranglerDefault.progress);
 writes=f.provider.state.writes.length;
 // A template placeholder the seed's installer fills in is not a second sender.
 await writeFile(join(f.root,'wrangler.jsonc'),JSON.stringify({vars:{MAIL_FROM:'__MAIL_FROM__'}}));
 const placeholder=await run();
 assert.equal(placeholder.code,0,JSON.stringify(placeholder.events));
 assert.equal(f.provider.state.writes.length,writes);
 await rm(join(f.root,'wrangler.jsonc'));
 await writeFile(join(f.root,'deploy.env'),'');
 const update=await run();
 assert.equal(update.code,0,JSON.stringify(update.events));
 assert.equal(f.provider.state.writes.length,writes,'an unchanged deployment makes no provider writes');
 assert.ok(f.provider.state.calls.some(call=>call.path?.endsWith('/secrets')&&call.method==='GET'));
 // The record an upload without an answer leaves: the same deploy again finishes it.
 const recordPath=join(f.root,'.rer/deploy/production.json'), unanswered=JSON.parse(await readFile(recordPath,'utf8'));
 unanswered.pendingUpload={fingerprint:'0'.repeat(64),previous:unanswered.receipt.provider,domainMail:null};
 await writeFile(recordPath,JSON.stringify(unanswered));
 const finished=await run();
 assert.equal(finished.code,0,JSON.stringify(finished.events));
 assert.equal(JSON.parse(await readFile(recordPath,'utf8')).pendingUpload,undefined);
 writes=f.provider.state.writes.length;
 entryRequests.length = 0;
 signInStatus = 500;
 const broken = await run();
 assert.equal(broken.code,1,JSON.stringify({events:broken.events,requests:entryRequests}));
 assert.match(broken.events.find(event=>event.event==='error').message,/https:\/\/fixture-production\.fixture-account\.workers\.dev\/login.*HTTP 500/);
 assert.ok(entryRequests.indexOf('/health') < entryRequests.indexOf('/login') && entryRequests.includes('/health'));
 assert.equal(f.provider.state.writes.length,writes,'a failed check leaves the deployment in place');
 signInStatus = 200;
 localRedirect = true;
 const brokenRedirect = await run();
 assert.equal(brokenRedirect.code,1);
 assert.match(brokenRedirect.events.find(event=>event.event==='error').message,/\/start.*HTTP 503/);
 localRedirect = false;
 entryRequests.length = 0;
 assert.equal((await run()).code,0);
 assert.ok(entryRequests.includes('/login') && entryRequests.includes('/workspace'));
 // A supplied invalid replacement must not borrow the existing sender's approval.
 await writeFile(join(f.root,'deploy.env'),'PRODUCT_MAIL_FROM=invalid-sender\n');
 assert.equal((await run()).code,4);assert.equal(f.provider.state.writes.length,writes);
 await writeFile(join(f.root,'deploy.env'),'');
 const declarationPath=join(f.root,'deploy.json'),declaration=JSON.parse(await readFile(declarationPath,'utf8'));
 await rm(packagingPath);
 // No private file and no public sender: the MAIL_FROM and provider key the Worker holds are the mail, as a redeploy with the same Cloudflare credentials needs.
 const held=await run();
 assert.equal(held.code,0,JSON.stringify(held.events));
 assert.equal(entryRequests.at(-1), '/', 'a seed without browser paths is checked at its root');
 assert.equal(f.provider.state.writes.length,writes,'a held sender makes no provider writes');
 await writeFile(join(f.root,'deploy.env'),'PRODUCT_MAIL_FROM=invalid-sender\n');
 const invalid=await run();
 assert.equal(invalid.code,4,'a supplied invalid sender still refuses over a held one');
 // Three different faults, three different words, each naming the next command; a value that is no address is never echoed.
 const said=result=>result.events.find(event=>event.event==='error')?.message;
 assert.ok(said(invalid).includes('is not an address') && said(invalid).includes('--env-file deploy.env') && !said(invalid).includes('invalid-sender'),said(invalid));
 await writeFile(join(f.root,'deploy.env'),'PRODUCT_MAIL_FROM=you@example.com\n');
 assert.ok(said(await run()).includes('example.com, which is reserved'),'a fixture domain is named as one');
 await writeFile(join(f.root,'deploy.env'),`# mail\nexport PRODUCT_MAIL_FROM=${productionSender}\n`);
 const unparsed=said(await run());
 assert.ok(unparsed.includes('deploy.env:2 is not a NAME=VALUE line') && unparsed.includes('--env-file deploy.env') && !unparsed.includes(productionSender),unparsed);
 await writeFile(join(f.root,'deploy.env'),`PRODUCT_MAIL_FROM='${other}'\n`);
 assert.equal((await run()).code,0,'a single-quoted sender, as a shell file writes it, is the sender inside the quotes');
 // A secret change cannot bind a placeholder sender either: a later redeploy trusts what the Worker holds.
 await writeFile(join(f.root,'deploy.env'),'PRODUCT_MAIL_FROM=you@example.com\n');
 assert.equal(await f.run('--env-file','deploy.env','--set-secret','MAIL_FROM'),4,'--set-secret refuses a placeholder sender');
 assert.equal(f.provider.state.writes.length,writes);
 await writeFile(join(f.root,'deploy.env'),'');
 const bound=f.provider.state.secrets.slice();
 f.provider.state.secrets=bound.filter(secret=>secret.name!=='MAIL_FROM');
 assert.equal((await run()).code,4,'a Worker without MAIL_FROM still refuses');
 f.provider.state.secrets=bound.filter(secret=>secret.name!=='SENDGRID_API_KEY');
 assert.equal((await run()).code,4,'a Worker without the provider key still refuses');
 // A default of the seed's own names no provider: the one the Worker holds is kept, and without one the deploy still refuses.
 await writeFile(declarationPath,JSON.stringify({...declaration,vars:{MAIL_PROVIDER:'direct'},secrets:[...declaration.secrets,{binding:'MAIL_PROVIDER',environment:'PRODUCT_MAIL_PROVIDER',optional:true}]}));
 f.provider.state.secrets=bound;
 assert.match(said(await run()),/missing or invalid: MAIL_PROVIDER/,'a Worker without a provider still refuses');
 f.provider.state.secrets=[...bound,{name:'MAIL_PROVIDER',type:'secret_text'}];
 assert.ok(!said(await run())?.includes('sign-in is not configured'),'the provider the Worker holds is mail');
 f.provider.state.secrets=bound;
 await writeFile(declarationPath,JSON.stringify(declaration));
 declaration.secrets=declaration.secrets.filter(secret=>secret.binding!=='MAIL_FROM');
 await writeFile(declarationPath,JSON.stringify(declaration));
 assert.equal((await run()).code,4,'an undeclared live sender cannot satisfy the deployment contract');
 assert.equal(f.provider.state.writes.length,writes);

 // Deploy a mail.domain answer over the old sender. The same upload selects the new provider
 // and carries the restrictions exactly as given; no key for Cloudflare is supplied.
 const senders = [productionSender, other], recipients = ['owner@workspace.example', 'recorder@workspace.example'];
 const db = f.provider.state.databases[0].db;
 db.exec("CREATE TABLE oa_operators(id TEXT, role TEXT, status TEXT, email TEXT, created_at INTEGER); CREATE TABLE oa_bootstrap(claim_id TEXT)");
 db.prepare("INSERT INTO oa_operators VALUES('owner','owner','active',?,1)").run(recipients[0]);
 db.exec("INSERT INTO oa_bootstrap VALUES('owner')");
 const domain = {...declaration, vars:{MAIL_PROVIDER:'cloudflare', MAIL_FROM:senders[0]},
  send_email:[{name:'EMAIL', allowed_sender_addresses:senders, allowed_destination_addresses:recipients}]};
 await writeFile(declarationPath,JSON.stringify({...domain,vars:{...domain.vars, MAIL_FROM:'outside@workspace.example'}}));
 assert.match(said(await run()),/sender allowed by the EMAIL binding/);
 assert.equal(f.provider.state.writes.length,writes);
 await writeFile(declarationPath,JSON.stringify(declaration));
 const domainInput = binding => `MAIL_PROVIDER=cloudflare\nMAIL_FROM=${senders[0]}\nMAIL_SEND_EMAIL=${JSON.stringify(binding)}\n`;
 await writeFile(envFile,domainInput([{...domain.send_email[0], allowed_sender_addresses:[other]}]));
 assert.match(said(await run()),/sender allowed by the EMAIL binding/);
 assert.equal(f.provider.state.writes.length,writes);
 await writeFile(envFile,domainInput(domain.send_email));
 execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@example.test','-c','commit.gpgsign=false','commit','-qam','Use the deployment configuration without embedded mail settings'],{cwd:f.root});
 assert.ok(f.provider.state.secrets.some(secret=>secret.name==='MAIL_FROM'),'the relay-era Worker holds MAIL_FROM as a secret');
 const keyless=await run();
 assert.equal(keyless.code,0,JSON.stringify(keyless.events));
 assert.ok(!f.provider.state.secrets.some(secret=>['MAIL_FROM','MAIL_PROVIDER'].includes(secret.name)),'the held mail secrets are deleted, not kept beside the settings');
 const live=f.provider.state.settings.bindings;
 assert.deepEqual(live.find(binding=>binding.name==='EMAIL'),{type:'send_email', ...domain.send_email[0]});
 assert.deepEqual(live.find(binding=>binding.name==='MAIL_PROVIDER'),{type:'plain_text',name:'MAIL_PROVIDER',text:'cloudflare'});
 assert.deepEqual(live.find(binding=>binding.name==='MAIL_FROM'),{type:'plain_text',name:'MAIL_FROM',text:senders[0]});
 assert.ok(!live.some(binding=>binding.name==='MAIL_API_KEY'));
 await writeFile(declarationPath,JSON.stringify(domain));
 await writeFile(envFile,'');
 execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@example.test','-c','commit.gpgsign=false','commit','-qam','Keep an existing domain mail declaration'],{cwd:f.root});
 assert.equal((await run()).code,0,'an existing deploy.json mail.domain binding still works');
 const lastPlan = () => output.join('').trim().split('\n').map(JSON.parse).findLast(event => event.event === 'result').plan;
 await checkPinnedDomainMail(t, domain.send_email, senders[0], lastPlan);
 await t.test('first publication waits only for the uploaded Worker version to become readable', checkFirstAssetPublication);
 await t.test('an interrupted first restricted upload finishes its original owner claim', checkFirstRestrictedClaim);
 await t.test('a legacy first upload keeps its switch and independent health requires both reads', checkLegacyDoor);
 await t.test('a legacy first upload with no declared import switch needs an explicit recovery', t => checkLegacyDoor(t, {r2:[]}));
 await t.test('a grouped explicit switch change and reset keep health on the active version', checkChangedDoor);
 await t.test('credentials-only retry recovers the complete pending grant', checkPendingGrantRecovery);
 for (const operation of ['deploy','health']) {
  await t.test(operation + ' refuses conflicting EMAIL readbacks', t => checkGrantReadback(t, operation));
  for (const observed of ['missing','on']) await t.test(operation + ' requires serving import-off with readback ' + observed, t => checkGrantReadback(t, operation, observed));
  await t.test(operation + ' reads a public default import switch back from settings and the serving version', t => checkDefaultDoor(t, operation));
 }

});

// Public commands on the real exported seed. Deliberately dirty source stops a
// configured deployment before its build or any provider request.
test('rer deploy refuses missing production sign-in before building and accepts declared outbound settings', async t => {
 // production dry run names the Worker before refusing a missing take once content is supplied, and proceeds with no first-run content
 {
  const seed = await portabilityFixture(t, { generated: false });
  const firstRunPath = join(seed.root, 'src/first-run.json');
  await writeFile(firstRunPath, JSON.stringify({ takes: { website: {} }, content: { name: 'Example company' } }));
  const result = await seed.text(['deploy', '--dry-run'], 4);
  const output = result.stderr;
  assert.match(output, /Missing company\.website/);
  assert.match(output.trimStart(), /^Worker: /);
  await assert.rejects(access(join(seed.root, 'dist')), { code: 'ENOENT' });
  await writeFile(firstRunPath, JSON.stringify({ takes: { website: {} } }));
  const withoutContent = await seed.text(['deploy', '--dry-run']);
  assert.doesNotMatch(withoutContent.stdout + withoutContent.stderr, /Missing company\.website/);
 }
 // without content a first-run group is not refused; with content it needs a value even when an alternative declares a default
 {
  const seed = await portabilityFixture(t, { generated: false });
  await giveOwner(seed);
  const manifest = { takes: { website: {}, open: { default: false } }, requiresAny: [['website', 'open']] };
  const firstRunPath = join(seed.root, 'src/first-run.json');
  await writeFile(firstRunPath, JSON.stringify(manifest));
  assert.match((await seed.run(['deploy'], 4)).find(event => event.event === 'error').message, /Production sign-in is not configured/);
  await writeFile(firstRunPath, JSON.stringify({ ...manifest, content: {} }));
  const result = await seed.run(['deploy'], 4);
  assert.match(result.find(event => event.event === 'error').message, /requires at least one of company\.website, company\.open/);
  await writeFile(firstRunPath, JSON.stringify({ ...manifest, content: { open: false } }));
  const withDefault = await seed.run(['deploy'], 4);
  assert.match(withDefault.find(event => event.event === 'error').message, /Production sign-in is not configured/);
 }
 // first-run preflight distinguishes a company name from the setup placeholder
 {
  const seed = await portabilityFixture(t, { generated: false });
  await giveOwner(seed);
  const setupManifest = JSON.parse(await readFile(join(seed.root, 'rer-setup.json'), 'utf8'));
  const firstRunPath = join(seed.root, 'src/first-run.json');
  const title = setupManifest.title;
  const scenarios = [
   { label: 'entered name matching the seed title', given: { name: title }, name: {}, expected: title, allowed: true },
   { label: 'declared name default', given: {}, name: { default: 'Example company' }, expected: 'Example company', allowed: true },
   { label: 'assumed name', given: {}, name: {}, expected: title, allowed: false },
  ];
  for (const { label, given, name, expected, allowed } of scenarios) await t.test(label, async () => {
   await writeFile(firstRunPath, JSON.stringify({ takes: { website: {}, name }, requiresAny: [['website', 'name']] }));
   await applyCompany({ root: seed.root, setupManifest, company: { given, fieldApplied: [] } }, {}, { step() {} });
   const events = await seed.run(['deploy'], 4);
   assert.match(events.find(event => event.event === 'error').message,
    allowed ? /Production sign-in is not configured/ : /requires at least one of company\.website, company\.name/);
   const { content } = JSON.parse(await readFile(firstRunPath, 'utf8'));
   assert.equal(content.name, expected);
  });
  const brandingFile = join(seed.root, 'src/branding.json');
  const brandingBefore = await readFile(brandingFile, 'utf8');
  await t.test('branding name follows company.name only when the seed declares no name field and holds no explicit brand', async () => {
   await rm(firstRunPath, { force: true });
   const resetBranding = name => writeFile(brandingFile, JSON.stringify({ name, primaryColor: '#1d1c1a' }, null, 2) + '\n');
   await resetBranding(title);
   const applied = await applyCompany({ root: seed.root, setupManifest, company: { given: { name: 'Kestrel Bay Career Coaching' }, fieldApplied: [] } }, {}, { step() {} });
   assert.equal(JSON.parse(await readFile(brandingFile, 'utf8')).name, 'Kestrel Bay Career Coaching');
   assert.ok(applied.applied.includes('name "Kestrel Bay Career Coaching"'));
   // An already-set company brand name in src/branding.json is never overwritten.
   await resetBranding('Kestrel Bay Studio');
   const keptExplicit = await applyCompany({ root: seed.root, setupManifest, company: { given: { name: 'Kestrel Bay Career Coaching' }, fieldApplied: [] } }, {}, { step() {} });
   assert.equal(JSON.parse(await readFile(brandingFile, 'utf8')).name, 'Kestrel Bay Studio');
   assert.ok(!keptExplicit.applied.some(line => line.startsWith('name ')));
   // Seeds declaring APP_NAME or WORKSPACE_NAME keep their own name field answer.
   for (const fieldName of ['APP_NAME', 'WORKSPACE_NAME']) {
    await resetBranding(title);
    const withField = { ...setupManifest, fields: [...setupManifest.fields, { name: fieldName, label: 'Name', kind: 'text', default: title }] };
    const keptSeed = await applyCompany({ root: seed.root, setupManifest: withField, company: { given: { name: 'Kestrel Bay Career Coaching' }, fieldApplied: [] } }, { [fieldName]: 'Custom Name' }, { step() {} });
    assert.equal(JSON.parse(await readFile(brandingFile, 'utf8')).name, title);
    assert.ok(!keptSeed.applied.some(line => line.startsWith('name ')));
   }
   await writeFile(brandingFile, brandingBefore);
  });
  await t.test('default locale follows time zone and currency, keeping explicit locale and falling back to en-US', async () => {
   const cases = [
    [{ timeZone: 'Australia/Brisbane', currency: 'AUD' }, 'en-AU', 'AUD', 'from time zone Australia/Brisbane'],
    [{ timeZone: 'Australia/Sydney' }, 'en-AU', 'AUD', 'from time zone Australia/Sydney'],
    [{ timeZone: 'Australia/Queensland' }, 'en-AU', 'AUD', 'from time zone Australia/Queensland'],
    [{ currency: 'AUD' }, 'en-AU', 'AUD', 'from currency AUD'],
    [{ timeZone: 'UTC', currency: 'AUD' }, 'en-AU', 'AUD', 'from currency AUD'],
    [{ timeZone: 'Pacific/Auckland' }, 'en-NZ', 'NZD', 'from time zone Pacific/Auckland'],
    [{ currency: 'NZD' }, 'en-NZ', 'NZD', 'from currency NZD'],
    [{ timeZone: 'Europe/London' }, 'en-GB', 'GBP', 'from time zone Europe/London'],
    [{ currency: 'GBP' }, 'en-GB', 'GBP', 'from currency GBP'],
    [{ timeZone: 'America/Toronto' }, 'en-CA', 'CAD', 'from time zone America/Toronto'],
    [{ currency: 'CAD' }, 'en-CA', 'CAD', 'from currency CAD'],
    [{ timeZone: 'Europe/Berlin', currency: 'EUR' }, 'de-DE', 'EUR', 'from time zone Europe/Berlin'],
    [{ timeZone: 'Europe/Paris', currency: 'EUR' }, 'fr-FR', 'EUR', 'from time zone Europe/Paris'],
    [{ timeZone: 'Europe/Dublin', currency: 'EUR' }, 'en-IE', 'EUR', 'from time zone Europe/Dublin'],
    [{ timeZone: 'Europe/Amsterdam', currency: 'EUR' }, 'nl-NL', 'EUR', 'from time zone Europe/Amsterdam'],
    [{ timeZone: 'America/Denver', currency: 'USD' }, 'en-US', 'USD', 'from time zone America/Denver'],
    [{ timeZone: 'America/New_York' }, 'en-US', 'USD', 'from time zone America/New_York'],
    [{ currency: 'USD' }, 'en-US', 'USD', 'from currency USD'],
    [{ timeZone: 'UTC', currency: 'EUR' }, 'en-US', 'EUR', 'locale en-US'],
    [{}, 'en-US', 'USD', 'locale en-US'],
   ];
   for (const [given, expectedLocale, expectedCurrency, expectedReason] of cases) {
    const { company, assumed } = withDefaults(given);
    assert.equal(company.locale, expectedLocale, JSON.stringify(given));
    assert.equal(company.currency, expectedCurrency, JSON.stringify(given));
    assert.ok(assumed.some(line => line.includes(expectedReason)), `${JSON.stringify(given)} -> ${JSON.stringify(assumed)}`);
   }
   const explicit = withDefaults({ timeZone: 'Australia/Brisbane', currency: 'AUD', locale: 'en-GB' });
   assert.equal(explicit.company.locale, 'en-GB');
   assert.ok(!explicit.assumed.some(line => line.includes('locale')));
   await writeFile(firstRunPath, JSON.stringify({ takes: { offers: { label: 'services' } } }));
   await applyCompany({ root: seed.root, setupManifest, company: { given: { name: 'Cedar Reach Physiotherapy', timeZone: 'Australia/Brisbane', currency: 'AUD' }, fieldApplied: [] } }, {}, { step() {} });
   assert.equal(JSON.parse(await readFile(firstRunPath, 'utf8')).content.locale, 'en-AU');
   assert.equal(JSON.parse(await readFile(brandingFile, 'utf8')).locale, 'en-AU');
   await writeFile(brandingFile, brandingBefore);
   await rm(firstRunPath, { force: true });
  });
 }
 const seed = await portabilityFixture(t, { generated: false });
 await giveOwner(seed);
 const git = (...args) => execFileSync('git', ['-c','user.name=Fixture','-c','user.email=fixture@example.test','-c','commit.gpgsign=false',...args], {cwd:seed.root,stdio:'pipe'});
 git('init','-q');git('add','package.json');git('commit','-qm','fixture');
 await writeFile(join(seed.root,'package.json'),(await readFile(join(seed.root,'package.json'),'utf8'))+'\n');
 const error = events => events.find(event => event.event === 'error');
 await checkSelectedDeploy(seed);
 const demoBuild=spawnSync(process.execPath,['scripts/rer.mjs','build','--json'],{cwd:seed.root,env:{PATH:process.env.PATH,HOME:process.env.HOME,CI:'true',RER_NODE_AUTO:'0',RER_DEMO:'1'},encoding:'utf8',timeout:15000});
 assert.equal(demoBuild.status,4);
 assert.match(demoBuild.stdout,/local-only RER_DEMO/);
 const firstRunPath=join(seed.root,'src/first-run.json');
 const {title}=JSON.parse(await readFile(join(seed.root,'rer-setup.json'),'utf8'));
 const takes={
  projectName:{label:'first project product name'},
  website:{label:'first project website'},
  name:{label:'company name'},
  people:{label:'practitioners',optional:true},
  open:{default:false},
  note:{required:false},
  hours:{label:'weekly hours',default:{mon:'09:00-17:00'}},
  offers:{label:'services'},
 };
 const requiresAny=[['projectName','website','name']];
 const firstRun=(content,groups=requiresAny)=>writeFile(firstRunPath,JSON.stringify({takes,requiresAny:groups,content}));
 await firstRun({name:title,website:'  '});
 const missingFirstRun=error(await seed.run(['deploy'],4));
 assert.equal(missingFirstRun.code,'seed_defaults');
 assert.match(missingFirstRun.message,/requires at least one of company\.projectName .*company\.website .*company\.name/);
 assert.match(missingFirstRun.message,/Missing company\.offers \(services\) in src\/first-run\.json/);
 assert.doesNotMatch(missingFirstRun.message,/practitioners|weekly hours|company\.(open|note)/);
 await firstRun({name:title,website:'https://example.test'});
 const missingOffers=error(await seed.run(['deploy','--dry-run'],4));
 assert.equal(missingOffers.code,'seed_defaults');
 assert.match(missingOffers.message,/Missing company\.offers/);
 assert.doesNotMatch(missingOffers.message,/projectName|website|weekly hours|practitioners/);
 await firstRun({name:title,website:'https://example.test',offers:[{name:'First visit'}]});
 assert.match(error(await seed.run(['deploy'],4)).message,/Production sign-in is not configured/);
 await firstRun({name:'Example company',projectName:'Example project',offers:[{name:'First visit'}],hours:takes.hours.default},[['website','hours']]);
 assert.match(error(await seed.run(['deploy'],4)).message,/Production sign-in is not configured/);
 await firstRun({name:title,website:'https://example.test'},[['website','typo']]);
 assert.match(error(await seed.run(['deploy','--dry-run'],2)).message,/requiresAny.*distinct keys declared in takes/);
 const names = { projectName: takes.projectName, website: takes.website, name: takes.name };
 const legacy = content => writeFile(firstRunPath, JSON.stringify({ takes: names, content }));
 await legacy({ website: 'https://example.test' });
 // The same bare keys on a different seed remain independent requirements.
 const standalone = error(await seed.run(['deploy', '--dry-run'], 4));
 assert.match(standalone.message, /Missing company\.projectName/);
 assert.match(standalone.message, /Missing company\.name/);
 assert.doesNotMatch(standalone.message, /company\.website/);
 const seedPath = join(seed.root, 'seed.json');
 await writeFile(seedPath, JSON.stringify({ name: title, id: 'errors-workbench' }));
 await legacy({ name: title });
 for (const flags of [[], ['--dry-run']]) {
  const refused = error(await seed.run(['deploy', ...flags], 4));
  assert.equal(refused.code, 'seed_defaults');
  assert.match(refused.message, /requires at least one of company\.projectName .*company\.website .*company\.name/);
  assert.match(refused.message, /setup --answers/);
 }
 await legacy({ name: title, website: 'https://example.test' });
 const unconfigured=error(await seed.run(['deploy'],4)).message;
 assert.match(unconfigured,/Production sign-in is not configured/);
 assert.match(unconfigured,/MAIL_API_KEY/);
 // Removing both integrations does not erase an auth installation's contract.
 const manifestPath=join(seed.root,'rer-setup.json'),manifest=await readFile(manifestPath,'utf8');
 const declarationPath=join(seed.root,'deploy.json'),originalDeclaration=await readFile(declarationPath,'utf8');
 const noProviders=JSON.parse(manifest);delete noProviders.dependencies;
 await writeFile(manifestPath,JSON.stringify(noProviders));
 const noMail=JSON.parse(originalDeclaration);noMail.vars={AUTH_LOCAL:'false'};noMail.secrets=noMail.secrets.filter(item=>!item.binding.startsWith('MAIL_'));
 await writeFile(declarationPath,JSON.stringify(noMail));
 const missingMail=error(await seed.run(['deploy'],4)).message;
 for(const field of ['MAIL_PROVIDER','MAIL_FROM','MAIL_API_KEY'])assert.ok(missingMail.includes(field));
 await writeFile(manifestPath,manifest);await writeFile(declarationPath,originalDeclaration);
 await writeFile(join(seed.root,'production.env'),'MAIL_API_KEY=test-only-mail-credential\n',{mode:0o600});
 const configured=await seed.run(['deploy','--env-file','production.env'],4);
 assert.match(error(configured).message,/not committed/,'valid production mail gets past sign-in preflight');
 assert.ok(!JSON.stringify(configured).includes('test-only-mail-credential'));
 // A seed can declare the provider's native binding, or map an environment
 // credential into the shared MAIL_API_KEY binding. A given MAIL_API_KEY is bound
 // (Base's mail reads it for every provider) even where deploy.json does not list it.
 const sendgrid=JSON.parse(originalDeclaration);sendgrid.vars.MAIL_PROVIDER='sendgrid';
 sendgrid.secrets=sendgrid.secrets.filter(item=>item.binding!=='MAIL_API_KEY');
 sendgrid.secrets.push({binding:'SENDGRID_API_KEY',environment:'SEED_MAIL_TOKEN'});
 await writeFile(declarationPath,JSON.stringify(sendgrid));
 assert.match(error(await seed.run(['deploy','--env-file','production.env'],4)).message,/not committed/);
 await writeFile(join(seed.root,'production.env'),'',{mode:0o600});
 assert.match(error(await seed.run(['deploy','--env-file','production.env'],4)).message,/SENDGRID_API_KEY/);
 await writeFile(join(seed.root,'production.env'),'SEED_MAIL_TOKEN=test-only-sendgrid-credential\n',{mode:0o600});
 assert.match(error(await seed.run(['deploy','--env-file','production.env'],4)).message,/not committed/);
 sendgrid.secrets.at(-1).binding='MAIL_API_KEY';
 await writeFile(declarationPath,JSON.stringify(sendgrid));
 assert.match(error(await seed.run(['deploy','--env-file','production.env'],4)).message,/not committed/);
 sendgrid.vars.MAIL_PROVIDER='resend';sendgrid.secrets.at(-1).binding='SENDGRID_API_KEY';
 await writeFile(declarationPath,JSON.stringify(sendgrid));
 assert.match(error(await seed.run(['deploy','--env-file','production.env'],4)).message,/MAIL_API_KEY/,'another provider cannot borrow SendGrid credentials');
 await writeFile(join(seed.root,'production.env'),'MAIL_API_KEY=test-only-mail-credential\n',{mode:0o600});
 // The owner can select the RER relay at deploy time with its assigned URL.
 await writeFile(declarationPath,originalDeclaration);
 const relayInputs='MAIL_PROVIDER=rer\nMAIL_API_KEY=test-only-mail-credential\n';
 await writeFile(join(seed.root,'production.env'),relayInputs,{mode:0o600});
 assert.match(error(await seed.run(['deploy','--env-file','production.env'],4)).message,/MAIL_RELAY_URL/);
 await writeFile(join(seed.root,'production.env'),relayInputs+'MAIL_RELAY_URL=https://mail.example.test/api/managed-mail/send\n');
 assert.match(error(await seed.run(['deploy','--env-file','production.env'],4)).message,/not committed/);
 await writeFile(join(seed.root,'production.env'),'MAIL_API_KEY=test-only-mail-credential\n');
 // The exported owner's mapped deploy input must be reachable through the supplied grant.
 const domainOwner = 'owner@workspace.example', recorder = 'recorder@workspace.example';
 const scoped = JSON.parse(originalDeclaration);
 scoped.secrets.find(item => item.binding === 'OWNER_EMAIL').environment = 'COMPANY_OWNER';
 const scopedMail = async (destinations, owner = domainOwner) => {
  const binding = {name:'EMAIL', allowed_sender_addresses:[productionSender], ...(destinations && {allowed_destination_addresses:destinations})};
  await writeFile(join(seed.root,'domain.env'), `MAIL_PROVIDER=cloudflare\nMAIL_FROM=${productionSender}\nMAIL_SEND_EMAIL=${JSON.stringify([binding])}\nCOMPANY_OWNER=${owner}\n`, {mode:0o600});
  return error(await seed.run(['deploy','--env-file','domain.env'],4)).message;
 };
 await writeFile(declarationPath,JSON.stringify(scoped));
 assert.match(await scopedMail([recorder]), /allowed_destination_addresses.*OWNER_EMAIL/);
 assert.match(await scopedMail([recorder], ''), /allowed_destination_addresses.*OWNER_EMAIL/);
 assert.match(await scopedMail([recorder,domainOwner],domainOwner.toUpperCase()), /not committed/);
 assert.match(await scopedMail(undefined), /not committed/);
 scoped.vars.IDENTITY_PROVIDER = 'https://auth.example.test';
 await writeFile(declarationPath,JSON.stringify(scoped));
 assert.match(await scopedMail([recorder]), /link approval/, 'an issuer alone cannot replace owner mail');
 // An unapproved issuer alone cannot satisfy the sign-in preflight.
 const sso=JSON.parse(originalDeclaration);sso.vars={AUTH_LOCAL:'false',IDENTITY_PROVIDER:'https://auth.example.test'};
 sso.secrets=sso.secrets.filter(item=>!item.binding.startsWith('MAIL_'));
 await writeFile(declarationPath,JSON.stringify(sso));
 assert.match(error(await seed.run(['deploy'],4)).message,/link approval/);
 sso.vars.IDENTITY_PROVIDER='http://auth.example.test';
 await writeFile(declarationPath,JSON.stringify(sso));
 assert.match(error(await seed.run(['deploy'],4)).message,/Production sign-in is not configured/);
 await writeFile(declarationPath,originalDeclaration);
 await assert.rejects(access(join(seed.root,'dist')),{code:'ENOENT'});
 // Demo mode can never enter a production binding, even with valid mail.
 const declaration=JSON.parse(await readFile(join(seed.root,'deploy.json'),'utf8'));
 await writeFile(join(seed.root,'deploy.json'),JSON.stringify({...declaration,vars:{...declaration.vars,RER_DEMO:'1'}}));
 for(const flags of [[],['--dry-run']])assert.match(error(await seed.run(['deploy','--env-file','production.env',...flags],4)).message,/local-only key RER_DEMO/);
 await writeFile(join(seed.root,'deploy.json'),JSON.stringify(declaration));
 await rm(join(seed.root, '.dev.vars'));
 const postalManifest = JSON.parse(manifest);
 postalManifest.fields.push({ name: 'MAIL_PHYSICAL_ADDRESS', kind: 'text', label: 'Newsletter address', prefill: 'company-address' });
 await writeFile(manifestPath, JSON.stringify(postalManifest));
 await writeFile(declarationPath, JSON.stringify({
  ...declaration, secrets: [...declaration.secrets, { binding: 'MAIL_PHYSICAL_ADDRESS', environment: 'MAIL_PHYSICAL_ADDRESS' }],
 }));
 const legacyFirstRun = await readFile(firstRunPath, 'utf8');
 await firstRun({name:title,website:'https://example.test'});
 const originalFirstRun = await readFile(firstRunPath, 'utf8');
 const brandingPath = join(seed.root, 'src/branding.json');
 const originalBranding = await readFile(brandingPath, 'utf8');
 const answersFile = join(seed.root, 'answers.json');
 const answers = {
  OWNER_EMAIL: 'roster-owner@fernwharf.example',
  displayName: 'Quinn Harbourside',
  company: { name: 'Fernwharf Clinic', website: 'https://fernwharf.example', address: '311 Fernwharf Road', offers: [{ name: 'Intake visit' }] },
 };
 const args = ['deploy', '--dry-run', '--answers', 'answers.json'];
 await writeFile(answersFile, JSON.stringify({ ...answers, typo: 'never printed' }), { mode: 0o600 });
 assert.match(error(await seed.run(args, 2)).message, /Unknown answer fields: typo/);
 const forbidden = { SETUP_TOKEN: 'never-echo-this-token', MAIL_PHYSICAL_ADDRESS: 'Never echo this address' };
 await writeFile(answersFile, JSON.stringify({ ...answers, ...forbidden }));
 const rejectedSettings = error(await seed.run(args, 2));
 for (const [name, value] of Object.entries(forbidden)) {
  assert.ok(rejectedSettings.message.includes(name));
  assert.ok(!rejectedSettings.message.includes(value));
 }
 await writeFile(answersFile, JSON.stringify(answers));
 await chmod(answersFile, 0o644);
 assert.match(error(await seed.run(args, 4)).message, /owned regular private file/);
 await chmod(answersFile, 0o600);
 const envPath = join(seed.root, 'answers-deploy.env');
 const deployArgs = [...args, '--env-file', 'answers-deploy.env'];
 const mailInput = 'MAIL_API_KEY=test-only-answers-mail-credential\n';
 const differentOwner = 'other-roster-owner@fernwharf.example';
 await writeFile(envPath, `${mailInput}OWNER_EMAIL=${differentOwner}\n`, { mode: 0o600 });
 const conflict = error(await seed.run(deployArgs, 2));
 assert.ok(conflict.message.includes('OWNER_EMAIL'));
 assert.ok(!conflict.message.includes(differentOwner) && !conflict.message.includes(answers.OWNER_EMAIL));
 const otherAddress = 'Other postal address';
 await writeFile(envPath, `${mailInput}MAIL_PHYSICAL_ADDRESS=${otherAddress}\n`);
 const postalConflict = error(await seed.run(deployArgs, 2));
 assert.ok(postalConflict.message.includes('company.address') && postalConflict.message.includes('MAIL_PHYSICAL_ADDRESS'));
 assert.ok(!postalConflict.message.includes(otherAddress) && !postalConflict.message.includes(answers.company.address));
 await writeFile(envPath, mailInput);
 const deployment = await seed.run(deployArgs);
 const accepted = deployment.find(event => event.event === 'deploy-answers');
 assert.deepEqual(accepted.names, ['OWNER_EMAIL', 'displayName', 'company.name', 'company.website', 'company.address', 'company.offers']);
 const dryPlan = deployment.find(event => event.event === 'result');
 assert.equal(dryPlan.providerChecked, false);
 assert.ok(!dryPlan.neededForRealDeploy.some(item => /OWNER_EMAIL|MAIL_PHYSICAL_ADDRESS/.test(item)));
 // The plan names the required secrets rer supplies itself, so no one puts them in --env-file; the mail key stays the person's.
 const source = Object.fromEntries(dryPlan.plan.secrets.map(item => [item.binding, item.suppliedByRer?.source]));
 assert.deepEqual([source.OWNER_EMAIL, source.SESSION_SECRET, source.INSTALLATION_KEY, source.SETUP_TOKEN, source.MAIL_API_KEY], ['setup-answers', 'generated-kept', 'generated-kept', 'generated-once', undefined]);
 assert.match(dryPlan.plan.secretsNote, /do not put these in --env-file/);
 for (const value of [answers.OWNER_EMAIL, answers.displayName, answers.company.name, answers.company.website, answers.company.address, answers.company.offers[0].name])
  assert.ok(!JSON.stringify(deployment).includes(value));
 // The mail choices and the mail key the form lists are taken from the same file, and the key stays out of the output.
 const mailKey = 'test-only-answered-mail-credential';
 const mailField = { name: 'MAIL_PROVIDER', kind: 'select', label: 'Mail provider', default: 'development', options: ['development', 'sendgrid'].map(value => ({ value, label: value })) };
 await writeFile(manifestPath, JSON.stringify({ ...postalManifest, fields: [...postalManifest.fields, mailField,
  { name: 'MAIL_API_KEY', kind: 'secret', label: 'Mail key', required: false, input: 'entered', ownerVisible: true }] }));
 await writeFile(answersFile, JSON.stringify({ ...answers, MAIL_PROVIDER: 'sendgrid', MAIL_API_KEY: mailKey }));
 const answeredMail = await seed.run(args);
 const mailPlan = answeredMail.find(event => event.event === 'result');
 assert.equal(mailPlan.plan.secrets.find(item => item.binding === 'MAIL_API_KEY').suppliedByRer.source, 'setup-answers');
 assert.ok(!JSON.stringify(answeredMail).includes(mailKey));
 await writeFile(answersFile, JSON.stringify({ ...answers, MAIL_PROVIDER: 'sendgrid' }));
 assert.ok((await seed.run(args)).find(event => event.event === 'result').neededForRealDeploy.some(item => item.includes('SENDGRID_API_KEY')));
 assert.equal(await readFile(firstRunPath, 'utf8'), originalFirstRun);
 assert.equal(await readFile(brandingPath, 'utf8'), originalBranding);
 await assert.rejects(access(join(seed.root, '.dev.vars')), { code: 'ENOENT' });
 await assert.rejects(access(join(seed.root, '.seed/installer/setup-answers.json')), { code: 'ENOENT' });
 await writeFile(firstRunPath, legacyFirstRun);
 await writeFile(manifestPath, manifest);
 await writeFile(declarationPath, JSON.stringify(declaration));
 // With the owner identified, local validation needs no credentials and leaves target checks for deploy.
 const result=await seed.text(['deploy','--dry-run','--owner-name','Maya Chen']);const dry=result.stdout+result.stderr;
 assert.doesNotMatch(dry, /--allow-seed-defaults/, 'website alone satisfies Spool’s first-project requirement');
 await rm(seedPath);
 await rm(firstRunPath);
 assert.match(dry,/no credentials were needed/);assert.match(dry,/remote readiness were not checked/);
 // Without setup answers the owner's email is still the person's to give; the generated secrets are rer's.
 assert.match(dry,/Secret inputs: 2 required \(OWNER_EMAIL, MAIL_API_KEY\)/);
 assert.match(dry,/Supplied by rer, so do not put these in --env-file:\n\s+SESSION_SECRET, INSTALLATION_KEY \(generated once, kept in \.rer\/deploy\/production\.secrets\.env\)\n\s+SETUP_TOKEN \(generated fresh/);
 // The dry run builds the working tree; it names the uncommitted file a real deploy stops on.
 assert.match(dry,/^.*committed code only.*$/m);assert.ok(dry.match(/^.*committed code only.*$/m)[0].includes('package.json'),dry);
 const needed=dry.slice(dry.indexOf('Needed for a real deploy'));
 for(const name of ['CLOUDFLARE_ACCOUNT_ID','OWNER_EMAIL','MAIL_API_KEY','https://dash.cloudflare.com/profile/api-tokens','Workers Scripts: Edit','D1: Edit','Queues: Edit'])assert.ok(needed.includes(name),dry);
 // MAIL_API_KEY is the declared credential for resend: the list also names the provider's own key, and no other provider's.
 assert.ok(needed.includes('production sign-in mail: ') && needed.includes('MAIL_API_KEY (or RESEND_API_KEY)'),dry);
 assert.ok(!needed.includes('SENDGRID_API_KEY'),dry);
 for(const [provider,key] of [['sendgrid','MAIL_API_KEY (or SENDGRID_API_KEY)'],['cloudflare','MAIL_API_KEY']]){
  await writeFile(join(seed.root,'deploy.json'),JSON.stringify({...declaration,vars:{...declaration.vars,MAIL_PROVIDER:provider}}));
  const result=await seed.text(['deploy','--dry-run','--owner-name','Maya Chen']);const text=result.stdout+result.stderr,other=text.slice(text.indexOf('Needed for a real deploy'));
  assert.ok(other.includes(key),other);
  assert.equal(other.includes('(or '),provider==='sendgrid','a provider with no key of its own names only MAIL_API_KEY: '+other);
 }
 await writeFile(join(seed.root,'deploy.json'),JSON.stringify(declaration));
 // Without Cloudflare values a real deploy says where to get them: the token
 // page and the permissions this declaration needs, or the project's own guide.
 git('checkout','package.json');
 await giveOwner(seed);
 const noAccount=(await seed.text(['deploy','--owner-name','Maya Chen','--env-file','production.env'],3)).stderr;
 assert.match(noAccount,/CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required/);
 for(const text of ['https://dash.cloudflare.com/profile/api-tokens','Workers Scripts: Edit','D1: Edit','Queues: Edit'])assert.ok(noAccount.includes(text),noAccount);
 const brandedManifest = JSON.parse(manifest);
 brandedManifest.fields.push({ name: 'APP_NAME', label: 'Company name', kind: 'text', default: brandedManifest.title });
 await writeFile(manifestPath, JSON.stringify(brandedManifest));
 const brandPath = join(seed.root, 'production.env.brand.json');
 const brandArgs = ['deploy', '--owner-name', 'Maya Chen', '--env-file', 'production.env'];
 const defaultsWarning = events => events.find(event => event.event === 'warning' && event.code === 'seed_defaults');
 const withoutBrand = await seed.run(brandArgs, 3);
 assert.ok(defaultsWarning(withoutBrand).names.includes('APP_NAME'));
 assert.match(error(withoutBrand).message, /CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required/);
 const pair = await seed.run(['deploy', '--environment', 'production', '--pair'], 1);
 assert.equal(defaultsWarning(pair), undefined);
 assert.equal(error(pair).environment, 'production', 'pairing still requires the existing deployment');
 await writeFile(brandPath, JSON.stringify({ name: brandedManifest.title }));
 const seedBrand = await seed.run(brandArgs, 3);
 assert.match(defaultsWarning(seedBrand).message, /production\.env\.brand\.json/);
 assert.match(error(seedBrand).message, /CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required/);
 await writeFile(brandPath, JSON.stringify({ name: 'Harbour Records', logoUrl: 'javascript:alert(1)' }));
 assert.match(error(await seed.run(brandArgs, 2)).message, /logoUrl/);
 await writeFile(brandPath, JSON.stringify({ name: 'Harbour Records' }));
 const companyBrand = await seed.run(brandArgs, 3);
 assert.equal(defaultsWarning(companyBrand), undefined);
 assert.match(error(companyBrand).message, /CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required/);
 // A company time zone the deploy sends from its --env-file is not the seed's default.
 brandedManifest.fields.push({ name: 'WORKSPACE_TIMEZONE', label: 'Workspace timezone', kind: 'text', default: 'UTC' });
 await writeFile(manifestPath, JSON.stringify(brandedManifest));
 await writeFile(join(seed.root, 'deploy.json'), JSON.stringify({ ...declaration, secrets: [...declaration.secrets, { binding: 'WORKSPACE_TIMEZONE', environment: 'WORKSPACE_TIMEZONE' }] }));
 assert.deepEqual(defaultsWarning(await seed.run(brandArgs, 3)).names, ['WORKSPACE_TIMEZONE']);
 await writeFile(join(seed.root, 'production.env'), 'MAIL_API_KEY=test-only-mail-credential\nWORKSPACE_TIMEZONE=Australia/Brisbane\n', { mode: 0o600 });
 assert.equal(defaultsWarning(await seed.run(brandArgs, 3)), undefined);
 await writeFile(join(seed.root, 'production.env'), 'MAIL_API_KEY=test-only-mail-credential\n', { mode: 0o600 });
 await writeFile(join(seed.root, 'deploy.json'), JSON.stringify(declaration));
 await rm(brandPath);
 await writeFile(manifestPath, manifest);
 const guide='https://guide.example.test/docs/operations#what-you-need-first';
 await writeFile(join(seed.root,'deploy.json'),JSON.stringify({...declaration,deployGuide:guide}));
 const guided=(await seed.text(['deploy','--owner-name','Maya Chen','--env-file','production.env'],3)).stderr;
 assert.ok(guided.includes(guide),guided);
 const guidedResult=await seed.text(['deploy','--dry-run','--owner-name','Maya Chen']);const guidedDry=guidedResult.stdout+guidedResult.stderr;
 assert.match(guidedDry,new RegExp(`production sign-in mail: MAIL_API_KEY \\(or RESEND_API_KEY\\).* \\(see ${guide.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}\\)`),guidedDry);
 assert.doesNotMatch(guided,/profile\/api-tokens/);
 await writeFile(join(seed.root,'deploy.json'),JSON.stringify({...declaration,deployGuide:'http://guide.example.test'}));
 assert.match(error(await seed.run(['deploy','--dry-run'],2)).message,/deployGuide must be an https URL/);
});

test('rer deploy checks deferred mail and honors the custom hook’s selected offline inputs', async t => {
 const seed = await portabilityFixture(t, { generated: false });
 await giveOwner(seed);
 // A real product adapter may wrap the shared deploy hook to resolve its own
 // declaration later. The public command must validate its source inputs first.
 const descriptorPath = join(seed.root, 'OPERATIONS.json');
 const descriptor = JSON.parse(await readFile(descriptorPath, 'utf8'));
 const seedAdapter = descriptor.seedContract.adapter;
 await writeFile(join(seed.root, 'product-adapter.mjs'), `import {commandAdapter as seed} from './${seedAdapter}';
export const commandAdapter = {...seed, deploy: context => seed.deploy(context)};\n`);
 descriptor.seedContract.adapter = 'product-adapter.mjs';
 await writeFile(descriptorPath, JSON.stringify(descriptor));
 const declarationPath = join(seed.root, 'deploy.json');
 const declaration = JSON.parse(await readFile(declarationPath, 'utf8'));
 declaration.vars = { AUTH_LOCAL: 'false', MAIL_PROVIDER: 'later' };
 declaration.secrets = declaration.secrets.filter(item => !item.binding.startsWith('MAIL_'));
 await writeFile(declarationPath, JSON.stringify(declaration));
 const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd: seed.root, stdio: 'pipe' });
 git('init', '-q'); git('add', 'package.json'); git('commit', '-qm', 'fixture');
 await writeFile(join(seed.root, 'package.json'), (await readFile(join(seed.root, 'package.json'), 'utf8')) + '\n');
 const error = async values => {
  await writeFile(join(seed.root, 'production.env'), values, { mode: 0o600 });
  const events = await seed.run(['deploy', '--env-file', 'production.env'], 4);
  assert.ok(!JSON.stringify(events).includes('test-only-provider-credential'));
  return events.find(event => event.event === 'error').message;
 };
 const spec = { publicVariableNames: ['MAIL_PROVIDER', 'MAIL_FROM'], secretNames: ['AUTH_SECRET', 'SETUP_TOKEN'], optionalSecretNames: ['SENDGRID_API_KEY', 'RESEND_API_KEY'] };
 for (const [path, wrap] of [
  ['rer-packaging.json', spec => ({ artifact: { specInputs: spec } })],
  ['packaging.json', spec => ({ artifact: { specInputs: spec } })],
  ['scripts/delivery/base/packaging.json', spec => ({ artifact: { specInputs: spec } })],
  ['management/integration/deployment-spec.json', spec => spec],
 ]) {
  await mkdir(dirname(join(seed.root, path)), { recursive: true });
  await writeFile(join(seed.root, path), JSON.stringify(wrap(spec)));
  const missing = await error('');
  for (const name of ['MAIL_FROM', 'SENDGRID_API_KEY', 'RESEND_API_KEY']) assert.ok(missing.includes(name), missing);
  for (const key of ['SENDGRID_API_KEY', 'RESEND_API_KEY']) {
   assert.match(await error(`${key}=test-only-provider-credential\nMAIL_FROM=${productionSender}\n`), /not committed/, `${path}: declared native provider passes preflight`);
  }
  await rm(join(seed.root, path));
 }
 const packagingPath = join(seed.root, 'rer-packaging.json');
 await writeFile(packagingPath, JSON.stringify({ artifact: { specInputs: spec } }));
 assert.match(await error('SENDGRID_API_KEY=test-only-provider-credential\n'), /MAIL_FROM/);
 // The documented display-name sender passes like a bare address, quoted or not; an invalid one names the accepted forms.
 for (const from of [`Your Business <${productionSender}>`, `"Your Business <${productionSender}>"`]) assert.match(await error(`MAIL_FROM=${from}\nRESEND_API_KEY=test-only-provider-credential\n`), /not committed/, from);
 const invalidSender = await error(`MAIL_FROM=Your Business ${productionSender}\nRESEND_API_KEY=test-only-provider-credential\n`);
 assert.ok(invalidSender.includes('is not an address') && invalidSender.includes('bare address (name@domain) or Display Name <name@domain>') && !invalidSender.includes('Your Business'), invalidSender);
 assert.match(invalidSender, /Set MAIL_FROM in your environment or owned 0600 --env-file, then run .*\brer\.mjs deploy\b.*--env-file\b/, invalidSender);
 assert.match(await error(`MAIL_FROM=${productionSender}\nMAIL_PROVIDER=resend\nSENDGRID_API_KEY=test-only-provider-credential\n`), /RESEND_API_KEY/, 'explicit provider cannot borrow another provider key');
 assert.match(await error(`MAIL_FROM=${productionSender}\nMAIL_API_KEY=test-only-provider-credential\n`), /SENDGRID_API_KEY.*RESEND_API_KEY/, 'an ambiguous shared key does not resolve a deferred native provider');
 spec.optionalSecretNames = ['RESEND_API_KEY'];
 await writeFile(packagingPath, JSON.stringify({ artifact: { specInputs: spec } }));
 assert.match(await error(`MAIL_FROM=${productionSender}\nSENDGRID_API_KEY=test-only-provider-credential\n`), /RESEND_API_KEY/, 'undeclared ambient provider key does not count');
 spec.publicVariableNames = ['MAIL_PROVIDER'];
 await writeFile(packagingPath, JSON.stringify({ artifact: { specInputs: spec } }));
 assert.match(await error(`MAIL_FROM=${productionSender}\nRESEND_API_KEY=test-only-provider-credential\n`), /MAIL_FROM/, 'undeclared ambient sender does not count');
 // Fixed deployment-spec variables and the adapter's own deployment binding
 // are source declarations too; a mapped root secret keeps its environment name.
 await writeFile(packagingPath, JSON.stringify({ artifact: { specInputs: { publicVariables: { MAIL_PROVIDER: 'resend', MAIL_FROM: productionSender }, optionalSecretNames: ['RESEND_API_KEY'] } } }));
 assert.match(await error('RESEND_API_KEY=test-only-provider-credential\n'), /not committed/);
 await rm(packagingPath);
 declaration.vars.MAIL_FROM = productionSender;
 declaration.secrets.push({ binding: 'SENDGRID_API_KEY', environment: 'PRODUCT_MAIL_TOKEN' });
 await writeFile(declarationPath, JSON.stringify(declaration));
 assert.match(await error('PRODUCT_MAIL_TOKEN=test-only-provider-credential\n'), /not committed/);
 assert.match(await error('SENDGRID_API_KEY=test-only-provider-credential\n'), /SENDGRID_API_KEY/, 'native key cannot bypass the declared environment mapping');
 // The wrapper takes no --answers: the refusal names what does the same work here.
 await writeFile(join(seed.root, 'answers.json'), JSON.stringify({ OWNER_EMAIL: 'owner@fernwharf.example' }), { mode: 0o600 });
 const answered = (await seed.run(['deploy', '--dry-run', '--answers', 'answers.json'], 4)).find(event => event.event === 'error').message;
 assert.match(answered, /does not accept --answers\..*src\/branding\.json.*--env-file FILE.*Nothing was built/);
 await rm(join(seed.root, 'answers.json'));
 await assert.rejects(access(join(seed.root, 'dist')), { code: 'ENOENT' });
 await checkHookPreflight(seed, seedAdapter);
});

test('rer deploy accepts an explicit MAIL_PROVIDER=none only for a seed that declares a sign-in without mail', async t => {
 const seed = await portabilityFixture(t, { generated: false });
 await giveOwner(seed);
 const descriptorPath = join(seed.root, 'OPERATIONS.json');
 const descriptor = JSON.parse(await readFile(descriptorPath, 'utf8'));
 const original = descriptor.seedContract.adapter;
 const wrap = signIn => writeFile(join(seed.root, 'product-adapter.mjs'), `import {commandAdapter as seed} from './${original}';
export const commandAdapter = {...seed${signIn ? `, mailOffSignIn: ${JSON.stringify(signIn)}` : ''}};\n`);
 descriptor.seedContract.adapter = 'product-adapter.mjs';
 await writeFile(descriptorPath, JSON.stringify(descriptor));
 const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd: seed.root, stdio: 'pipe' });
 git('init', '-q'); git('add', 'package.json'); git('commit', '-qm', 'fixture');
 await writeFile(join(seed.root, 'package.json'), (await readFile(join(seed.root, 'package.json'), 'utf8')) + '\n');
 const env = values => writeFile(join(seed.root, 'production.env'), values, { mode: 0o600 });
 const refusal = async (args = []) => seed.run(['deploy', '--env-file', 'production.env', ...args], 4).then(events => events.find(event => event.event === 'error').message);
 const signIn = 'node scripts/signin.mjs';
 // A seed that declares no mail-less sign-in, or a deploy that does not say `none`, refuses exactly as before.
 await wrap(); await env('MAIL_PROVIDER=none\n');
 assert.match(await refusal(), /Production sign-in is not configured/);
 await wrap(signIn);
 for (const values of ['', 'MAIL_PROVIDER=later\n', 'MAIL_PROVIDER=direct\n']) { await env(values); assert.match(await refusal(), /Production sign-in is not configured/, values || 'a missing MAIL_PROVIDER'); }
 // An explicit none passes the sign-in preflight with no mail input at all.
 await env('MAIL_PROVIDER=none\n');
 assert.match(await refusal(), /not committed/);
 const dry = await seed.text(['deploy', '--dry-run', '--env-file', 'production.env', '--owner-name', 'Maya Chen']);
 const text = dry.stdout + dry.stderr;
 assert.match(text, /Outbound email is off/); assert.ok(text.includes(signIn), text);
 assert.doesNotMatch(text, /production sign-in mail/);
 await wrap('rer signin');
 const supplied = await seed.text(['deploy', '--dry-run', '--env-file', 'production.env', '--owner-name', 'Maya Chen']);
 assert.match(supplied.stdout + supplied.stderr, /\brer\.mjs signin\b/, 'adapter-provided rer commands use the source launcher that ran this deploy');
 // It cannot be combined with anything that binds a way to send.
 await env('MAIL_PROVIDER=none\nMAIL_API_KEY=test-only-mail-credential\n');
 const conflict = await refusal();
 assert.match(conflict, /MAIL_PROVIDER=none/); assert.match(conflict, /MAIL_API_KEY/); assert.ok(!conflict.includes('test-only-mail-credential'));
 // A MAIL_PROVIDER that resolves blank, by default or supplied, is what the deploy would bind: a Worker with no sender.
 // It is refused even with a declared provider, a valid sender and a key; an explicit provider still passes.
 const declarationPath = join(seed.root, 'deploy.json'), declaration = JSON.parse(await readFile(declarationPath, 'utf8'));
 await writeFile(declarationPath, JSON.stringify({ ...declaration, vars: { ...declaration.vars, MAIL_PROVIDER: '' } }));
 await writeFile(join(seed.root, 'rer-packaging.json'), JSON.stringify({ artifact: { specInputs: { mail: { providers: ['resend'] } } } }));
 const mail = `MAIL_FROM=${productionSender}\nMAIL_API_KEY=test-only-mail-credential\n`;
 for (const values of [mail, `MAIL_PROVIDER=\n${mail}`]) {
  await env(values);
  const blank = await refusal();
  assert.match(blank, /MAIL_PROVIDER resolves to a blank value/); assert.match(blank, /resend, sendgrid, cloudflare or rer, or none/);
  assert.ok(!blank.includes('test-only-mail-credential'));
 }
 await env(`MAIL_PROVIDER=resend\n${mail}`);
 assert.match(await refusal(), /not committed/);
});
