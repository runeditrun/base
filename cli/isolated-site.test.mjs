import assert from 'node:assert/strict';
import test from 'node:test';
import { applyIsolatedSite } from './isolated-site-apply.mjs';

// Exercise the controller at the artifact boundary. Only the provider transport is replaced.
test('an approved static Site reaches the intended zone, and changed bytes or targets never reach the provider', async () => {
 const prepared = {
  source:{sha:'1'.repeat(40), tree:'2'.repeat(40)}, lockSha256:'3'.repeat(64),
  project:'example/survey', environment:'production', compatibilityDate:'2025-01-01', domain:'survey.example',
  files:['index.html','run.html'].map(path => ({path, content:Buffer.from(path).toString('base64')})),
 };
 const {source, lockSha256, project, environment, compatibilityDate} = prepared;
 const expected = {source, lockSha256, project, environment, compatibilityDate, worker:'survey-production--site',
  accountId:'a'.repeat(32), hostnames:['survey.example','www.survey.example']};
 const requests = [];
 const args = {prepared, expected, control:import.meta.dirname, env:{CLOUDFLARE_ACCOUNT_ID:expected.accountId, CLOUDFLARE_API_TOKEN:'fixture'},
  fetch:async url => { requests.push(url); return Response.json({success:true,result:[]}); }};
 const discovery = await applyIsolatedSite({...args, dryRun:true});
 assert.equal(discovery.site.approved, false);
 await assert.rejects(applyIsolatedSite({...args, dryRun:false}));
 expected.manifestSha256 = discovery.site.manifestSha256;
 for (const change of [
  {prepared:{...prepared, files:[prepared.files[0], {...prepared.files[1], content:prepared.files[0].content}]}},
  {prepared:{...prepared, domain:'other.example'}},
  {expected:{...expected, hostnames:[...expected.hostnames,'preview.survey.example']}},
  {prepared:{...prepared, lockSha256:'4'.repeat(64)}},
 ]) await assert.rejects(applyIsolatedSite({...args,...change,dryRun:false}));
 assert.deepEqual(requests, []);
 await assert.rejects(applyIsolatedSite({...args,dryRun:false}), /site-zone-missing/);
 assert.equal(requests.length, 1);
 const url = new URL(requests[0]);
 assert.equal(url.origin + url.pathname, 'https://api.cloudflare.com/client/v4/zones');
 assert.equal(url.searchParams.get('name'), prepared.domain);
 assert.equal(url.searchParams.get('account.id'), expected.accountId);
});
