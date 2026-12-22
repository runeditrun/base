#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { join as path } from 'node:path';
import { parseArgs } from 'node:util';
import { readAnswers, Refused } from './answers.mjs';
import { join } from './join.mjs';
import { page } from './page.mjs';

const usage = 'node modules/switch-on-page/cli.mjs --out PRIVATE_FOLDER [--timezone Area/City] ANSWER.json...';

function options() {
  let parsed;
  try { parsed = parseArgs({ allowPositionals: true, options: { out: { type: 'string' }, timezone: { type: 'string' } } }); } catch { throw new Refused(`Usage: ${usage}`); }
  const { values, positionals: files } = parsed, timeZone = values.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!values.out || !files.length) throw new Refused(`Usage: ${usage}`);
  try { new Intl.DateTimeFormat('en-GB', { timeZone }); } catch { throw new Refused('Give a timezone such as Australia/Sydney.'); }
  return { out: values.out, files, timeZone };
}

function save(folder, now, timeZone, text) {
  const stamp = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'medium' }).format(now).replace(' ', '-').replaceAll(':', '');
  const name = `before-you-switch-on-${stamp}.html`;
  // Never over an existing file, whose readers could be anyone.
  try { writeFileSync(path(folder, name), text, { mode: 0o600, flag: 'wx' }); } catch (error) { throw new Refused(`The page could not be written to that folder (${error.code}).`); }
  return name;
}

try {
  const { out, files, timeZone } = options(), now = new Date();
  const texts = files.map((file, index) => {
    try { return readFileSync(file, 'utf8'); } catch (error) { throw new Refused(`File ${index + 1} cannot be read (${error.code}).`); }
  });
  const joined = join(readAnswers(texts)), { tools, support, parts, evidence, plan, sends, letterRows, met, held, unknown, checked, perhaps, needs } = joined, { letters, sales } = tools;
  const name = save(out, now, timeZone, page(joined, { now, timeZone })), noted = part => parts[part].notes.length, unsure = (support?.perhaps ?? 0) + perhaps.sales + perhaps.letters;
  // Counts only. What the answers hold is customer text.
  console.log([
    `Wrote ${name}`,
    tools.support ? `HappyToHelp: ${tools.support.totals.turns} messages, ${tools.support.totals.looked_at} looked at, ${tools.support.turns.length} in the saved pages${support.totals.missing ? `, ${support.totals.missing} recorded but not in them` : ''}` : 'HappyToHelp: not given',
    letters ? `Mango: ${letters.totals.proposed.messages} letters, log ${letters.totals.outside.loaded ? 'loaded' : 'not loaded'}, needs list ${letters.needs ? 'given' : 'not given'}` : 'Mango: not given',
    sales ? `Orbit: ${plan.sends} planned emails to ${plan.people.length} people, ${sales.logs.length} logs${plan.unread ? `, ${plan.unread} emails not returned` : ''}` : 'Orbit: not given',
    evidence ? `Your own notes: ${noted('support')} that came in, ${noted('sales')} to prospects, ${noted('letters')} to subscribers, ${noted('customers')} to customers. ${support?.both ?? 0} also in HappyToHelp and counted once, ${unsure} perhaps in a tool too` : 'Your own notes: not given',
    support ? `Customer messages: ${support.totals.turns} in all, ${support.totals.looked_at} looked at, ${support.totals.reply} would be answered, ${support.totals.unknown} with an unknown outcome` : 'Customer messages: none given',
    `Messages to one person: ${checked} in all, ${sends.filter(send => send.state === 'met').length} met another message, ${unknown} not known, ${sends.filter(send => send.state === 'none').length} nothing found. Letters to a list: ${letterRows.length}`,
    `People reached more than once: ${joined.anonymous ? 'up to ' : ''}${met.length}. Held back: ${held.length}. Needs: ${needs.length}`,
  ].join('\n'));
} catch (error) {
  // A failure of this command's own still says where, without a message that could quote an answer.
  console.error(error instanceof Refused ? error.message : `This command failed: ${error.name}\n${String(error.stack).split('\n').filter(line => /^\s+at /.test(line)).join('\n')}`);
  process.exitCode = 1;
}
