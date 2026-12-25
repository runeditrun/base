// An owner signed in to Cloudflare on this computer: a stand-in Wrangler in the checkout holds the login, and the fake
// account behind `provider` takes only its present token.
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const program = `import { appendFileSync, readFileSync } from 'node:fs';
const file = process.env.FIXTURE_OWNER_LOGIN, { token } = JSON.parse(readFileSync(file, 'utf8'));
appendFileSync(file + '.calls', process.argv.slice(2).join(' ') + '\\n');
if (Object.keys(process.env).some(name => /^(CLOUDFLARE|CF)_/.test(name))) { console.error('a Cloudflare setting reached Wrangler'); process.exit(9); }
if (!token) { console.error('Not logged in. Please run \`wrangler login\` to authenticate.'); process.exit(1); }
console.log(JSON.stringify({ type: 'oauth', token }));
`;

export async function ownerLogin(t, { root, provider }) {
 const directory = await mkdtemp(join(tmpdir(), 'owner-login-')), file = join(directory, 'login.json');
 t.after(() => rm(directory, { recursive: true, force: true }));
 const login = { tokens: [], used: new Set(), accounts: [{ id: provider.accountId, name: 'Fixture Company' }], expireAt: undefined, ends: false };
 const save = token => writeFileSync(file, JSON.stringify({ token }));
 login.signIn = () => { login.tokens.push(`owner-login-token-${login.tokens.length + 1}`); save(login.tokens.at(-1)); };
 login.asked = () => readFile(`${file}.calls`, 'utf8').then(text => text.trim().split('\n').filter(Boolean).length, () => 0);
 login.signIn();
 process.env.FIXTURE_OWNER_LOGIN = file;
 const wrangler = join(root, 'node_modules/wrangler');
 await mkdir(wrangler, { recursive: true });
 await writeFile(join(wrangler, 'package.json'), JSON.stringify({ name: 'wrangler', type: 'module', bin: { wrangler: 'wrangler.js' } }));
 await writeFile(join(wrangler, 'wrangler.js'), program);
 await appendFile(join(root, '.git/info/exclude'), 'node_modules/\n');
 const account = provider.fetch, refused = () => Response.json({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }, { status: 401 });
 provider.fetch = async (input, init = {}) => {
  const url = new URL(input), token = /^Bearer (owner-login-.*)$/.exec(init.headers?.Authorization)?.[1];
  if (url.origin !== 'https://api.cloudflare.com' || !token) return account(input, init);
  // The login ends at the given write: the next token is Wrangler's to fetch, unless the owner signed out.
  if (init.method && init.method !== 'GET' && login.expireAt !== undefined && login.expireAt-- === 0) {
   login.expireAt = undefined;
   if (login.ends) { login.tokens.push('nobody'); save(undefined); } else login.signIn();
  }
  if (token !== login.tokens.at(-1)) return refused();
  login.used.add(token);
  if (url.pathname === '/client/v4/accounts') return Response.json({ success: true, errors: [], result: login.accounts, result_info: { page: 1, total_pages: 1 } });
  return account(input, { ...init, headers: { ...init.headers, Authorization: `Bearer ${provider.token}` } });
 };
 return login;
}
