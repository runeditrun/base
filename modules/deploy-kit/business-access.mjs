import { BUSINESS_ACCESS, BUSINESS_ASK, accessSecret, askSetting, businessAccessValues, readAsk } from '../business-access/setting.mjs';
import { combinedSignal, pause } from './cancellation.mjs';
import { query } from './migrations.mjs';
import { literal } from './migration-ledger.mjs';
import { installerKeys, readOwnerState, withScopeHints, workerSettings } from './owner.mjs';
import { activeWorker } from './worker.mjs';
import { ownerSecret } from './owner-secret.mjs';
import { boundDatabases, recordedOwner } from './owner-signin.mjs';
import { pairingEnd } from './pairing-end.mjs';
import { pairedBindings } from './pairing-inputs.mjs';

// `rer deploy --business ask|ask-with-words|enter`: what the owner lets the Business do in this tool. The link stays on the
// Worker, but under a name only modules/business-access reads, so nothing the Business signs opens anything else there. It
// goes through the owner's own Cloudflare login as one new version of the running code, like --pair and --unpair. The pairing's
// proof secret stays under its own name: it proves the tool's answers and lets nobody in, and Cloudflare never gives it back.
// The choice is also kept as a secret: an older rer drops the variable at its next deploy and may put the five back, but it keeps
// every secret, and with that one there the tool still keeps the Business out.

const refused = (message, detail = {}) => Object.assign(new Error(message), detail);
const textOf = (rows, name) => rows.find(row => row.name === name && row.type === 'plain_text')?.text;
const wholeLink = rows => { const link = Object.fromEntries(pairedBindings.map(name => [name, textOf(rows, name)])); return Object.values(link).every(Boolean) ? link : undefined; };
export const asksOnly = rows => rows.some(row => row.name === BUSINESS_ASK);
const locked = rows => rows.some(row => row.name === BUSINESS_ACCESS);

/** What the Worker's bindings must become, as plain changes: the five settings of the link and the one that stands in for them.
 * `since`: when the owner first let the Business only ask. */
export function businessAccessChanges(rows, access, since) {
  const enter = access === 'enter', opens = enter && locked(rows) ? [{binding:BUSINESS_ACCESS, plain:true}] : [];
  const ask = readAsk(textOf(rows, BUSINESS_ASK)), given = Object.fromEntries(pairedBindings.map(name => [name, textOf(rows, name)]));
  if (!ask && !rows.some(row => pairedBindings.includes(row.name))) {
    if (!opens.length) throw refused('business-access-unlinked');
    // An older rer took the link away and the choice still stands: nothing but the choice is left to end.
    return [...[...pairedBindings, BUSINESS_ASK].map(binding => ({binding, plain:true})), ...opens];
  }
  const link = ask ? ask.link : given;
  if (!link || pairedBindings.some(name => !link[name]?.trim())) throw refused('business-access-unreadable-link');
  return [...opens, ...pairedBindings.map(binding => ({binding, value:enter ? link[binding] : undefined, plain:true})),
    {binding:BUSINESS_ASK, value:enter ? undefined : askSetting(link, {carriesWords:access === 'ask-with-words', since}), plain:true}];
}

/** What the version that serves says of itself, in words it shows to anybody. */
const answered = (address, fetch, signal) => fetch(new URL('/.well-known/oauth-protected-resource', address), {redirect:'error', signal:combinedSignal(signal, AbortSignal.timeout(30_000))})
  .then(response => response.ok ? response.json() : null).catch(() => null);

/** Everything that would shut the owner out or stop the tool's mail, read before anything is written. */
async function checkWayIn({api, state, live, origin, fetch, signal}) {
  const rows = live.version.resources.bindings, held = name => rows.find(row => row.name === name);
  if (!(await answered(state.receipt.origin ?? origin, fetch, signal))?.rer_business_access) throw refused('business-access-unsupported');
  // A mailbox of ours takes the customers' mail in and sends the answers: without the relay, both would stop.
  const mailbox = held('RER_MAILBOX_ID');
  if (mailbox && (mailbox.type !== 'plain_text' || mailbox.text.trim())) throw refused('business-access-our-mailbox');
  const owner = await recordedOwner(api, state, live, origin);
  // A provider the owner chose, with what it sends by. One bound as a secret cannot be read, so it does not count.
  const provider = held('MAIL_PROVIDER')?.text?.trim(), sends = ['EMAIL', 'MAIL_API_KEY', 'EMAIL_API_KEY'].some(held);
  const mails = ['resend', 'sendgrid', 'cloudflare', 'mailgun'].includes(provider) && sends && held('MAIL_MODE')?.text?.trim() !== 'off';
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

async function askingDatabases(api, state, live) {
  const found = [];
  for (const {id} of boundDatabases(state, live)) if ((await query(api, id, "SELECT 1 FROM sqlite_master WHERE type='table' AND name='agent_door_business_asks'"))[0].results.length) found.push(id);
  return found;
}

/** Where the choice stands by its secret alone (an older rer dropped the variable, or the tool's own command made it), Cloudflare does
 * not give it back: the tool says whether it holds, and its database since when. Undefined where the Business may enter. */
async function standingSince({api, state, worker, origin, fetch, signal}) {
  const says = (await answered(state.receipt?.origin ?? origin, fetch, signal))?.rer_business_access;
  if (!says || says === 'enter') return;
  for (const id of await askingDatabases(api, state, await activeWorker(api, worker))) {
    const since = (await query(api, id, 'SELECT since FROM agent_door_business_asks WHERE id=1'))[0].results[0]?.since;
    if (since > 1) return since;
  }
}

/** How long the tool still looks whether it has to end everything once more (business-access/begin.ts). */
const spreadsFor = 15 * 60_000;
const spreads = since => Date.now() - since <= spreadsFor;
/** What a tool says else of it ended, for the owner's terminal: one plain sentence or two, or nothing. */
const sentence = value => typeof value === 'string' && value.length <= 1000 && !/[\u0000-\u001f\u007f-\u009f]/.test(value) && value.trim() || undefined;
/** While the new version spread, one that still trusted the Business could let somebody in once more. The tool ends all that was
 * given out at the first request after `since` changes, so it is changed here, now that the new version answers. That request is made
 * here too: a tool may give the owner something new as it ends the old, a secret to copy, and once rer is done that must be the last one.
 * Returns what the tool itself says else ended. */
async function endAgain({api, state, live, since, ask, wait}) {
  const databases = spreads(since) ? await askingDatabases(api, state, live) : [];
  const set = (to, from) => Promise.all(databases.map(id => query(api, id, `UPDATE agent_door_business_asks SET since=${to} WHERE id=1 AND since=${from}`)));
  await set(0, since);
  for (let tries = 1; ; tries++) {
    const says = await ask(), left = await Promise.all(databases.map(async id => (await query(api, id, 'SELECT 1 FROM agent_door_business_asks WHERE id=1 AND since=0'))[0].results.length));
    if (!left.some(Boolean)) return sentence(says?.rer_business_access_ends);
    // The new version answered and left it: by its clock that time is over. A copy of it that starts later would still end everything,
    // with what the owner has made by then, so the time goes back.
    if (says?.rer_business_access && says.rer_business_access !== 'enter') { await set(since, 0); return sentence(says.rer_business_access_ends); }
    if (tries === 10) throw refused('business-access-not-ended');
    await wait();
  }
}

/** One change, also after a run that was cut off: that one's version is finished first, and then this one is made from what serves. */
export async function ownerBusinessAccess(options) {
  const {pendingSecret, receipt} = await readOwnerState(options.statePath, options.target), cutOff = pendingSecret || receipt?.health?.ok === false;
  const result = await changeAccess({...options, resumes:Boolean(pendingSecret)}).catch(error => {
    if (!pendingSecret || error.message !== 'business-access-moved') throw error;
    return changeAccess({...options, entered:error.entered});
  });
  // The owner has not yet read what a cut-off run did.
  return cutOff || result.ended ? {...result, unchanged:false} : result;
}

/** `entered`: the Business could still enter when this command began, and the version of a cut-off run has just taken over. */
async function changeAccess({api: provider, target, statePath, access, declaration, resumes = false, entered = false, fetch = globalThis.fetch, notice, ...rest}) {
  if (!businessAccessValues.includes(access)) throw refused('usage');
  // A page Worker of its own holds the link as well, and this changes the app's Worker only.
  if (declaration.publicWorker) throw refused('business-access-page-worker');
  const api = withScopeHints(provider), enter = access === 'enter';
  const settings = await workerSettings(api, target.worker), rows = settings?.bindings ?? [];
  if (enter && !resumes && !asksOnly(rows) && !locked(rows) && rows.some(row => row.name === pairedBindings[0])) return {access, worker:target.worker, unchanged:true, link:wholeLink(rows)};
  const bySecret = !enter && !asksOnly(rows) && locked(rows) ? await standingSince({api, state:await readOwnerState(statePath, target), worker:target.worker, origin:target.origin, fetch, signal:rest.signal}) : undefined;
  // A change that keeps the Business out keeps its time, so nothing the owner made under it ends. One that waited too long to be
  // finished gets a new time: the tool no longer looks at the old one.
  const stood = readAsk(textOf(rows, BUSINESS_ASK))?.since ?? bySecret, since = stood && !(entered && !spreads(stood)) ? stood : Date.now();
  const changes = businessAccessChanges(rows, access, since), seen = JSON.stringify(linkRows(rows));
  const end = pairingEnd({origin:target.origin, notice}), keptOut = held => asksOnly(held) || bySecret !== undefined;
  let owner, before = entered;
  const pairing = {
    others:() => [], finishing:() => false, keepsProof:true, ...(enter ? {} : {locks:accessSecret(access, since)}),
    adopt:end.adopt,
    async check(_api, state, live) {
      const held = live.version.resources.bindings;
      // An interrupted run of this command is finished first; then what it changes is read again.
      if (state.pendingSecret) before = !keptOut(held);
      else {
        if (JSON.stringify(linkRows(held)) !== seen || before && !spreads(since)) throw refused('business-access-moved', {entered:before});
        // Recorded with the change and until it is finished: a run cut off at any point still has to end what was given out.
        if (!enter && (entered || !keptOut(held))) state.endsBusinessAccess = since;
      }
      if (!enter && !asksOnly(held)) owner = await checkWayIn({api, state, live, origin:target.origin, fetch, signal:rest.signal});
      return [];
    },
    endsInstallerKey:(key, live) => !enter && end.endsInstallerKey(key, live),
    async finish(_api, state, live) {
      const ended = !enter && state.endsBusinessAccess === since;
      const alsoEnds = ended ? await endAgain({api, state, live, since, wait:() => pause(2000, rest.signal),
        ask:() => answered(state.receipt.origin ?? target.origin, fetch, rest.signal)}) : undefined;
      delete state.endsBusinessAccess;
      return {owner:owner?.email, ended, alsoEnds};
    },
  };
  const result = await ownerSecret({api:provider, target, statePath, changes, pairing, fetch, notice, ...rest});
  return {...result, access, link:enter ? Object.fromEntries(changes.filter(change => change.value).map(({binding, value}) => [binding, value])) : undefined};
}
const linkRows = rows => rows.filter(row => [BUSINESS_ASK, BUSINESS_ACCESS, installerKeys].includes(row.name) || pairedBindings.includes(row.name))
  .map(({name, type, text}) => [name, type, text ?? null]).sort(([a], [b]) => a < b ? -1 : 1);
