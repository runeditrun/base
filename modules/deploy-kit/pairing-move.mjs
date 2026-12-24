import { randomUUID } from 'node:crypto';
import { assert } from './validation.mjs';
import { query } from './migrations.mjs';
import { literal } from './migration-ledger.mjs';
import { boundDatabases, claimedOwnerEmail } from './owner-signin.mjs';
import { checkPairingIdentity, pairingMismatch } from './pairing-identity.mjs';
import { installerKeys } from './owner.mjs';

// The tool itself remembers the Business it answered: the signed settings and the agent policy it stored. New trust on
// the Worker does not change that, so moving a tool to another Business also ends what the first one left in its database.
// Whoever deployed this Worker may do it, as rer signin does: with the same Cloudflare credentials, under the record's lock.

const issuerName = 'RER_OWNER_CLAIM_ISSUER', installationName = 'RER_OWNER_CLAIM_INSTALLATION_ID';
const tables = ['bs_settings','bs_team','bs_logo','bs_audit','agent_door_state','agent_door_standing_approvals','agent_door_approvals',
  'agent_door_installer_grants','oa_operators','oa_tokens','oa_sessions','oa_auth_audit','oa_business_opens','oc_owner_claims'];
const first = async (api, id, sql) => (await query(api, id, sql))[0].results[0];
const count = async (api, id, held, needs, sql) => needs.every(name => held.has(name)) ? (await first(api, id, `SELECT count(*) AS n FROM ${sql}`)).n : 0;

/** The binding stored in the recorded Worker's own database, or null for a tool that keeps none. */
async function storedBinding(api, state, live) {
  const found = [];
  for (const {id} of boundDatabases(state, live)) {
    const rows = (await query(api, id, `SELECT name, sql FROM sqlite_master WHERE type='table' AND name IN (${tables.map(literal).join(',')})`))[0].results;
    const held = new Map(rows.map(row => [row.name, row.sql]));
    if (held.has('bs_settings') || held.has('agent_door_state')) found.push({database:id, held});
  }
  if (!found.length) return null;
  assert(found.length === 1, 'pairing-database-ambiguous');
  const [{database, held}] = found, part = (path, name) => `json_extract(document,'$.${path}') AS ${name}`;
  const settings = held.has('bs_settings') ? await first(api, database, `SELECT rev, stopped, ${part('iss','issuer')}, ${part('sub','installationId')}, ${part('business','business')},
    ${part('email','email')}, ${part('values.display_name','name')} FROM bs_settings WHERE singleton=1`) : undefined;
  const policy = held.has('agent_door_state') ? await first(api, database, `SELECT json_extract(envelope,'$.iss') AS issuer, json_extract(envelope,'$.sub') AS installationId,
    json_extract(envelope,'$.business') AS business FROM agent_door_state WHERE id=1 AND envelope IS NOT NULL`) : undefined;
  return {database, held, settings, policy};
}

/** Every pairing other than the given one that this tool still holds: stored in its database, on the serving Worker, in
 * the record, in a change that has not settled, or agreed to end by a move that has not finished. */
function otherPairings(given, {recorded = {}, serving = {}, pending = {}}, stored, {earlier, ending = []} = {}) {
  const others = new Map();
  const add = (issuer, installationId, more = {}) => {
    if (typeof installationId !== 'string' || !installationId.trim() || installationId === given[installationName] && (!issuer || issuer === given[issuerName])) return;
    others.set(installationId, {...others.get(installationId), installationId, ...Object.fromEntries(Object.entries(more).filter(([, value]) => value))});
  };
  for (const row of [stored?.policy, stored?.settings]) {
    if (row && row.installationId !== earlier?.subject) add(row.issuer, row.installationId, {business:row.business, name:row.name, stored:true});
  }
  for (const vars of [recorded, serving, pending]) add(vars[issuerName], vars[installationName]);
  for (const installationId of ending) add(undefined, installationId);
  return [...others.values()];
}
const samePairing = (vars, given) => vars[issuerName] === given[issuerName] && vars[installationName] === given[installationName];
const trustSubject = vars => { try { return JSON.parse(vars.RER_BUSINESS_TRUST).subject; } catch { return undefined; } };

/** An installed trust from before app.pair may name this same installation by another subject, which the settings the tool
 * stored keep until the next ones arrive. The record remembers it once a newer trust has replaced that one. */
function earlierSubject(given, {recorded = {}, serving = {}}, state) {
  const installationId = given[installationName];
  for (const vars of [serving, recorded]) {
    const subject = samePairing(vars, given) && trustSubject(vars);
    if (subject && subject !== installationId) return {installationId, subject};
  }
  return state.earlierSubject?.installationId === installationId ? state.earlierSubject : undefined;
}

/** The new pairing names the owner it speaks for. One that names somebody else must not end the Business this tool has. */
async function assertOwnerPairing(api, state, live, given, stored) {
  let email;
  try { ({email} = JSON.parse(given.RER_BUSINESS_TRUST)); } catch { return; }
  const known = [await claimedOwnerEmail(api, state, live), stored?.settings?.email].filter(value => typeof value === 'string' && value.trim()).map(value => value.trim().toLowerCase());
  if (typeof email === 'string' && known.length && !known.includes(email.trim().toLowerCase())) throw new Error('pairing-owner-mismatch');
}

/** What the owner is told before agreeing: how much ends with the stored binding, and how many people stay. */
async function bindingContents(api, {database, held}) {
  const [policy, yeses, waiting, invitations, people] = await Promise.all([
    count(api, database, held, ['agent_door_state'], 'agent_door_state WHERE id=1 AND envelope IS NOT NULL'),
    count(api, database, held, ['agent_door_standing_approvals'], "agent_door_standing_approvals WHERE business<>'' AND revoked_at IS NULL"),
    count(api, database, held, ['agent_door_approvals'], "agent_door_approvals WHERE state='pending' AND json_extract(saved,'$.businessAuthority') IS NOT NULL"),
    count(api, database, held, ['bs_team','oa_operators'], "bs_team t JOIN oa_operators o ON o.id=t.operator_id WHERE o.status='invited'"),
    count(api, database, held, ['bs_team','oa_operators'], "bs_team t JOIN oa_operators o ON o.id=t.operator_id WHERE o.status='active'"),
  ]);
  return {policy, yeses, waiting, invitations, people};
}

/** End every stored binding but the given one's, in one transaction. What belongs to the given pairing is never touched,
 * so repeating this, or replaying an older pairing without the owner's word, does nothing. The company's records, people,
 * history, its own policy and its own agent keys are not part of a binding and stay. */
async function endOtherBindings(api, {database, held}, given, live, now = Date.now()) {
  const mine = column => `json_extract(${column},'$.iss') IS ${literal(given[issuerName])} AND json_extract(${column},'$.sub') IS ${literal(given[installationName])}`;
  const other = column => `${column} IS NOT NULL AND NOT (${mine(column)})`;
  const at = literal(new Date(now).toISOString()), statements = [], has = (...names) => names.every(name => held.has(name));
  const either = whose => [has('bs_settings') && `EXISTS(SELECT 1 FROM bs_settings WHERE singleton=1 AND ${whose('document')})`,
    has('agent_door_state') && `EXISTS(SELECT 1 FROM agent_door_state WHERE id=1 AND ${whose('envelope')})`].filter(Boolean).join(' OR ');
  // A Business that never sent settings or a policy may still have admitted agents: with nothing stored, what is left is its.
  const bound = `${either(other)} OR NOT (${either(mine)})`;
  // The two rows that name the Business go last: until then they say whose the rest is.
  if (has('bs_settings','bs_team','oa_tokens','oa_operators')) statements.push(`UPDATE oa_tokens SET revoked_at=${now} WHERE kind='invite' AND consumed_at IS NULL AND revoked_at IS NULL
    AND operator_id IN (SELECT t.operator_id FROM bs_team t JOIN oa_operators o ON o.id=t.operator_id WHERE o.status='invited') AND (${bound})`);
  // The sign-ins it opened: each Open, and the first one with the owner claim it signed.
  if (has('oa_sessions','oa_auth_audit')) statements.push(`UPDATE oa_sessions SET revoked_at=${now} WHERE revoked_at IS NULL AND (${bound})
    AND EXISTS(SELECT 1 FROM oa_auth_audit a WHERE a.action='owner:business-open' AND a.actor_id=oa_sessions.operator_id AND a.created_at=oa_sessions.created_at)`);
  if (has('oa_sessions','oc_owner_claims')) statements.push(`UPDATE oa_sessions SET revoked_at=${now} WHERE revoked_at IS NULL
    AND id IN (SELECT session_id FROM oc_owner_claims WHERE installation_id<>${literal(given[installationName])})`);
  if (has('oa_business_opens')) statements.push(`DELETE FROM oa_business_opens WHERE ${bound}`);
  if (has('agent_door_standing_approvals')) statements.push(`UPDATE agent_door_standing_approvals SET revoked_at=${at}, revoked_by='rer deploy'
    WHERE revoked_at IS NULL AND business<>'' AND installation<>${literal(given[installationName])}`);
  // The live version no longer holds the old Business's installer key. What that key gave agents ends for good, also for a
  // tool that later goes back. An own key's row and one from a key this Worker still holds are not the Business's.
  const ring = live.version.resources.bindings.find(row => row.name === installerKeys);
  if (has('agent_door_installer_grants') && (!ring || ring.type === 'plain_text')) statements.push(`UPDATE agent_door_installer_grants SET revoked_at=${now}, revoked_by='rer deploy'
    WHERE revoked_at IS NULL AND agent LIKE 'installer:%' AND kid NOT IN (${Object.keys(JSON.parse(ring?.text ?? '{}')).map(literal).join(',') || "''"}) AND (${bound})`);
  // Clearing the policy also refuses every request that waited on that Business's authority.
  if (has('agent_door_state')) statements.push(`UPDATE agent_door_state SET envelope=NULL WHERE id=1 AND ${other('envelope')}`);
  if (has('bs_settings')) {
    const settings = `EXISTS(SELECT 1 FROM bs_settings WHERE singleton=1 AND ${other('document')})`;
    for (const table of ['bs_logo','bs_team']) if (has(table)) statements.push(`DELETE FROM ${table} WHERE ${settings}`);
    if (has('bs_audit')) statements.push(`INSERT INTO bs_audit(actor,action,changed_at) SELECT 'rer deploy','ended',${at} WHERE ${settings}`);
    statements.push(emptySettings(held, `(${other('document')} OR ${namelessStop})`));
  }
  await query(api, database, statements.join(';\n'));
}

// A link stopped before any settings arrived stores no Business, so it would refuse every later one as well.
const namelessStop = 'stopped=1 AND document IS NULL';
const emptySettings = (held, where) => `UPDATE bs_settings SET rev=0, document=NULL, applied_at=NULL, stopped=0, token=${literal(randomUUID())}${/\bowner_id\b/.test(held.get('bs_settings')) ? ', owner_id=NULL' : ''}
      WHERE singleton=1 AND ${where}`;

/** Whether the tool has answered this Business: it stored settings the Business signed for this pairing. */
function answeredBinding(given, stored) {
  const row = stored?.settings;
  if (row?.installationId !== given[installationName] || row.issuer !== given[issuerName]) return {answered:false, stopped:Boolean(row?.stopped)};
  return {answered:!row.stopped, stopped:Boolean(row.stopped), business:row.business, name:row.name, rev:row.rev};
}

/** One `rer deploy --pair`, under the record's lock. `check` runs before anything is written: it refuses while the tool
 * holds another pairing the owner has not agreed (`agreed`: installation IDs) to end. `finish` runs once the version
 * that trusts the given pairing is live and healthy: from there the old Business is refused by the Worker, so ending its
 * binding cannot race with it, and a run that stops in between is finished by the same command. */
export function pairingMove({given, originVar, targetOrigin, agreed = [], granted = false}) {
  let others = [], contents, finishing = false, trusted = false;
  return {
    others: () => others,
    finishing: () => finishing,
    /** Whether the installer key this environment holds goes with the others. One the Business this Worker already trusts
     * made since, while the move was half finished, is that Business's and stays. */
    endsInstallerKey: key => Boolean(others.length && key && !(trusted && key.business && !others.some(({business}) => business === key.business))),
    async check(api, state, live) {
      const held = checkPairingIdentity(given, originVar, state, live, targetOrigin);
      const stored = await storedBinding(api, state, live), earlier = earlierSubject(given, held, state);
      trusted = samePairing(held.serving, given);
      others = otherPairings(given, held, stored, {earlier, ending:state.endingPairings});
      if (earlier) state.earlierSubject = earlier;
      if (!others.length) return [];
      await assertOwnerPairing(api, state, live, given, stored);
      contents = stored ? await bindingContents(api, stored) : undefined;
      // Access a Business handed out proves that Business, never the tool's owner: it is told the same, read with that
      // access, and whatever it names as agreed ends nothing.
      if (granted || others.some(({installationId}) => !agreed.includes(installationId))) {
        const name = others.some(({installationId}) => installationId !== given[installationName]) ? installationName : issuerName;
        throw Object.assign(pairingMismatch(state, name), {otherPairings:others, contents, trusted, granted});
      }
      return others.map(({installationId}) => installationId);
    },
    async finish(api, state, live) {
      finishing = true;
      let stored = await storedBinding(api, state, live);
      if (stored && others.length) {
        await endOtherBindings(api, stored, given, live);
        stored = await storedBinding(api, state, live);
        // A Worker still running somewhere with the old trust can take one last message from the old Business.
        if (otherPairings(given, {}, stored).length) throw new Error('pairing-move-unfinished');
      } else if (stored?.settings?.stopped && !stored.settings.installationId && !trusted && !granted) {
        // After --unpair no other pairing is left to name, but the owner has just made this one.
        await query(api, stored.database, emptySettings(stored.held, namelessStop));
        stored = await storedBinding(api, state, live);
      }
      delete state.endingPairings;
      return {ended:others, contents, keepsBinding:Boolean(stored?.settings || stored?.held.has('bs_settings')), ...answeredBinding(given, stored)};
    },
  };
}

/** The pairing this Worker trusts, when the tool is still bound to another: neither Business is accepted until
 * `rer deploy --pair` ends the old binding. For a full deploy, which never does that by itself. */
export async function unfinishedPairing(api, state, live) {
  const serving = Object.fromEntries((live?.version.resources.bindings ?? []).filter(row => row.type === 'plain_text').map(row => [row.name, row.text]));
  if (!serving[issuerName] || !serving[installationName]) return [];
  return otherPairings(serving, {serving}, await storedBinding(api, state, live), {earlier:earlierSubject(serving, {serving}, state), ending:state.endingPairings});
}
