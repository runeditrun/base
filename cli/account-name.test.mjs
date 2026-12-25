import test from 'node:test';
import assert from 'node:assert/strict';
import { deployProviderFixture } from './fixtures/deploy-provider.mjs';

test('a first deploy into a new Cloudflare account settles its workers.dev name before it creates anything, and never replaces one', async t => {
 const { provider, run } = await deployProviderFixture(t), { state } = provider, output = [];
 for (const stream of [process.stdout, process.stderr]) t.mock.method(stream, 'write', chunk => { output.push(String(chunk)); return true; });
 const deploy = async (...flags) => { output.length = 0; const code = await run(...flags); return { code, text: output.join('') }; };
 const registered = () => state.writes.filter(call => call.path === '/workers/subdomain').map(call => call.body.subdomain);
 // The command an agent is given, as the answer's one next step.
 const next = ({ text }) => /--workers-dev-name ([a-z0-9-]+)/.exec(text.split('\n').filter(line => line.startsWith('{')).map(JSON.parse).find(line => line.event === 'error').nextSteps[0])[1];

 state.accountName = null;
 const stopped = await deploy();
 assert.equal(stopped.code, 3, stopped.text);
 assert.deepEqual(state.writes, []);
 const proposed = next(stopped);

 // Somebody else takes the proposed name before the command runs: nothing is made, and another name is proposed.
 state.takenNames.push(proposed);
 const taken = await deploy('--workers-dev-name', proposed);
 assert.equal(taken.code, 3, taken.text);
 assert.deepEqual(state.writes, []);
 assert.notEqual(next(taken), proposed);

 // The answer to the registration is lost: the account is read, the name is there, and the deploy goes on under it.
 provider.fail('PUT', /^\/workers\/subdomain$/, { afterApply: true });
 const deployed = await deploy('--workers-dev-name', 'penny-co');
 assert.equal(deployed.code, 0, deployed.text);
 assert.deepEqual(registered(), ['penny-co']);
 assert.ok(deployed.text.includes('https://fixture-production.penny-co.workers.dev'));

 const again = await deploy('--workers-dev-name', 'another-name');
 assert.equal(again.code, 0, again.text);
 assert.deepEqual(registered(), ['penny-co']);
 assert.equal(state.accountName, 'penny-co');
});
