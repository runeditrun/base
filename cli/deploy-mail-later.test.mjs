import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { deployProviderFixture } from './fixtures/deploy-provider.mjs';
import { productionSender } from './fixtures/production-sender.mjs';

// A seed installed with mail off turns mail on later as one secret change: the relay sender's four settings, or the
// seed's own provider. A change that would leave the Worker on MAIL_PROVIDER=none with a key beside it is refused.
test('mail turned on after an install with mail off: relay or own provider in one change, never a key beside MAIL_PROVIDER=none', async t => {
 const relayNames = ['MAIL_PROVIDER', 'MAIL_FROM', 'MAIL_RELAY_URL', 'MAIL_API_KEY'];
 const f = await deployProviderFixture(t, { originVar: 'AUTH_ORIGIN', r2: [], vars: { MAIL_PROVIDER: 'none' }, publicSettings: ['MAIL_PROVIDER', 'MAIL_RELAY_URL'], secrets: relayNames.map(name => ({ binding: name, environment: name, optional: true })) });
 await writeFile(join(f.root, 'adapter.mjs'), (await readFile(join(f.root, 'adapter.mjs'), 'utf8')).replace('const lifecycle = {', "const lifecycle = {mailOffSignIn:'rer signin',"));
 execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'mail-less sign-in'], { cwd: f.root });
 for (const name of relayNames) delete process.env[name];
 // No Business is connected: the install goes out with mail off.
 process.env.RER_BUSINESS_STATE_DIR = join(f.root, '.no-business');
 const output = [];
 for (const stream of [process.stdout, process.stderr]) t.mock.method(stream, 'write', chunk => { output.push(String(chunk)); return true; });
 const deploy = async (...flags) => { output.length = 0; const code = await f.run(...flags); return { code, text: output.join('') }; };
 const held = () => Object.fromEntries(f.provider.state.secrets.map(({ name, value }) => [name, value]));
 const envFile = async (name, values) => writeFile(join(f.root, name), Object.entries(values).map(([key, value]) => `${key}=${value}\n`).join(''), { mode: 0o600 });

 process.env.MAIL_PROVIDER = 'none';
 const off = await deploy();
 delete process.env.MAIL_PROVIDER;
 assert.equal(off.code, 0, off.text);
 assert.deepEqual(held(), { MAIL_PROVIDER: 'none' });
 // The mail-off notice names the one command that switches to the relay.
 assert.ok(off.text.includes(`--set-secret ${relayNames.join(',')}`), off.text);

 // What mail.sender gives, in the env file. Setting the key alone would leave MAIL_PROVIDER=none: refused, nothing changed.
 const key = 'k'.repeat(43);
 await envFile('relay.env', { MAIL_PROVIDER: 'rer', MAIL_FROM: productionSender, MAIL_RELAY_URL: 'https://app.runeditrun.com/api/managed-mail/send', MAIL_API_KEY: key });
 const partial = await deploy('--env-file', 'relay.env', '--set-secret', 'MAIL_API_KEY');
 assert.equal(partial.code, 4, partial.text);
 assert.ok(partial.text.includes(`--set-secret ${relayNames.join(',')}`), partial.text);
 assert.deepEqual(held(), { MAIL_PROVIDER: 'none' });
 // MAIL_PROVIDER=rer without the relay URL and key would switch to a relay it cannot reach: refused.
 await envFile('provider.env', { MAIL_PROVIDER: 'rer' });
 assert.equal((await deploy('--env-file', 'provider.env', '--set-secret', 'MAIL_PROVIDER')).code, 3);
 assert.deepEqual(held(), { MAIL_PROVIDER: 'none' });

 const on = await deploy('--env-file', 'relay.env', '--set-secret', relayNames.join(','));
 assert.equal(on.code, 0, on.text);
 assert.equal(held().MAIL_PROVIDER, 'rer');
 assert.equal(held().MAIL_API_KEY, key);
 assert.ok(!on.text.includes(key));

 // Off again, then the seed's own provider, in one change.
 await envFile('none.env', { MAIL_PROVIDER: 'none' });
 assert.equal((await deploy('--env-file', 'none.env', '--set-secret', 'MAIL_PROVIDER')).code, 0);
 await envFile('own.env', { MAIL_PROVIDER: 'resend', MAIL_FROM: productionSender, MAIL_API_KEY: 'r'.repeat(43) });
 assert.equal((await deploy('--env-file', 'own.env', '--set-secret', 'MAIL_PROVIDER,MAIL_FROM,MAIL_API_KEY')).code, 0);
 assert.equal(held().MAIL_PROVIDER, 'resend');
 assert.equal(held().MAIL_API_KEY, 'r'.repeat(43));

 // A seed that declares no MAIL_RELAY_URL secret cannot be pointed at the relay by a secret change: refused before any request.
 const declarationPath = join(f.root, 'deploy.json'), declaration = JSON.parse(await readFile(declarationPath, 'utf8'));
 declaration.secrets = declaration.secrets.filter(item => item.binding !== 'MAIL_RELAY_URL');
 await writeFile(declarationPath, JSON.stringify(declaration));
 const writes = f.provider.state.writes.length;
 const noRelay = await deploy('--env-file', 'relay.env', '--set-secret', 'MAIL_PROVIDER,MAIL_FROM,MAIL_API_KEY');
 assert.equal(noRelay.code, 4, noRelay.text);
 assert.equal(f.provider.state.writes.length, writes);
});
