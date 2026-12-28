import { AsyncLocalStorage } from 'node:async_hooks';

// The owner's own Cloudflare login on this computer, for the length of one command. Its token lives here and in the
// environment object a deploy builds, never in process.env, so the project's build scripts do not inherit it.
// A CLI and a checkout's own copy of this kit are separate modules: both find the one login here.
const storeKey = Symbol.for('rer.deploy.cloudflare-login');
const logins = globalThis[storeKey] ??= new AsyncLocalStorage();

// Wrangler renews its token only once it has expired, so the same token again means Cloudflare refused something else
// (a permission). That answer holds this long before Wrangler is asked again.
const UNCHANGED_MS = 60000;

/** One login: `read` asks Wrangler for its present token, undefined when nobody is signed in any more. */
export function cloudflareLogin({ accountId, token, read }) {
  const tokens = [token], followers = [];
  let renewing, ended = false, unchanged = -Infinity;
  const renewOnce = async () => {
    const next = await read();
    ended = next === undefined;
    if (ended || next === tokens.at(-1)) { unchanged = performance.now(); return false; }
    tokens.push(next);
    for (const follow of followers) follow(next);
    return true;
  };
  return {
    accountId,
    get token() { return tokens.at(-1); },
    get ended() { return ended; },
    holds: value => tokens.includes(value),
    tokens: () => [...tokens],
    /** Hand every token of this command, present and later, to a redactor. */
    follow(add) { followers.push(add); for (const value of tokens) add(value); },
    /** After Cloudflare refused `refused`: true when there is another token to use. */
    async renew(refused) {
      if (refused !== tokens.at(-1)) return true;
      if (performance.now() - unchanged < UNCHANGED_MS) return false;
      return renewing ??= renewOnce().finally(() => { renewing = undefined; });
    },
  };
}

export const withLogin = (login, action) => logins.run(login, action);
export const currentLogin = () => logins.getStore();
/** The login a token came from: a client keeps the token it was made with, the login its successors. */
export const loginOf = token => currentLogin()?.holds(token) ? currentLogin() : undefined;
/** What a deploy adds to an environment that names no token of its own. */
export function loginCredentials(env) {
  const login = currentLogin();
  return login && !env.CLOUDFLARE_API_TOKEN?.trim() ? { CLOUDFLARE_ACCOUNT_ID: login.accountId, CLOUDFLARE_API_TOKEN: login.token } : {};
}

/** Whether Cloudflare refused the credential itself. It applies nothing it refuses this way, so the call may be sent again. */
export function credentialRefused(status, body) {
  if (status === 401) return true;
  if (status !== 400 && status !== 403) return false;
  try { return JSON.parse(String(body)).errors.some(error => [9109, 10000].includes(error?.code)); }
  catch { return false; }
}
