import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { example } from '../example/make.mjs';

const cli = join(import.meta.dirname, '../cli.mjs');

test('saved answers of the tools become one private page that counts each person, message and need once and keeps the unknown apart', t => {
  const root = mkdtempSync(join(tmpdir(), 'switch-on-page-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = answers => {
    const folder = mkdtempSync(join(root, 'run-')), out = mkdtempSync(join(root, 'out-'));
    const files = Object.entries(answers).map(([name, answer]) => { const file = join(folder, name); writeFileSync(file, typeof answer === 'string' ? answer : JSON.stringify(answer)); return file; });
    const result = spawnSync(process.execPath, [cli, '--out', out, '--timezone', 'UTC', ...files], { encoding: 'utf8' }), [name] = readdirSync(out);
    return { ...result, name, mode: name && statSync(join(out, name)).mode & 0o777, page: name && readFileSync(join(out, name), 'utf8') };
  };
  const all = example();

  const whole = run(all);
  assert.equal(whole.status, 0, whole.stderr);
  assert.match(whole.name, /^before-you-switch-on-\d{4}-\d{2}-\d{2}-\d{6}\.html$/);
  assert.equal(whole.mode, 0o600);
  // Counted by hand from the example. Replies: 220. Prospect emails: 25, of which Orbit holds back 2.
  // Met: 25 replies a script had answered, 2 replies and 1 prospect email across tools, 4 prospects already written to.
  assert.match(whole.stdout, /243 in all, 32 met another message, 124 not known, 87 nothing found/);
  // 10 shoppers answered twice, 2 across tools, 4 prospects. Held: 30 refunds and Orbit's 2.
  assert.match(whole.stdout, /more than once: 16\. Held back: 32\./);
  assert.doesNotMatch(whole.stdout + whole.stderr, /@|Grace|Castro|refund|order/i, 'the command prints counts, never what the answers hold');
  const needs = whole.page.match(/<ol class="needs">.*?<\/ol>/s)[0];
  assert.equal(needs.match(/how much I may refund/gi).length, 1, 'three tools named one need, so the owner reads it once');
  assert.match(needs, /refund without asking\.<\/bdi> <span class="quiet">Your agent asks this for HappyToHelp, Mango and Orbit, 30 messages/);
  assert.ok(whole.page.includes('&#60;script&#62;document.title'), 'the words of a message stay text');
  assert.doesNotMatch(whole.page, /<script|<img|<link|\son\w+="|url\(/i, 'nothing runs and nothing is loaded');

  // The same page read twice adds nothing.
  assert.equal(run({ ...all, again: all['happytohelp-looked-1'], plan: all['orbit-plan'] }).stdout.split('\n').slice(1).join('\n'), whole.stdout.split('\n').slice(1).join('\n'));

  // One tool, without a log: unknown stays unknown, and the page says what it leaves out.
  const plan = all['orbit-plan'], bare = { ...plan, logs: [], coverage: null, people: plan.people.map(person => ({ ...person, standing: 'unknown', actual: [] })) };
  const alone = run({ bare });
  assert.match(alone.stdout, /23 in all, 0 met another message, 23 not known, 0 nothing found/);
  assert.match(alone.page, /says nothing about your replies to customers and letters to subscribers/);
  assert.match(alone.page, /No log was loaded/);

  // Two pages short, the missing replies count as not known.
  const { 'happytohelp-looked-1': _first, 'happytohelp-looked-2': _second, ...short } = all;
  assert.match(run(short).stdout, /40 recorded but not in them[\s\S]*243 in all/);

  // Without the ticket list nobody knows whether two tickets are one person.
  const nameless = run(Object.fromEntries(Object.entries(all).filter(([name]) => name.startsWith('happytohelp-looked'))));
  assert.match(nameless.page, /Up to 25 people would have heard from you more than once/);

  for (const broken of [{ plan: 'Grace Castro wrote this' }, { plan: { ...plan, people: [{ ...plan.people[0], standing: 'Grace Castro' }] } }]) {
    const refused = run(broken);
    assert.equal(refused.status, 1);
    assert.equal(refused.name, undefined);
    assert.match(refused.stderr, /^File 1/);
    assert.doesNotMatch(refused.stderr, /Grace/);
  }
});
