import { BUSINESS_ASK, askSetting, businessAccessValues, readAsk } from '../business-access/setting.mjs';
import { query } from './migrations.mjs';
import { literal } from './migration-ledger.mjs';
import { installerKeys, readOwnerState, withScopeHints, workerSettings } from './owner.mjs';
import { ownerSecret } from './owner-secret.mjs';
import { boundDatabases, recordedOwner } from './owner-signin.mjs';
import { pairingEnd } from './pairing-end.mjs';
import { pairedBindings } from './pairing-inputs.mjs';

// `rer deploy --business ask|ask-with-words|enter`: what the owner lets the Business do in this tool. The link stays on the
// Worker, but under a name only modules/business-access reads, so nothing the Business signs opens anything else there. It
// goes through the owner's own Cloudflare login as one new version of the running code, like --pair and --unpair.

const refused = (message, detail = {}) => Object.assign(new Error(message), detail);
const textOf = (rows, name) => rows.find(row => row.name === name && row.type === 'plain_text')?.text;
export const asksOnly = rows => rows.some(row => row.name === BUSINESS_ASK);

/** What the Worker's bindings must become, as plain changes: the five settings of the link and the one that stands in for them. */
export function businessAccessChanges(rows, access, now) {
  const ask = readAsk(textOf(rows, BUSINESS_ASK)), given = Object.fromEntries(pairedBindings.map(name => [name, textOf(rows, name)]));
  if (!ask && !rows.some(row => pairedBindings.includes(row.name))) throw refused('business-access-unlinked');
  const link = ask ? ask.link : given;
  if (!link || pairedBindings.some(name => !link[name]?.trim())) throw refused('business-access-unreadable-link');
  const enter = access === 'enter';
  return [...pairedBindings.map(binding => ({binding, value:enter ? link[binding] : undefined, plain:true})),
    {binding:BUSINESS_ASK, value:enter ? undefined : askSetting(link, {carriesWords:access === 'ask-with-words', since:ask?.since ?? now}), plain:true}];
}

/** Everything that would shut the owner out or stop the tool's mail, read before anything is written. */
async function checkWayIn({api, state, live, origin, fetch, signal}) {
  const rows = live.version.resources.bindings, held = name => rows.find(row => row.name === name);
  const known = await fetch(new URL('/.well-known/oauth-protected-resource', state.receipt.origin ?? origin), {redirect:'error', signal})
    .then(response => response.ok ? response.json() : null).catch(() => null);
  if (!known?.rer_business_access) throw refused('business-access-unsupported');
  // A mailbox of ours takes the customers' mail in and sends the answers: without the relay, both would stop.
  const mailbox = held('RER_MAILBOX_ID');
  if (mailbox && (mailbox.type !== 'plain_text' || mailbox.text.trim())) throw refused('business-access-our-mailbox');
  const owner = await recordedOwner(api, state, live, origin);
  const provider = held('MAIL_PROVIDER')?.text?.trim();
  const mails = ['resend', 'sendgrid', 'cloudflare', 'mailgun'].includes(provider) && held('MAIL_MODE')?.text?.trim() !== 'off';
  if (mails || await hasPassword(api, state, live, owner.id)) return owner;
  throw refused('business-access-no-way-in');
}

/** A tool whose people sign in with a password says so in the view rer_owner_passwords(operator_id). */
async function hasPassword(api, state, live, owner) {
  for (const {id} of boundDatabases(state, live)) {
    if (!(await query(api, id, "SELECT 1 FROM sqlite_master WHERE name='rer_owner_passwords'"))[0].results.length) continue;
    if ((await query(api, id, `SELECT 1 FROM rer_owner_passwords WHERE operator_id=${literal(owner)}`))[0].results.length) return true;
  }
  return false;
}

/** While the new version spread, one that still trusted the Business could let somebody in once more. The tool ends all that was
 * given out at the first request after `since` changes, so it is changed here, now that the new version answers. */
async function endAgain(api, state, live, since) {
  if (Date.now() - since > 15 * 60_000) return;
  for (const {id} of boundDatabases(state, live)) {
    if (!(await query(api, id, "SELECT 1 FROM sqlite_master WHERE type='table' AND name='agent_door_business_asks'"))[0].results.length) continue;
    await query(api, id, `UPDATE agent_door_business_asks SET since=0 WHERE id=1 AND since=${since}`);
  }
}

export async function ownerBusinessAccess({api: provider, target, statePath, access, declaration, fetch = globalThis.fetch, notice, ...rest}) {
  if (!businessAccessValues.includes(access)) throw refused('usage');
  // A page Worker of its own holds the link as well, and this changes the app's Worker only.
  if (declaration.publicWorker) throw refused('business-access-page-worker');
  const api = withScopeHints(provider), enter = access === 'enter';
  await readOwnerState(statePath, target);
  const settings = await workerSettings(api, target.worker), rows = settings?.bindings ?? [];
  if (enter && !asksOnly(rows) && rows.some(row => row.name === pairedBindings[0])) return {access, worker:target.worker, unchanged:true, link:undefined};
  const changes = businessAccessChanges(rows, access, Date.now()), seen = JSON.stringify(linkRows(rows));
  const end = pairingEnd({origin:target.origin, notice}), {since} = readAsk(changes.at(-1).value) ?? {};
  let owner;
  const pairing = {
    others:() => [], finishing:() => false,
    adopt:end.adopt,
    async check(_api, state, live) {
      // An interrupted run of this command is finished first; then what it changes is read again.
      if (!state.pendingSecret && JSON.stringify(linkRows(live.version.resources.bindings)) !== seen) throw refused('business-access-moved');
      if (!enter && !asksOnly(live.version.resources.bindings)) owner = await checkWayIn({api, state, live, origin:target.origin, fetch, signal:rest.signal});
      return [];
    },
    endsInstallerKey:(key, live) => !enter && end.endsInstallerKey(key, live),
    async finish(_api, state, live) { if (!enter) await endAgain(api, state, live, since); return {owner:owner?.email}; },
  };
  const result = await ownerSecret({api:provider, target, statePath, changes, pairing, fetch, notice, ...rest});
  return {...result, access, link:enter ? Object.fromEntries(changes.filter(change => change.value).map(({binding, value}) => [binding, value])) : undefined};
}
const linkRows = rows => rows.filter(row => row.name === BUSINESS_ASK || row.name === installerKeys || pairedBindings.includes(row.name))
  .map(({name, type, text}) => [name, type, text ?? null]).sort(([a], [b]) => a < b ? -1 : 1);
