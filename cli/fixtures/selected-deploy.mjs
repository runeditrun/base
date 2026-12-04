import assert from 'node:assert/strict';
import { access, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Exercise the shipped CLI with both a selected file and a different deploy.json.
export async function checkSelectedDeploy(seed) {
 const file = name => join(seed.root, name);
 const adapter = file('scripts/installer/local.mjs'), originalAdapter = await readFile(adapter, 'utf8');
 const original = await readFile(file('deploy.json'), 'utf8');
 const selected = file('selected-owner.json');
 const target = {...JSON.parse(original), project:'tests/selected', compatibilityDate:'2024-02-29',
  platforms:['workers','container'], container:{ingress:{httpsPort:8443}}, r2:[{binding:'FILES',locationHint:'oc'}]};
 const site = ['deploy','--site','--dry-run'], demo = ['deploy','--demo','--remove'];
 const container = ['deploy','--platform','container','--host','ssh://fixture@localhost','--env-file','deploy.env','--image','fixture','--dry-run'];
 await writeFile(adapter, originalAdapter + "\ncommandAdapter.deployDeclaration = 'selected-owner.json';\ncommandAdapter.site.output = 'selected-site';\n");
 await writeFile(file('deploy.env'), 'PUBLIC_ORIGIN=http://127.0.0.1:8080\n', {mode:0o600});
 try {
  await writeFile(selected, JSON.stringify({...target, r2:[{binding:'FILES',locationHint:42}]}));
  for (const command of [site, ['deploy','--site'], ['deploy','--demo','--dry-run'], demo, container, ['deploy','--dry-run']]) {
   const refusal = (await seed.run(command,2)).find(event => event.event === 'error');
   assert.match(refusal.message, /selected-owner\.json.*invalid-r2-location-hint/);
  }
  for (const name of ['selected-site','.rer/demo-host','.rer/container/deploy/compose.yaml'])
   await assert.rejects(access(file(name)), {code:'ENOENT'});

  await writeFile(file('deploy.json'), '{');
  await writeFile(selected, JSON.stringify(target));
  const planned = (await seed.run(site)).find(event => event.event === 'result');
  assert.equal(planned.site.appWorker, 'selected-production');
  const remove = (await seed.run(demo,3)).find(event => event.event === 'error');
  assert.match(remove.message, /required to remove the demo/);
  // The image-inspection edge returns a local digest. A dry run must never start SSH.
  await writeFile(file('docker'), '#!/bin/sh\n[ "$1 $2" = "image inspect" ] || exit 1\necho sha256:' + '1'.repeat(64) + '\n', {mode:0o700});
  await seed.text(container,0,{env:{PATH:seed.root+':'+process.env.PATH}});
  const compose = JSON.parse(await readFile(file('.rer/container/deploy/compose.yaml'), 'utf8'));
  assert.equal(compose.services.app.labels['io.runeditrun.project'], 'tests/selected');
 } finally {
  await writeFile(adapter, originalAdapter);
  await writeFile(file('deploy.json'), original);
  await Promise.all(['selected-owner.json','deploy.env','docker','selected-site','.rer/container'].map(name => rm(file(name), {recursive:true, force:true})));
 }
}
