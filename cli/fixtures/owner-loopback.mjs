import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { ownerEntryReady } from '../owner-entry-ready.mjs';
import { localResolverRule, loopbackEntry, routeLoopback } from '../owner-loopback.mjs';

export async function checkOwnerLoopback(chromium) {
 assert.ok(loopbackEntry(new URL('http://[::1]:8080/')));
 assert.ok(!loopbackEntry(new URL('https://example.test/')));
 const scratch = await mkdtemp(join(tmpdir(), 'owner-network-'));
 const log = join(scratch, 'net.json');
 const visits = [];
 const other = createServer((req, res) => { visits.push('foreign'); res.end(); });
 const server = createServer(async (req, res) => {
  visits.push(req.method + ' ' + req.url);
  if (req.url === '/outside') {
   res.writeHead(302, { Location: 'http://127.0.0.1:' + other.address().port + '/' });
  } else if (req.url === '/entry' && req.method === 'POST') {
   let body = '';
   for await (const chunk of req) body += chunk;
   if (body === 'fixture') res.setHeader('Set-Cookie', 'owner=local; Path=/; HttpOnly');
   else res.statusCode = 400;
  } else if (req.url === '/entry') {
   res.setHeader('Content-Type', 'text/html');
   res.write('<script>fetch("/entry", {method:"POST",body:location.hash.slice(1)}).then(r=>{if(r.ok)location.replace("/next")})</script>');
  } else if (req.url === '/next') {
   res.writeHead(302, { Location: '/owner' });
  } else if (req.url === '/owner' && req.headers.cookie === 'owner=local') {
   res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Encoding': 'gzip' });
   res.write(gzipSync('<main>Local owner<div role="progressbar" aria-label="Setup" aria-valuenow="3" aria-valuemax="5" style="width:100px;height:8px"></div></main>'));
  } else res.statusCode = 401;
  res.end();
 });
 try {
  for (const listener of [server, other]) {
   listener.listen(0, '127.0.0.1');
   await once(listener, 'listening');
  }
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ headless: true, args: [
   '--use-mock-keychain', '--password-store=basic', localResolverRule, '--log-net-log=' + log,
  ] });
  try {
   const page = await browser.newPage();
   await routeLoopback(page, origin, AbortSignal.timeout(30000));
   await page.goto(origin + '/entry#fixture');
   await page.waitForURL(origin + '/owner');
   assert.equal(await page.locator('main').innerText(), 'Local owner');
   await assert.rejects(page.goto(origin + '/outside'), /net::ERR_FAILED/);
   assert.deepEqual(visits, ['GET /entry', 'POST /entry', 'GET /next', 'GET /owner', 'GET /outside']);
  } finally { await browser.close(); }
  // The start's own check: a finished page that shows how far something has come is ready.
  await ownerEntryReady(fileURLToPath(new URL('../../default-seed', import.meta.url)), origin + '/entry#fixture', AbortSignal.timeout(60000));
  const { constants, events } = JSON.parse(await readFile(log, 'utf8'));
  const types = constants.logEventTypes;
  assert.ok(events.length && Number.isInteger(types.UDP_CONNECT));
  const forbidden = ['UDP_CONNECT', 'TCP_CONNECT', 'HOST_RESOLVER_MANAGER_IPV6_REACHABILITY_CHECK'];
  for (const name of forbidden) {
   assert.ok(Number.isInteger(types[name]), name);
   assert.equal(events.filter(e => e.type === types[name]).length, 0, name);
  }
 } finally {
  for (const listener of [server, other]) { listener.close(); listener.closeAllConnections(); }
  await rm(scratch, { recursive: true, force: true });
 }
}
