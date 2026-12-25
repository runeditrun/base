import { providerText } from '../modules/deploy-kit/diagnostics.mjs';
import { pairedBindings } from '../modules/deploy-kit/pairing-inputs.mjs';
import { pairCommand } from './pairing-report.mjs';
import { rerInvocation } from './shared.mjs';

/** `redact` lets Cloudflare's own words through; without it only its code is named. */
export function workersScopeMessage(error, redact) {
 // A plain deploy settles a missing name before it starts (account-name.mjs). Any other command that meets it works on
 // a tool that already has an address, so the account is the first thing to check.
 if (error.message === 'workers-subdomain-missing') return `The Cloudflare account has no workers.dev name, so no tool has an address in it (workers-subdomain-missing). Check first that CLOUDFLARE_ACCOUNT_ID names the account this tool runs in. In a new account, ${rerInvocation()} deploy --workers-dev-name NAME registers a name and deploys; or choose one in the Cloudflare dashboard under Workers & Pages. A name the account has is never changed.`;
 // The Business refused this itself (a tool missing from its proposal, access that ended): its reason, not a token hint.
 if (error.businessRefusal) return `The Business refused ${error.providerRefusal?.operation ?? 'this request'}${error.status ? ` (HTTP ${error.status})` : ''}: ${error.businessRefusal.message || 'it gave no reason'} (${error.businessRefusal.code})`;
 if (error.message !== 'token-scope-missing-workers') return;
 const {operation, phase} = error.workersScope ?? {};
 const status = error.status === 401 || error.status === 403 ? ` (HTTP ${error.status})` : '';
 let refused = 'Cloudflare denied access to the Workers API';
 if (operation === 'secret-list' && phase === 'secret-bindings') refused = 'Cloudflare refused to read the target’s secret list while checking secret bindings';
 if (operation === 'asset-session' && phase === 'worker-publishing') refused = 'Cloudflare refused to create the asset upload session during Worker publishing';
 const said = (error.providerRefusal?.errors ?? []).slice(0, 3).map(item => [item?.code, redact && typeof item?.message === 'string' ? providerText(item.message, redact, 300) : ''].filter(Boolean).join(' ')).filter(Boolean).join('; ');
 return `${refused}${status}. ${said ? `It answered: ${said.replace(/\.$/, '')}. If that does not name the cause, check` : 'Check'} the Cloudflare token and its Workers Scripts permission (${error.message}).`;
}

// Both deploy paths render the shared resolver's complete missing-input list.
export function secretFailureMessage(error) {
 const first = /^missing-secret-([A-Z][A-Z0-9_]*)$/.exec(error.message)?.[1];
 if (!first) return;
 const names = error.missingSecrets?.map(({binding,environment}) => binding === environment ? binding : `${binding} (${environment})`) ?? [first];
 return `Deploy needs ${names.join(', ')}, which the deploy declaration lists as ${names.length === 1 ? 'a secret' : 'secrets'} and the Worker does not hold. Set ${names.length === 1 ? 'its value' : 'their values'} in the named environment inputs or in an --env-file file (an owned 0600 file of KEY=VALUE lines), then run the same command again. Nothing was uploaded.`;
}

/** A secret change the record holds as unfinished, or a copy rer refused to deploy: what to run next.
 * `deploy` is this environment's deploy command; `then` the command to repeat afterwards, if any. */
export function secretChangeMessage(error, deploy, then) {
 const change = error.pendingChange;
 if (!change || !Array.isArray(change.bindings)) return;
 if (error.message === 'secret-change-unsettled' && change.business) return `An earlier rer deploy --business ${change.business} is recorded but not settled: rer has not yet confirmed that the live Worker version holds it. Run ${deploy.replace(/ --business \S+/, '')} --business ${change.business} again: it finishes the change and records it.${then && !then.includes(' --business ') ? ` Then run ${then} again.` : ''}`;
 const pairing = pairedBindings.every(name => change.bindings.includes(name)), plain = deploy.replace(/ --unpair\b/, '');
 if (error.message === 'secret-change-unsettled' && pairing) {
  const finish = change.present ? pairCommand(plain, change.ends) : `${plain} --unpair`;
  return `An earlier rer deploy --${change.present ? 'pair' : 'unpair'} is recorded but not settled: rer has not yet confirmed that the live Worker version ${change.present ? 'holds' : 'is without'} the Business pairing. Run ${finish} again${change.present ? ', with the trust_env_file app.pair gives as an --env-file' : ''}: it finishes the ${change.present ? 'pairing' : 'change'} and records it.${then && then !== finish && !(change.present && then.startsWith(`${plain} --pair`)) ? ` Then run ${then} again.` : ''}`;
 }
 const flag = change.business ? `--business ${change.business}` : pairing ? change.present ? '--pair' : '--unpair' : change.present ? '--set-secret' : '--unset-secret', names = pairing ? '' : change.bindings.join(',');
 const finish = `${deploy} ${flag} ${names}`;
 if (error.message === 'secret-change-unsettled') return `The secret change ${flag} ${names} is recorded but not settled: rer has not yet confirmed that the live Worker version is that change. Run ${finish} again${change.present ? ' with the same values' : ''}: it finishes the change (deploying the copy already uploaded, if any) and records it.${then && then !== finish ? ` Then run ${then} again.` : ''}`;
 if (error.message === 'secret-copy-settings-changed') return `Cloudflare's new Worker version for ${flag}${names && ` ${names}`} did not keep the live version's ${error.drift?.length ? error.drift.join(', ') : 'settings'}, so rer did not deploy it; the live Worker keeps its secrets and settings, and the deployment record is unchanged. This is a fault in rer and running the command again will not help: report this message to the RER platform. Until it is fixed, the undeployed version stays the Worker's newest, and Cloudflare can refuse a one-secret change until a deploy makes a version live again.`;
}
