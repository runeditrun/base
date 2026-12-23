import { createHash, randomUUID, webcrypto } from 'node:crypto';
import { open, readFile, rm, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { signJws } from '../modules/agent-door/conformance/crypto.mjs';

const usage = `Usage:
  rer agent-grant key --out <private-key.json>
      Make an installer key. Writes the private key (mode 0600, never overwritten) and prints the
      key ring to set as the Worker secret RER_AGENT_INSTALLER_KEYS when deploying the installation.
  rer agent-grant issue --origin <app origin> --key <private-key.json> --job <id> --scope "<scope ...>"
      --agent-id <id> --agent-name <name> [--expires-in <seconds>] --out <grant.json>
      Grant the installing agent the tool's own scoped grant for one declared job. Writes the grant,
      with its bearer token, to --out (mode 0600) and prints it without the token.`;

const fail = message => { process.stderr.write(`${message}\n${usage}\n`); return 2; };
const kidOf = jwk => createHash('sha256').update(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y })).digest('base64url').slice(0, 22);

export async function agentGrantCommand(argv, { fetch = globalThis.fetch, log = text => process.stdout.write(`${text}\n`) } = {}) {
  const [verb, ...rest] = argv;
  let values;
  try {
    ({ values } = parseArgs({ args: rest, strict: true, options: {
      out: { type: 'string' }, origin: { type: 'string' }, key: { type: 'string' }, job: { type: 'string' }, scope: { type: 'string' },
      'agent-id': { type: 'string' }, 'agent-name': { type: 'string' }, 'expires-in': { type: 'string' },
    } }));
  } catch (error) { return fail(error.message); }
  if (!values.out) return fail('--out is required.');
  if (verb === 'key') {
    const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const priv = await webcrypto.subtle.exportKey('jwk', pair.privateKey), pub = await webcrypto.subtle.exportKey('jwk', pair.publicKey);
    const kid = kidOf(pub);
    await writeFile(values.out, JSON.stringify({ kid, jwk: priv }) + '\n', { mode: 0o600, flag: 'wx' });
    log(JSON.stringify({ [kid]: { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y } }));
    return 0;
  }
  if (verb !== 'issue') return fail('Choose key or issue.');
  for (const name of ['origin', 'key', 'job', 'scope', 'agent-id', 'agent-name']) if (!values[name]) return fail(`--${name} is required.`);
  const origin = new URL(values.origin).origin, expiresIn = Number(values['expires-in'] ?? 30 * 86400);
  const { kid, jwk } = JSON.parse(await readFile(values.key, 'utf8'));
  const privateKey = await webcrypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const iat = Math.floor(Date.now() / 1000);
  const request = await signJws(privateKey, kid, 'rer-agent-installer-grant+jwt', {
    v: 1, aud: `${origin}/api/rer/agent-grants`, job: values.job, scope: values.scope.trim().split(/\s+/).join(' '),
    agent: { id: values['agent-id'], name: values['agent-name'] }, expires_in: expiresIn, iat, exp: iat + 60, jti: randomUUID(),
  });
  // Claim the output file before minting, so a live token is never lost to an existing file.
  const out = await open(values.out, 'wx', 0o600);
  let kept = false;
  try {
    const response = await fetch(`${origin}/api/rer/agent-grants`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ request }) }).catch(() => null);
    if (!response) {
      process.stderr.write(`No answer from the app at ${origin}, so no grant was made. Start it (rer dev or rer preview), or check --origin, then run the same command again.\n`);
      return 1;
    }
    const body = await response.json().catch(() => null);
    if (response.status !== 201 || !body?.grant?.token) {
      process.stderr.write(`Grant refused: HTTP ${response.status} ${body?.code ?? ''}\n`);
      return 1;
    }
    await out.writeFile(JSON.stringify(body.grant) + '\n');
    kept = true;
    const { token: _token, ...shown } = body.grant;
    log(JSON.stringify(shown));
    return 0;
  } finally {
    await out.close();
    if (!kept) await rm(values.out, { force: true });
  }
}
