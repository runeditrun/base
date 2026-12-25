import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { database, targets } from './artifact-sqlite.mjs';

export async function doorSmoke(entry) {
 const { door, d1 } = await import(pathToFileURL(entry).href);
 const { native, db } = database();
 try {
  await d1.initializeD1ImportStorage(db);
  await db.batch(door.importDoorSchema.map(query => db.prepare(query)));
  native.exec('CREATE TABLE records(destination TEXT,kind TEXT,id TEXT,revision TEXT,value_json TEXT,PRIMARY KEY(destination,kind,id));CREATE TABLE owners(id TEXT PRIMARY KEY);INSERT INTO owners VALUES(\'owner\')');
  const authority = { sql: "EXISTS(SELECT 1 FROM owners WHERE id='owner')" };
  const origin = 'https://release.example.test';
  const options = {
   database: db, targets: targets(d1.canonicalJson), installationId: 'release-probe', format: 'json',
   appOrigin: origin, ownerEmail: 'owner@example.test', ownerPrincipalId: 'owner', destination: 'workspace', namespace: 'people',
   authorize: async request => request.headers.get('Cookie') === 'release-owner' ? authority : null,
   parse(value) { return { kind: 'person', sourceId: value.id, payload: value }; },
   mapping: { version: '1', map(record) { return { effects: [{ targetKind: 'person', targetId: record.sourceId, value: record.payload }] }; } },
   intake: { formats: ['csv', 'json', 'ndjson'], allow: { csv: ['id', 'name'], json: ['/id', '/name'], ndjson: ['/id', '/name'] } },
  };
  assert.throws(() => door.createImportOperatorHandler({ ...options, namespace: '' }), error => error instanceof door.DoorError && error.code === 'invalid_configuration');
  const handler = door.createImportOperatorHandler(options);
  await door.writeImportDoorSettings(db, options.installationId, { enabled: true }, authority);
  async function call(action, body, headers = {}) {
   const response = await handler(new Request(origin + '/api/operator/import/' + action, {
    method: 'POST', headers: { Origin: origin, Cookie: 'release-owner', 'Content-Type': 'application/json', ...headers }, body,
   }));
   assert.ok(response); return { status: response.status, body: await response.json() };
  }
  async function json(action, body) { return call(action, JSON.stringify(body)); }
  const samples = [
   ['csv', '\ufeffid,name,passwordHash\r\np1,"Rene, 次😀",excluded-release-value\r\n'],
   ['ndjson', '{"id":"p1","name":"Rene, 次😀","credentials":"excluded-release-value"}\n'],
   ['json', '[{"id":"p1","name":"Rene, 次😀","factors":["excluded-release-value"]}]'],
  ];
  let uploaded;
  for (const [format, bytes] of samples) {
   uploaded = await call('uploads', bytes, { 'Content-Type': 'application/octet-stream', 'X-Import-Format': format, 'X-Import-Name': 'people-export' });
   assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
   assert.equal(uploaded.body.intake.sanitized, true);
  }
  const malformed = await call('uploads', 'id,name\np1,"unfinished', { 'Content-Type': 'application/octet-stream', 'X-Import-Format': 'csv', 'X-Import-Name': 'malformed-export' });
  assert.equal(malformed.status, 422, JSON.stringify(malformed.body)); assert.equal(malformed.body.error, 'intake_malformed_row');
  const plan = await json('plan', { uploadId: uploaded.body.uploadId });
  assert.equal(plan.status, 200, JSON.stringify(plan.body));
  const refused = await json('apply', { planId: plan.body.planId, reviewedFingerprint: '0'.repeat(64) });
  assert.equal(refused.status, 403); assert.equal(refused.body.error, 'review_fingerprint_mismatch');
  const input = { planId: plan.body.planId, reviewedFingerprint: plan.body.fingerprint };
  let applied = await json('apply', input);
  assert.equal(applied.status, 200, JSON.stringify(applied.body));
  if (applied.body.job.state === 'queued') applied = await json('apply', input); // The door's bounded creation and apply are separate work steps.
  assert.equal(applied.body.job.state, 'completed', JSON.stringify(applied.body));
  assert.deepEqual(JSON.parse(native.prepare('SELECT value_json FROM records').get().value_json), { id: 'p1', name: 'Rene, 次😀' });
  assert.equal((await json('reconcile', { planId: plan.body.planId })).body.ok, true);
  assert.equal((await json('apply', input)).body.job.id, applied.body.job.id);
  await standingCatchup({ door, options, native, call, json, baselinePlanId: plan.body.planId });
  const undone = await json('undo', { planId: plan.body.planId });
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  assert.equal(undone.body.job.state, 'undone', JSON.stringify(undone.body));
  assert.equal(native.prepare('SELECT count(*) n FROM records').get().n, 0);
  for (const { name } of native.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()) {
   assert.ok(!JSON.stringify(native.prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '"').all()).includes('excluded-release-value'), 'excluded intake value persisted in ' + name);
  }
  return { formats: samples.map(([format]) => format), normalized: true, typedRefusals: true, apply: 'completed', reconcile: true, replay: true, standingCatchup: true, undo: 'undone', excludedValuesAbsent: true };
 } finally { native.close(); }
}

async function standingCatchup({ door, options, native, call, json, baselinePlanId }) {
 const { appOrigin, installationId, ownerEmail, namespace, mapping, parse, intake } = options;
 const key = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
 const kid = 'release-test-key', issuer = 'https://business.example.test';
 const claim = { appOrigin, installationId, expectedEmail: ownerEmail, issuer,
  publicKeys: { [kid]: await crypto.subtle.exportKey('jwk', key.publicKey) } };
 const mount = fullSizeCatchupNamespaces => door.createImportDoorHandler({ ...options, claim,
  mapping: undefined, parse: undefined, intake: undefined, fullSizeCatchupNamespaces,
  source: name => name === namespace ? { mapping, parse, intake } : null });
 const defaultDoor = mount(['other-source']), approvedDoor = mount([namespace]);
 const approvedAt = new Date().toISOString();
 const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
 async function grantRequest(handler, action, body, overrides = {}) {
  const iat = Math.floor(Date.now() / 1000);
  const claims = { v: 1, iss: issuer, aud: appOrigin, installationId, email: ownerEmail, action, namespace,
   iat, exp: iat + 60, jti: crypto.randomUUID(), maxBytes: 2048, maxChunks: 1, maxRecords: 2,
   catchup: 'bounded', approvalRecordId: 'standing-approval', approvedAt, ...overrides };
  const data = encode({ typ: 'rer-import-grant+jwt', alg: 'ES256', kid }) + '.' + encode(claims);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key.privateKey, Buffer.from(data));
  const response = await handler(new Request(appOrigin + '/api/rer/import/' + action, { method: 'POST',
   headers: { Authorization: 'Bearer ' + data + '.' + Buffer.from(signature).toString('base64url'), 'Content-Type': 'application/json' },
   body: JSON.stringify(body) }));
  assert.ok(response);
  return { status: response.status, body: await response.json() };
 }
 const incoming = [{ id: 'p1', name: 'Updated' }, { id: 'p2', name: 'Added' }];
 const upload = await call('uploads', JSON.stringify(incoming), { 'Content-Type': 'application/octet-stream', 'X-Import-Format': 'json', 'X-Import-Name': 'catch-up' });
 assert.equal(upload.status, 200, JSON.stringify(upload.body));
 const planInput = { uploadId: upload.body.uploadId, catchup: true };
 const standard = await grantRequest(defaultDoor, 'plan', planInput);
 assert.equal(standard.status, 409, JSON.stringify(standard.body));
 assert.match(standard.body.error, /^catchup_requires_proposal:/);
 const wrongInstallation = await grantRequest(approvedDoor, 'plan', planInput, { installationId: 'another-installation' });
 assert.equal(wrongInstallation.status, 403, JSON.stringify(wrongInstallation.body));
 const overQuota = await grantRequest(approvedDoor, 'plan', planInput, { maxRecords: 1 });
 assert.equal(overQuota.body.error, 'source_record_limit');
 const row = native.prepare('SELECT * FROM records WHERE id=?').get('p1'), saved = row.value_json;
 // A record deleted here is refused; one a person edited stays as it is and is listed as kept.
 native.prepare('DELETE FROM records WHERE id=?').run('p1');
 const conflict = await grantRequest(approvedDoor, 'plan', planInput);
 assert.equal(conflict.body.error, 'catchup_requires_proposal:native_or_mapping_conflict');
 const edited = JSON.stringify({ id: 'p1', name: 'Owner edit' });
 native.prepare('INSERT INTO records VALUES(?,?,?,?,?)').run(row.destination, row.kind, row.id, row.revision, edited);
 const other = await call('uploads', JSON.stringify([{ id: 'p1', name: 'Another file' }, incoming[1]]), { 'Content-Type': 'application/octet-stream', 'X-Import-Format': 'json', 'X-Import-Name': 'after-an-edit' });
 const kept = await grantRequest(approvedDoor, 'plan', { uploadId: other.body.uploadId, catchup: true });
 assert.equal(kept.status, 200, JSON.stringify(kept.body));
 assert.deepEqual(kept.body.kept.map(record => record.sourceId), ['p1']);
 assert.equal(native.prepare('SELECT value_json FROM records WHERE id=?').get('p1').value_json, edited);
 assert.equal((await json('undo', { planId: kept.body.planId })).status, 200);
 native.prepare('UPDATE records SET value_json=? WHERE id=?').run(saved, 'p1');
 const plan = await grantRequest(approvedDoor, 'plan', planInput);
 assert.equal(plan.status, 200, JSON.stringify(plan.body));
 const { planId, fingerprint } = plan.body;
 const input = { planId, reviewedFingerprint: fingerprint };
 const wrongApproval = await grantRequest(approvedDoor, 'apply', input, { fingerprint, approvalRecordId: 'another-approval' });
 assert.equal(wrongApproval.body.error, 'standing_approval_mismatch');
 const apply = () => grantRequest(approvedDoor, 'apply', input, { fingerprint });
 let applied = await apply();
 if (applied.body.job?.state === 'queued') applied = await apply();
 assert.equal(applied.body.job?.state, 'completed', JSON.stringify(applied.body));
 assert.deepEqual(native.prepare('SELECT value_json FROM records ORDER BY id').all().map(row => JSON.parse(row.value_json)), incoming);
 const superseded = await json('undo', { planId: baselinePlanId });
 assert.equal(superseded.body.error, 'import_superseded');
 const undone = await json('undo', { planId });
 assert.equal(undone.body.job?.state, 'undone', JSON.stringify(undone.body));
 assert.deepEqual(native.prepare('SELECT value_json FROM records ORDER BY id').all().map(row => row.value_json), [saved]);
}
