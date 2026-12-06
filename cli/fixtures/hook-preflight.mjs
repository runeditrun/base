import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// The custom adapter explicitly selects one of two offline input projections.
// The checkout also has a full deploy.json: a refusal must never select it.
export async function checkHookPreflight(seed, seedAdapter) {
 const file = name => join(seed.root, name);
 const selected = 'native-inputs.json', managed = 'relay-inputs.json';
 const projection = {
  $comment:'Offline build inputs', project:'tests/native',
  vars:{MAIL_PROVIDER:'none'}, d1:[{binding:'DB'}], publicSettings:['MAIL_PROVIDER','CANARY_LABEL'],
  secrets:[{binding:'MAIL_PROVIDER', environment:'MAIL_PROVIDER', optional:true, verifyStandIn:'none'}],
 };
 const put = (path, value) => writeFile(file(path), JSON.stringify(value));
 await put(selected, {...projection, compatibilityDate:'2024-02-29'});
 await put(managed, {...projection, project:'tests/relay', vars:{MAIL_PROVIDER:'rer'}, publicSettings:['MAIL_PROVIDER'],
  secrets:[...projection.secrets,{binding:'CANARY_LABEL', environment:'CANARY_LABEL', optional:true}]});
 await writeFile(file('product-adapter.mjs'), `import { commandAdapter as seed } from './${seedAdapter}';
import { missing } from './scripts/base-cli/cli/errors.mjs';
export const commandAdapter = { ...seed, mailOffSignIn:'rer signin',
 get deployDeclaration() { return process.env.MAIL_PROVIDER === 'rer' ? '${managed}' : '${selected}'; },
 async deploy({options, declarationPath, store}) {
  if (!options.dryRun) throw Error('Unexpected live dispatch');
  if (options.environment === 'incomplete') throw missing('Native preflight still needs a build input');
  store.report('Preflight label: ' + process.env.CANARY_LABEL);
  return { dryRun:true, deployed:false, checked:declarationPath, ...(options.environment === 'kit' ? {state:'kit.json'} : {}) };
 }
};`);
 const dry = ['deploy','--dry-run','--environment','canary','--env-file','production.env'];
 // The public door can be shown. If an undeclared file input holds the same
 // two letters, they must be masked even when the caller already exported it.
 const settings = 'MAIL_PROVIDER=none\nRER_IMPORT_DOOR=on\nCANARY_LABEL=on\n';
 const fileOutput = async (extra, env = {}) => {
  await writeFile(file('production.env'), settings + extra, {mode:0o600});
  const {stdout, stderr} = await seed.text(dry, 0, {env});
  return stdout + stderr;
 };
 const publicPlan = await fileOutput('');
 assert.match(publicPlan, /environment canary/);
 assert.match(publicPlan, /Preflight label: on\b/);
 const collision = await fileOutput('UNLISTED_INPUT=on\n', {UNLISTED_INPUT:'on'});
 assert.match(collision, /envir\[REDACTED\]ment canary/);
 assert.match(collision, /Preflight label: \[REDACTED\]/);
 assert.match(collision, /Undeclared --env-file settings[^\n]*UNLISTED_INPUT/);
 for (const [mode, path] of [['none',selected],['rer',managed]]) {
  await writeFile(file('production.env'), 'MAIL_PROVIDER=' + mode + '\nCANARY_LABEL=orchid-fixture\n', {mode:0o600});
  const result = (await seed.run(dry)).find(event => event.event === 'result');
  assert.equal(result.checked, path);
  assert.equal(result.deployed, false);
  assert.equal(result.providerChecked, false);
  assert.equal(result.plan, undefined);
  const output = await seed.text(dry);
  assert.equal((output.stdout + output.stderr).includes('orchid-fixture'), mode === 'none', 'Only the selected projection can make the label public');
 }
 const refusal = async (args, rule, code = 2, errorCode) => {
  const error = (await seed.run(args, code)).find(event => event.event === 'error');
  assert.match(error.message, rule);
  if (errorCode) assert.equal(error.code, errorCode);
 };
 // Returning kit state requires an owner declaration. So does any live operation.
 await refusal(dry.map(arg => arg === 'canary' ? 'kit' : arg), /relay-inputs\.json.*invalid-owner-declaration.*local-plan/);
 await refusal(dry.map(arg => arg === 'canary' ? 'incomplete' : arg), /Native preflight still needs a build input/, 3);
 await writeFile(file('native.env'), 'MAIL_PROVIDER=none\n', {mode:0o600});
 for (const target of [['--site'],['--demo'],['--platform','container','--host','ssh://fixture@localhost','--env-file','native.env']]) {
  await refusal(['deploy','--dry-run',...target], /native-inputs\.json.*invalid-owner-declaration/);
 }
 await refusal(dry.filter(arg => arg !== '--dry-run'), /relay-inputs\.json.*invalid-owner-declaration/);
 await refusal([...dry.filter(arg => arg !== '--dry-run'),'--set-secret','MAIL_PROVIDER'], /relay-inputs\.json.*invalid-owner-declaration/);
 for (const [fields, rule, errorCode] of [
  [{version:1}, /relay-inputs\.json.*invalid-owner-declaration/],
  [{compatibilityDate:'2026-02-30'}, /invalid-owner-declaration/],
  [{services:[{binding:'REMOTE'}]}, /invalid-owner-declaration/],
  [{vars:{RER_IMPORT_DOOR:'enabled'}}, /must be on or off/, 'invalid-import-door-value'],
  [{vars:{MAIL_PROVIDER:3}}, /invalid-public-variable/],
  [{secrets:[{binding:'DB', environment:'DUPLICATE'}]}, /duplicate-or-invalid-binding/],
 ]) {
  await put(managed, {...projection, ...fields});
  await refusal(dry, rule, 2, errorCode);
 }
 await writeFile(file(managed), (await readFile(file(selected),'utf8')).replace('"project":', '"project":"tests/repeated","project":'));
 await refusal(dry, /repeats a JSON field/);
}
