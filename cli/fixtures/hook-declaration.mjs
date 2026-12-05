import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deployProviderFixture } from './deploy-provider.mjs';

export async function checkHookDeclaration(t, output) {
 const fixture = await deployProviderFixture(t, { vars: { SOURCE_SETTING: 'from preflight' } });
 const vars = {
  FIRST_OWNER_EMAIL: 'owner@example.test', FIRST_OWNER_NAME: 'Fixture Owner',
  WORKSPACE_NAME: 'Fixture Workspace', WORKSPACE_TIMEZONE: 'Europe/Paris',
  DEFAULT_TEAM_NAME: 'Support', DEFAULT_TEAM_PREFIX: 'SUP',
 };
 await writeFile(join(fixture.root, 'adapter.mjs'), `
 import { mkdir, readFile, writeFile } from 'node:fs/promises';
 import { join } from 'node:path';
 import { ownerDeploy } from ${JSON.stringify(new URL('../deploy.mjs', import.meta.url).href)};
 const lifecycle = { run: async () => {}, settings: {}, hooks: {} };
 const deploy = async context => {
  const source = JSON.parse(await readFile(join(context.root, context.declarationPath), 'utf8'));
  const path = '.rer/deploy/declaration.json';
  await mkdir(join(context.root, '.rer/deploy'), { recursive: true });
  await writeFile(join(context.root, path), JSON.stringify({ ...source, vars: ${JSON.stringify(vars)} }), { mode: 0o600 });
  return ownerDeploy(context.options.environment === 'use-context' ? undefined : path, lifecycle)({ ...context });
 };
 export const commandAdapter = { ...lifecycle, deploy: Object.assign(deploy, { declaration: 'deploy.json', managesHostedOwner: true }) };
 `);
 execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'seed owner hook'], { cwd: fixture.root });
 output.length = 0;
 assert.equal(await fixture.run('--dry-run', '--environment', 'use-context'), 0, output.join(''));
 const { plan } = output.join('').trim().split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line)).find(event => event.event === 'result');
 assert.ok(plan.vars.includes('SOURCE_SETTING'));
 assert.ok(!plan.vars.includes('FIRST_OWNER_EMAIL'));
 output.length = 0;
 assert.equal(await fixture.run(), 0, output.join(''));
 const bindings = fixture.provider.state.settings.bindings;
 const ownerVars = Object.fromEntries(bindings.filter(binding => Object.hasOwn(vars, binding.name)).map(binding => [binding.name, binding.text]));
 assert.deepEqual(ownerVars, vars);
}
