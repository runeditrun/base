import { refuse } from './errors.mjs';

// What `rer deploy --pair` tells the owner: what ends before they agree, what is left when a run stops halfway, and
// whether the tool has answered its Business.

const quote = value => /^[a-zA-Z0-9_./,:-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\"'\"'")}'`;
/** The command that applies the given pairing and ends exactly these others. */
export const pairCommand = (again, ids = []) => `${again} --pair${ids.length ? ` --end-business ${quote(ids.join(','))}` : ''}`;
const ids = others => others.map(({ installationId }) => installationId);
const named = others => others.map(({ name, business, installationId }) => name || business ? `${name ?? business} (installation ${installationId})` : `installation ${installationId}`).join(' and ');
// Settings or a policy an old Business stored keep the new one out; one that never sent any holds nothing against it.
const neither = (others, text) => others.some(({ stored }) => stored) ? text : '';
const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;

const ending = ({ yeses = 0, waiting = 0, invitations = 0 } = {}) => ['its keys', 'the sign-ins it opened', 'its agent policy',
 many(yeses, 'lasting yes', 'lasting yeses'), many(waiting, 'waiting request', 'waiting requests'),
 ...(invitations ? [many(invitations, 'unaccepted invitation', 'unaccepted invitations')] : [])].join(', ');
const staying = ({ people = 0 } = {}) => `the tool's records and history, everyone's account${people ? ` (${many(people, 'person', 'people')} it added among them: switch an account off in the tool if it should go)` : ''}, opt-outs, settings changed in the tool itself, and agent keys made there`;

/** The refusals of a pairing that would end another one, as the owner reads them; undefined for any other failure. */
export function pairingRefusal(error, { again, agreed = [], reason }) {
 if (error.otherPairings) {
  const who = named(error.otherPairings), command = pairCommand(again, ids(error.otherPairings));
  return refuse(`${error.trusted ? `This tool trusts the pairing lines you gave, but it is still bound to ${who}. The change to the new Business is half finished${neither(error.otherPairings, ', and until it is finished the tool accepts neither')}.` : `This tool is paired with ${who}, and the pairing lines you gave are for another Business.`} This run changed nothing.
If you agree, ${who} and its agents lose all access to this tool. This ends: ${ending(error.contents)}.
This stays: ${staying(error.contents)}.
To agree, run: ${command}`);
 }
 if (error.message === 'pairing-owner-mismatch') return refuse('This tool is paired with another Business, and the pairing lines you gave name an owner who is not the owner of this tool. Nothing was changed. Make the pairing in the Business that belongs to this tool\'s owner, with the email address they sign in to the tool with, then run the same command again.');
 if (error.message === 'pairing-move-needs-owner') return refuse(`This tool is paired with another Business, and this command runs on access a Business gave. Only the tool's owner can end a pairing. Nothing was changed. The owner runs ${pairCommand(again)} with their own Cloudflare token, outside a Business grant: it says first what ends.`);
 if (error.pairingUnfinished) return refuse(`Half finished: this tool now trusts only the new pairing, so ${named(error.pairingUnfinished)} is refused, but rer could not confirm that what it left in the tool has ended (${reason}).${neither(error.pairingUnfinished, ' Until it has, the tool accepts neither Business.')} Finish it with: ${pairCommand(again, agreed)}`);
}

/** What one finished `--pair` did, and whether the tool has answered this Business yet. */
export function pairingOutcome(result, { again }) {
 const lines = [];
 if (result.ended.length) lines.push(`Ended the pairing with ${named(result.ended)}: ${ending(result.contents)}. Kept: ${staying(result.contents)}.`);
 const check = `${pairCommand(again)}`;
 if (result.answered) lines.push(`The pairing is complete: the tool has answered ${result.name ?? result.business} (settings revision ${result.rev}).`);
 else if (result.stopped) lines.push('The pairing is not complete: this Business stopped its link to the tool, and a stop is final for that installation. Make a new pairing in Business, then run the same command with its lines.');
 else if (!result.keepsBinding) lines.push('This tool keeps no Business settings, so rer cannot see whether it has answered the Business.');
 else lines.push(`The pairing is not complete yet: the tool is waiting for the first settings this Business signs for it. Once the Business has sent them, ${check} says so and changes nothing.`);
 return lines;
}

/** What `--unpair` ended of the Business's rules for agents, what stays, and where the owner reads the rules that apply. */
export function policyOutcome({ door, ended, origin }) {
 if (!door) return [];
 return [...(ended ? [`The Business's rules for agents have ended${ended.waiting ? `, and so ${ended.waiting === 1 ? 'has the request its agents were waiting on' : `have the ${ended.waiting} requests its agents were waiting on`}` : ''}.`] : []),
  `This tool's own rules for agents apply now: check them at ${origin}/agents. Agent keys made there still work, and what those agents asked still waits for an answer there.`];
}

/** Why the Business's rules are still stored after its access has ended. */
export function policyUnfinished(error, { again, deploy, reason }) {
 const worker = error.resource?.replace('worker:', '');
 if (error.message === 'still-paired') return refuse(`The Business's rules for agents were kept, because the Worker ${worker} still holds a Business pairing. If this tool was paired again just now, that is right and nothing is left to do. If not, run ${deploy}, which takes the pairing off every Worker of this tool, then ${again}.`);
 if (error.message === 'owned-resource-replaced') return refuse(`The Business's rules for agents were kept, because the Worker ${worker} changed while this ran. Look in Cloudflare who changed it. If no Business is paired there, finish with: ${again}`);
 return refuse(`The Business has no access to this tool any more, but rer could not confirm that its rules for agents have ended there too (${reason}). Until they have, your own agents can be refused, or act by rules that are no longer shown. Finish it with: ${again}`);
}

/** A full deploy whose Worker trusts one Business while the tool is still bound to another. */
export const pairingHalfFinished = (others, again) => `The pairing is half finished: this Worker trusts the Business in its pairing lines, but the tool is still bound to ${named(others)}${neither(others, ', so it accepts neither')}. Finish it with ${pairCommand(again, ids(others))}, with the trust_env_file app.pair gives as its --env-file. That ends ${named(others)}'s access to this tool.`;
