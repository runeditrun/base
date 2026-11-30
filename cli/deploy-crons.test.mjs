import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { deployProviderFixture } from './fixtures/deploy-provider.mjs';

// A seed's scheduled jobs reach its hosted Worker from what the seed already declares: a deploy.json
// that names no crons deploys the Cron Triggers its wrangler configuration declares, the ones rer dev runs.
test('rer deploy gives the Worker the Cron Triggers wrangler declares when deploy.json names none, and deploy.json crons still win', async t => {
 const f = await deployProviderFixture(t, { r2: [] });
 const output = [];
 for (const stream of [process.stdout, process.stderr]) t.mock.method(stream, 'write', chunk => { output.push(String(chunk)); return true; });
 const deploy = async (...flags) => { output.length = 0; const code = await f.run(...flags); return { code, text: output.join('') }; };
 const commit = message => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qam', message], { cwd: f.root });
 const live = () => f.provider.state.schedules.map(item => item.cron).sort();
 const declared = ['*/15 * * * *', '0 8 * * *'];

 await writeFile(join(f.root, 'wrangler.jsonc'), `{\n // the seed's own schedule\n "triggers": { "crons": ${JSON.stringify(declared)} },\n}\n`);
 execFileSync('git', ['add', 'wrangler.jsonc'], { cwd: f.root });
 commit('wrangler crons');

 const dry = await deploy('--dry-run');
 assert.equal(dry.code, 0, dry.text);
 assert.ok(dry.text.includes('scheduled triggers: 2'), dry.text);
 assert.deepEqual(live(), [], 'a dry run changes nothing remotely');

 const first = await deploy();
 assert.equal(first.code, 0, first.text);
 assert.deepEqual(live(), declared.toSorted());

 // An untouched redeploy keeps them and writes nothing.
 const writes = f.provider.state.writes.length;
 const again = await deploy();
 assert.equal(again.code, 0, again.text);
 assert.equal(f.provider.state.writes.length, writes, again.text);
 assert.deepEqual(live(), declared.toSorted());

 // A deploy.json that names crons is the seed's word for the hosted Worker.
 await writeFile(join(f.root, 'deploy.json'), JSON.stringify({ version: 1, project: 'tests/fixture', compatibilityDate: '2026-09-08', r2: [], crons: declared }));
 await writeFile(join(f.root, 'wrangler.jsonc'), '{ "triggers": { "crons": ["* * * * *"] } }\n');
 commit('deploy.json crons');
 const own = await deploy();
 assert.equal(own.code, 0, own.text);
 assert.deepEqual(live(), declared.toSorted());
});
