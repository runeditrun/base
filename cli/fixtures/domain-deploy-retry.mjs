import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';

export async function checkScopedRetry({f, git, declarationPath, declaration, grant, envFile, answer, bindings, db, ownerEmail, changedOwner, statePath, runPackaged}) {
 // Interrupt a new grant after its upload and before its receipt. An ordinary
 // credentials-only retry must finish that exact version, including its scope.
 await writeFile(declarationPath, JSON.stringify(declaration));
 git('commit','-qam','Read grant from the deployment answer');
 const renewed = {...grant, allowed_destination_addresses:[...grant.allowed_destination_addresses, changedOwner]};
 await writeFile(envFile, answer.replace(JSON.stringify(bindings), JSON.stringify([renewed])));
 f.provider.fail('GET', /\/workers\/scripts\/[^/]+\/subdomain$/, {status:403});
 assert.equal(await f.run('--env-file','deploy.env'), 1);
 const pending = JSON.parse(await readFile(statePath)).pendingUpload;
 assert.equal(pending.provider.versionId, f.provider.state.version.id);
 const uploads = f.provider.state.versions.length;
 await writeFile(envFile, '');
 const before = f.provider.state.writes.length;
 const observedGrant = f.provider.state.version.resources.bindings.find(row => row.name === 'EMAIL');
 delete observedGrant.allowed_destination_addresses;
 assert.equal(await f.run(), 4, 'an incomplete version readback cannot authenticate the pending grant');
 observedGrant.allowed_destination_addresses = renewed.allowed_destination_addresses;
 assert.equal(f.provider.state.writes.length, before);
 db.prepare("UPDATE oa_operators SET email=? WHERE id='owner'").run('unlisted@workspace.example');
 assert.equal(await f.run(), 4, 'even a confirmed upload requires the current owner mailbox');
 db.prepare("UPDATE oa_operators SET email=? WHERE id='owner'").run(ownerEmail);
 assert.equal(f.provider.state.writes.length, before);
 await runPackaged(['deploy']);
 const recovered = JSON.parse(await readFile(statePath));
 assert.equal(recovered.pendingUpload, undefined);
 assert.deepEqual(recovered.receipt.provider, pending.provider);
 assert.deepEqual(recovered.receipt.config.send_email, [renewed]);
 assert.equal(f.provider.state.versions.length, uploads);

 // An older interrupted run saved only the fingerprint and its predecessor.
 // Both upload marks and both grant readbacks still identify its version.
 git('commit','--allow-empty','-qm','Update the Worker without changing mail');
 f.provider.fail('GET', /\/workers\/scripts\/[^/]+\/subdomain$/, {status:403});
 assert.equal(await f.run(), 1);
 const legacy = JSON.parse(await readFile(statePath));
 const uploaded = legacy.pendingUpload.provider;
 delete legacy.pendingUpload.provider;
 delete legacy.pendingUpload.domainMail;
 await writeFile(statePath, JSON.stringify(legacy));
 await runPackaged(['deploy']);
 assert.deepEqual(JSON.parse(await readFile(statePath)).receipt.provider, uploaded);
 assert.equal(f.provider.state.versions.length, uploads + 1);
}
