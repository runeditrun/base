import assert from 'node:assert/strict';
import { chmod, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Api } from '../business/api.mjs';
import { carryRound } from '../../global/join/carry-asks.mjs';

const words = 'Your refund of 40 is on its way, Ada.';

// Two companies with a tool each, at the network edge. A tool does an answer once; a Business gives an answer out until it has its result.
function standIn(name) {
 const business = `https://${name}-business.test`, tool = `https://${name}-desk.test`, installation = `ins_${name}`;
 return { business, tool, installation, credential: `bz_device_${name}`, key: `rerk_${name}_${'k'.repeat(40)}`, signed: `signed-yes-for-${name}`,
  pressed: false, done: 0, handed: [], reads: [], results: [], loseReply: false };
}
function answer(sides, url, { method, headers, body, redirect }) {
 const { origin, pathname } = new URL(url), said = body && JSON.parse(body), bearer = headers.authorization, reply = (value, status = 200) => Response.json(value, { status });
 assert.equal(redirect, 'error');
 const desk = sides.find(({ tool }) => tool === origin), side = desk ?? sides.find(({ business }) => business === origin);
 if (desk) {
  if (bearer !== `Bearer ${side.key}`) return reply({ code: 'unauthenticated' }, 401);
  if (method === 'GET') return reply({ v: 1, installation: side.installation, asks: side.done ? [] : [{ approval: 'apr_1', words: { title: 'Send a reply', text: words } }] });
  side.handed.push(said.signed);
  if (said.signed !== side.signed) return reply({ code: 'answer_unauthenticated' }, 401);
  const status = side.done ? 'already_executed' : 'executed';
  side.done ||= 1;
  if (side.loseReply) { side.loseReply = false; throw TypeError('fetch failed'); }
  return reply({ v: 1, approval: 'apr_1', answer: 'yes', status });
 }
 assert.equal(bearer, `Bearer ${side.credential}`);
 const at = { installation_id: side.installation, origin: side.tool };
 if (method === 'GET') return reply({ v: 1, tools: [at], answers: side.pressed && !side.results.length ? [{ ...at, approval: 'apr_1', signed: side.signed }] : [] });
 assert.equal(said.installation_id, side.installation);
 (pathname.endsWith('/result') ? side.results : side.reads).push(said.result ?? said.refused ?? said.read);
 return reply({ v: 1 });
}

/** The helper brings a waiting request to the owner's Today and their yes back once, also when a reply is lost, and keeps nothing of it. */
export async function carryAsksChecks(root) {
 const sides = [standIn('ada'), standIn('bob')], lines = [], network = globalThis.fetch, log = console.error, { signal } = new AbortController();
 const companies = await Promise.all(sides.map(async side => {
  const folder = join(root, side.installation), keys = join(folder, 'creds', 'own-keys');
  await mkdir(keys, { recursive: true });
  await writeFile(join(keys, 'desk'), `${side.tool}\n${side.key}\n`, { mode: 0o600 });
  return { api: new Api(side.business, side.credential), folder, signal };
 }));
 const [ada, bob] = sides, round = () => Promise.all(companies.map(company => carryRound(company)));
 globalThis.fetch = async (url, options) => answer(sides, String(url), options);
 console.error = line => lines.push(line);
 try {
  await round();
  assert.deepEqual(sides.map(({ reads }) => reads[0].asks[0].words.text), [words, words]);
  Object.assign(ada, { pressed: true, loseReply: true });
  await round();
  assert.deepEqual([ada.done, ada.results.length, bob.done], [1, 0, 0]);
  await round(); await round();
  assert.deepEqual([ada.handed, ada.results.map(({ status }) => status), ada.reads.at(-1).asks], [[ada.signed, ada.signed], ['already_executed'], []]);
  // A Business that names another company's tool gets neither its words nor this company's key to it.
  const before = bob.reads.length;
  bob.tool = ada.tool;
  await carryRound(companies[1]);
  assert.equal(bob.reads.length, before);
  // A key file others can read is not used, and the owner reads which one.
  await chmod(join(companies[1].folder, 'creds', 'own-keys', 'desk'), 0o644);
  await carryRound(companies[1]);
  assert.match(lines.at(-1), /pack\/own-key desk/);
 } finally { globalThis.fetch = network; console.error = log; }
 for (const { folder } of companies) assert.deepEqual((await readdir(folder, { recursive: true })).sort(), ['creds', 'creds/own-keys', 'creds/own-keys/desk']);
 for (const secret of [words, ...sides.flatMap(({ key, signed, credential }) => [key, signed, credential])]) assert.ok(!lines.join('\n').includes(secret));
}
