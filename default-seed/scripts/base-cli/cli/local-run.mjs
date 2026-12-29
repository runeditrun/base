import { rerInvocation, shared } from './shared.mjs';
import { readFile, rm, stat, utimes } from 'node:fs/promises';
import { uptime } from 'node:os';
import { join, relative } from 'node:path';
import { shellQuote } from './node-runtime-cache.mjs';
import { alive } from '../modules/job-queue/identity.mjs';

// What a local copy tells the people who rely on it: before and at its start,
// how long it runs and what ends it; after an end nobody asked for, that it
// ended, why, and the one command that goes on with the same data.
//
// The server keeps .rer/local/last-run.json while it runs and touches it every
// minute, so an end that ran no code of ours (a restart, a closed terminal, a
// lost process) still leaves the time it was last running. A stop someone asked
// for removes it; reset removes it with the rest of .rer/local.
const FILE = '.rer/local/last-run.json';
const BEAT_MS = 60000;
const count = (value, unit) => `${value} ${unit}${value === 1 ? '' : 's'}`;
const duration = seconds => seconds % 3600 === 0 ? count(seconds / 3600, 'hour') : seconds % 60 === 0 ? count(seconds / 60, 'minute') : count(seconds, 'second');
const at = time => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(time);

// The quiet time that ends a server, or null for none. Declared scheduled work
// is work: without a time the person chose, a copy that has some is not stopped
// for want of visitors. An interval between runs can be longer than any quiet
// limit, so counting each run as a visit would still lose a daily one. A test
// journey keeps the limit, since no server cap counts it.
export const quietLimit = ({ options, crons, journey }) => crons.length && !options.idleChosen && !journey ? null : options.idleTimeout;

function restartCommand(verb) {
 const from = process.env.RER_RESTART_FROM;
 const directory = from && relative(from, process.cwd());
 const cwd = directory ? ` --cwd ${shellQuote(directory.startsWith('-') ? './' + directory : directory)}` : '';
 return `${rerInvocation({ workingDirectory: from })} ${verb}${cwd}`;
}

export function lifetimeNote({ quietSeconds, scheduled, terminal = false }, verb = 'dev') {
 const ends = quietSeconds === null
  ? `This copy runs until someone stops it${terminal ? ' or closes this terminal' : ''}, or this computer restarts.`
  : `This copy stops by itself after ${duration(quietSeconds)} without use, and when ${terminal ? 'this terminal closes or ' : ''}this computer restarts.`;
 const work = !scheduled ? '' : quietSeconds === null
  ? ' Its scheduled work runs only while it does, and not while this computer sleeps.'
  : ' Its scheduled work ends with it and does not count as use.';
 return `${ends}${work} Nothing starts it again by itself: ${restartCommand(verb)} goes on with the same data.`;
}

// A local copy uses the development mail sender, which accepts a message and sends nothing. Where its owner saved a
// provider that sends, the tool's own code decides, so the note does not promise silence.
export async function mailNote({ root, adapter }) {
 const { readSettings } = await shared('adapter-settings.mjs');
 const { file = '.dev.vars', format } = adapter?.hooks?.secrets ?? {};
 const provider = (await readSettings(root, { file, format })).values.MAIL_PROVIDER;
 return !provider || ['development', 'none'].includes(provider) ? silentNote()
  : `This copy has MAIL_PROVIDER=${provider} saved in ${file}. The tool's own code decides whether mail leaves this computer. Set MAIL_PROVIDER=development there to keep it here. To open it as someone you invited: ${rerInvocation()} dev --as THEIR_EMAIL.`;
}
const silentNote = () => `This copy sends no email, even where the app says it does. To open it as someone you invited: ${rerInvocation()} dev --as THEIR_EMAIL. Email goes out from a hosted copy: ${rerInvocation()} deploy.`;

export async function beginRun(root, { owner, mode, scheduled }) {
 const { privateDirectory, writePrivateFile } = await shared('private-files.mjs');
 const path = join(await privateDirectory(root, ['.rer', 'local']), 'last-run.json');
 const record = { owner, mode, scheduled, startedAt: Date.now() };
 await writePrivateFile(path, JSON.stringify(record) + '\n');
 const beat = setInterval(() => { const now = new Date(); void utimes(path, now, now).catch(() => {}); }, BEAT_MS);
 beat.unref();
 return async (reason, details = {}) => {
  clearInterval(beat);
  if (!reason) return rm(path, { force: true });
  await writePrivateFile(path, JSON.stringify({ ...record, ended: { at: Date.now(), reason, ...details } }) + '\n');
 };
}

// The last run of this checkout when it ended without anyone asking, else null.
export async function endedRun(root) {
 const path = join(root, FILE);
 let record, seen;
 try { record = JSON.parse(await readFile(path, 'utf8')); seen = (await stat(path)).mtimeMs; } catch { return null; }
 if (!record?.owner || !Number.isFinite(record.startedAt)) return null;
 const ended = record.ended;
 if (!ended && await alive(record.owner).catch(() => true)) return null;
 const last = ended?.at ?? seen, restarted = (!ended || ended.reason === 'signal') && Date.now() - uptime() * 1000 > last;
 const cause = restarted ? 'this computer restarted'
  : ended?.reason === 'quiet' ? `it had been ${duration(ended.quietSeconds)} without use`
  : ended?.reason === 'failed' ? 'the app stopped with an error'
  : ended?.reason === 'signal' ? 'something on this computer ended its process'
  : 'its process ended without a stop, for example with its terminal';
 return { at: new Date(last).toISOString(), reason: restarted ? 'restarted' : ended?.reason ?? 'lost',
  message: `This copy has not run since ${ended ? '' : 'about '}${at(last)}: ${cause}.${record.scheduled ? ' Its scheduled work has not run since then either.' : ''} What was saved is kept. Go on with the same data: ${rerInvocation()} ${record.mode} --cwd ${JSON.stringify(root)}` };
}

// Once per command, whichever rer process of that command reaches it first.
export async function sayEndedRun(root) {
 if (process.env.RER_ENDED_RUN_SHOWN) return;
 const ended = await endedRun(root);
 if (!ended) return;
 process.stderr.write(`rer: ${ended.message}\n`);
 process.env.RER_ENDED_RUN_SHOWN = '1';
}

export async function forgetEndedRun(root) { if (await endedRun(root)) await rm(join(root, FILE), { force: true }); }
