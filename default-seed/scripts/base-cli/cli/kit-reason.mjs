import { accountNeed } from './account-needs.mjs';
import { providerFailure } from '../modules/deploy-kit/diagnostics.mjs';
import { secretFailureMessage, workersScopeMessage } from './deploy-secret-error.mjs';

const credentials = 'Set CLOUDFLARE_ACCOUNT_ID (32 hexadecimal characters, on the Workers & Pages overview in the Cloudflare dashboard) and CLOUDFLARE_API_TOKEN';
const access = 'Check that CLOUDFLARE_API_TOKEN belongs to the account CLOUDFLARE_ACCOUNT_ID names, is still active and holds the permissions in the deploy-kit README';
export const advice = {
 'site-zone-missing': 'This Cloudflare account does not have that domain, or the token may not read it. Add the domain in the Cloudflare dashboard and wait until it is active, or give the token Zone: Read for it',
 'invalid-cloudflare-account-id': credentials,
 'invalid-cloudflare-input': credentials,
 'provider-http-401': access, 'provider-http-403': access,
 'provider-transport-failed': 'Cloudflare did not answer. Check the connection, then run the same command again',
 'missing-owner-receipt': 'This checkout has no finished deployment of this environment. Run the command from the checkout that deployed it, or deploy first',
 'invalid-owner-state': 'The deployment record in .rer/deploy cannot be read as one. Keep the file and restore it from a copy; do not deploy over it',
 'owner-state-locked': 'Another rer command is working on this deployment. Wait for it to finish, then run this again',
 'owner-source-not-committed': 'Commit your changes, then run the same command again: a deployment names the commit it was built from',
 'owner-source-not-a-git-checkout': 'Run git init and commit the project, then run the same command again: a deployment names the commit it was built from',
};

/** What a stop inside the deploy kit means for the person, or undefined for any other error.
 * The kit names each of its own checks with a fixed slug, and only that slug is repeated. A native error's message can
 * hold a path, an argument or private data: it is never a slug, and one that looks like a slug must also have been
 * raised in a file of the kit, whichever copy of it (a seed can carry its own). */
export function kitReason(error, redact = String) {
 if (!(error instanceof Error) || error.syscall || !/^[a-z][a-z0-9]*(?:-[a-zA-Z0-9_]+)+$/.test(error.message) || error.message.length > 120) return undefined;
 const raised = error.stack?.split('\n').find(line => /^\s+at /.test(line));
 if (!/[\\/]modules[\\/]deploy-kit[\\/][a-z0-9-]+\.mjs:\d+/.test(raised ?? '')) return undefined;
 const need = accountNeed(error) ?? advice[error.message];
 const said = workersScopeMessage(error, redact) ?? secretFailureMessage(error);
 const resource = /^[a-z0-9-]+:[a-z0-9-]+$/.test(error.resource ?? '') ? ` (${error.resource})` : '';
 const provider = said ? undefined : providerFailure(error, redact);
 const text = said ?? `rer stopped at its own check ${error.message}${resource}${need ? `. ${need}` : ''}`;
 return redact(`${text.replace(/\.$/, '')}.${provider ? ` ${provider.replace(/\.$/, '')}.` : ''}`);
}
