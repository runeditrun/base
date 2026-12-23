import { rerInvocation } from './shared.mjs';
import { RerError, invalid, missing, refuse } from './errors.mjs';
import { exportArchive, importArchive } from '../modules/portability/files.mjs';
import { transferClient, transferDiagnostic } from '../modules/portability/http-client.mjs';
import { cookieFile } from '../modules/portability/cli-options.mjs';
import { transferProgress } from '../modules/portability/progress.mjs';
import { PortabilityError } from '../modules/portability/index.mjs';
import { canonicalJson } from '../modules/portability/hash.mjs';
import { withReceiptOwnerSession } from './deploy-claim-session.mjs';

const BASE = '/api/portability';

// The hosted tool answers as the archive service does locally, so both copies
// share one reader, writer, receipt and set of refusals.
function hostedService(client, { restart }) {
 const { get } = client, jobs = collection => ({
  status: id => get(`${collection}/${id}`),
  abort: id => get(`${collection}/${id}/abort`, 'POST', {}),
 });
 return {
  exports: { ...jobs('exports'),
   create: async () => client.jobId((await get('exports', 'POST', {})).id, 'exports'),
   async advance(id) {
    const path = `exports/${id}/advance`, status = await get(path, 'POST', { maxParts: 1 });
    if (!['building', 'complete'].includes(status.phase)) throw client.failedJob(path, status);
    return status;
   },
   async download(id) {
    const records = await client.download(id), encoder = new TextEncoder();
    return new ReadableStream({
     async pull(controller) {
      const { value, done } = await records.next();
      if (done) controller.close(); else controller.enqueue(encoder.encode(canonicalJson(value) + '\n'));
     },
     async cancel() { await records.return(); },
    });
   },
  },
  imports: { ...jobs('imports'),
   async create(manifest, _actor, options) {
    // A restore that stopped part-way left its job behind: this one starts over.
    const { active } = await get('imports');
    if (active?.id) { await get(`imports/${active.id}/abort`, 'POST', {}); restart(); }
    return client.jobId((await get('imports', 'POST', { confirmed: true, manifest, ...options })).id, 'imports');
   },
   uploadPart: (id, index, part) => get(`imports/${id}/parts/${index}`, 'PUT', part),
   finalize: (id, body) => get(`imports/${id}/finalize`, 'POST', body),
  },
 };
}

function failure(error, direction, origin) {
 if (error instanceof RerError) return error;
 if (error instanceof PortabilityError || error.message === 'archive_json') return new RerError('invalid_archive', `${direction === 'import' ? 'Restore' : 'Export'} refused: the archive is damaged or incomplete (${error.code ?? error.message}).`, 2);
 const diagnostic = transferDiagnostic(error);
 if (!diagnostic) return error;
 const code = /code (\w+)/.exec(diagnostic)?.[1], again = `Run the same command again; an unfinished ${direction} starts over.`;
 const said = {
  unauthorized: `${origin} did not accept this session as its owner's. Sign in as the owner again.`,
  step_up_required: `${origin} gives its backup to an owner who signed in or confirmed in the last 10 minutes. Leave out --session-file, so that this command signs in with your deployment, or sign in again there and use that new session.`,
  target_not_empty: `${origin} already contains people or data. Import restores into an empty installation: deploy a new environment and import there.`,
  bucket_not_empty: `${origin} already contains files. Import restores into an empty installation: deploy a new environment and import there.`,
  wrong_product: 'This archive was made by another tool.',
  schema_mismatch: `${origin} runs a version this archive does not fit. Deploy the version that made it, or a later one, then import again.`,
 }[code] ?? (/HTTP 404/.test(diagnostic) && /create/.test(diagnostic) ? `${origin} has no backup service yet. Deploy this version first, then run the same command again.` : again);
 return new RerError(direction === 'import' && /HTTP 4(?:00|09|13)/.test(diagnostic) ? 'restore_refused' : 'transfer_failed', `${diagnostic} ${said}`, direction === 'import' && /HTTP 4(?:00|09|13)/.test(diagnostic) ? 4 : 1);
}

/** Export the hosted installation's own data to `path`, or restore `path` into it.
 * The owner's session comes from --session-file, or from the one-time link that the
 * Cloudflare credentials of its deployment write (rer signin); that one is signed out again. */
export async function hostedTransfer({ path, origin, sessionFile, signin, store, signal, transient = [] }, direction) {
 const run = async (cookie, selected) => {
  const progress = transferProgress(line => store.report(line));
  const client = transferClient({ endpoint: selected + BASE, origin: selected, cookie });
  const service = hostedService(client, { restart: () => store.report('Cleaned up an unfinished earlier import on the hosted tool; this one starts over.') });
  try {
   const result = await (direction === 'export' ? exportArchive(service, path, transient, progress) : importArchive(service, path, transient, undefined, progress));
   return { ...result, target: 'remote', origin: selected };
  } catch (error) { throw failure(error, direction, selected); }
 };
 if (sessionFile) {
  if (!origin) throw missing('Provide --origin URL, the hosted tool that --session-file signs in to.');
  let cookie;
  try { cookie = await cookieFile(sessionFile); } catch (error) { throw invalid(`--session-file: ${error.message}`); }
  store.addSecrets?.([cookie, cookie.slice(cookie.indexOf('=') + 1)]);
  return run(cookie, new URL(origin).origin);
 }
 const issued = await signin(), selected = new URL(issued.link).origin;
 if (origin && new URL(origin).origin !== selected) throw refuse(`--origin ${new URL(origin).origin} is not the tool this checkout deployed (${selected}). Run ${rerInvocation()} ${direction} from the checkout that deployed it, or give its owner's session with --session-file FILE.`);
 return withReceiptOwnerSession({ signin: async () => issued, origin: selected, fetch: globalThis.fetch, signal,
  addSecret: value => store.addSecrets?.([value]), report: line => store.report(line) }, cookie => run(cookie, selected));
}
