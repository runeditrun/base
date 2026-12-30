import { importFailureText, importText } from './d1-import-diagnostics.mjs';

// Provider text is private until the CLI's existing credential redactor approves
// it. Identity, rather than mutable Error properties, carries this diagnostic.
const failures = new WeakMap();
/** Ownership refusals name safe resource identities, never account credentials. */
export function ownerTargetFailure(error) {
  const mismatch = error?.ownerTargetMismatch;
  if (error?.message !== 'owner-state-target-mismatch' || !mismatch) return undefined;
  const name = value => typeof value === 'string' && /^[a-z][a-z0-9-]{2,62}$/.test(value) ? value : '(invalid Worker name)';
  return `owner-state-target-mismatch: the deployment record names Worker ${name(mismatch.recordedWorker)}, while the requested deployment names Worker ${name(mismatch.requestedWorker)}. The record does not belong to this account, project, environment or Worker. Use the checkout, Cloudflare account and --environment that created this deployment, or choose a new --environment for a separate deployment. Nothing was changed.`;
}
/** An interrupted put-back holds every other change until it is finished: the exact command that does. `putBack`
 * gives this environment's put-back command for a version, `then` is the command that was refused. */
export function unfinishedPutBack(error, putBack, then) {
  const version = error?.unfinishedPutBack;
  if (typeof version !== 'string' || !/^[0-9a-f-]{36}$/.test(version)) return undefined;
  return `The last put-back to Worker version ${version} did not finish, and it holds other changes until it does. This command changed nothing. First run ${putBack(version)}: it reads which version serves and finishes. Then run ${then} again.`;
}
export function recordDeployFailure(error, details) {
  failures.set(error,{...failures.get(error),...details});
  return error;
}
export function deployDiagnostic(error, redact) {
  const detail = failures.get(error);
  if (!detail) return undefined;
  const clean = value => (redact ?? String)(String(value)).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g,'').replace(/\b[a-f0-9]{32}\b/gi,'[REDACTED]');
  const failureCode = detail.code ?? error.message;
  const code = /^[a-zA-Z0-9_-]{1,120}$/.test(failureCode) ? clean(failureCode) : 'deploy-failed';
  return {code,step:clean(detail.step ?? 'deploy'),created:(detail.created ?? []).map(clean),
    ...(detail.providerRequest ? {providerRequest:{...detail.providerRequest,endpoint:clean(detail.providerRequest.endpoint),step:clean(detail.step ?? 'deploy'),body:redact ? providerText(detail.output ?? '',redact) : '(provider output withheld; ~/.local/bin/rer deploy provides redacted details)'}} : {}),
    ...(typeof error.resource==='string' && /^(?:d1|r2|kv|queues|worker|service):[a-z0-9-]+$/.test(error.resource) ? {resource:clean(error.resource)} : {}),
    ...(detail.providerCodes?.length ? {providerCodes:detail.providerCodes} : {}),
    ...(error.d1Import ? {d1Import:{...error.d1Import,body:importText(error.d1Import.body,redact),
      errors:error.d1Import.errors.map(item => ({...item,...(item.message ? {message:importText(item.message,redact,300)} : {})}))}} : {}),
    ...(redact && providerFailure(error,redact) ? {provider:providerFailure(error,redact)} : {}),
    output:(detail.output ? (redact ? clean(detail.output) : '(provider output withheld; ~/.local/bin/rer deploy provides redacted details)') : '(no provider output)').split(/\r?\n/).slice(0,8).map(line=>line.slice(0,500)).join('\n')};
}
// Reuse the D1 upload retention boundary: redact complete text, omit URLs,
// then bound UTF-8 bytes so a credential cannot straddle the public excerpt.
export function providerText(text, redact = String, limit = 2048) {
  const safe = redact(String(text)).replace(/\\\//g, '/').replace(/\bhttps?:\/\/[^\s<>"']+/gi, '[URL omitted]')
    .replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ').replace(/\b[a-f0-9]{32}\b/gi,'[REDACTED]').trim();
  let end = Math.min(safe.length, limit);
  while (Buffer.byteLength(safe.slice(0, end)) > limit) end--;
  if (/[\uD800-\uDBFF]/.test(safe[end - 1] ?? '')) end--;
  return safe.slice(0, end);
}

/** One line naming the provider call that was refused and what Cloudflare said, from
 * the error's own `providerRefusal` (set by any copy of the kit); undefined otherwise. */
export function providerRefusal(error, redact = String) {
  const refusal = error?.providerRefusal;
  if (typeof refusal?.operation !== 'string' || !Array.isArray(refusal.errors)) return undefined;
  const said = refusal.errors.map(item => [item?.code, typeof item?.message === 'string' ? providerText(item.message,redact,300) : undefined].filter(part => part !== undefined && part !== '').join(' ')).filter(Boolean).slice(0,3);
  return `Cloudflare refused ${redact(refusal.operation).slice(0,200)}${said.length ? `: ${said.join('; ')}` : ''}`;
}
/** What a migration that failed or stays refused means for the next run, from the
 * error's own `migration`, `migrationClaim` or `unconfirmedClaim` (set by any copy of the
 * kit) and its `d1:<name>` resource; undefined otherwise. rer clears its own claims when it
 * can prove none of a migration applied, so no message asks anyone to edit d1_migrations. */
export function migrationFailure(error, again = '~/.local/bin/rer deploy') {
  const safe = value => String(value).replace(/[^\w. -]/g,'?').slice(0,120);
  const database = /^d1:([a-z0-9-]+)$/.exec(error?.resource ?? '')?.[1];
  const where = database ? `D1 ${database}` : 'its D1 database';
  const batch = error?.migrationBatch;
  if (batch) return `D1 import of ${safe(batch.first)} through ${safe(batch.last)} in ${where} ${error.importUnstarted ? 'did not start' : 'was not confirmed'}. Run ${again} again. The migration rows commit with their SQL, and rer reads them before applying pending files.`;
  const claim = error?.migrationClaim;
  if (typeof claim?.name === 'string') {
    const name = safe(claim.name).replaceAll(' ','?');
    const present = (Array.isArray(claim.present) ? claim.present : []).slice(0,5).map(safe);
    return `Migration ${name} in ${where} was started but never confirmed, and rer runs it again only when it can prove none of it applied; it refused and changed nothing. ${present.length
      ? `Some of its changes are present (${present.join(', ')}). Undo them so the database is as it was before ${name}, then run ${again} again: rer checks again and runs it. Do not edit d1_migrations.`
      : `It creates no table, index, view, trigger or column, so rer cannot prove whether D1 ran it. Do not edit d1_migrations or run the migration by hand. If the environment is empty, ${again} --remove deletes what it created, and ${again} starts it fresh. If it holds data, use read-only queries to compare the affected records with a verified backup. Preserve the data and the migration claim while the outcome is uncertain.`}`;
  }
  const unconfirmed = error?.unconfirmedClaim;
  if (typeof unconfirmed?.name === 'string' && /^[a-f0-9]{64}$/.test(unconfirmed.sha256 ?? '')) {
    const name = safe(unconfirmed.name).replaceAll(' ','?');
    return `Migration ${name} in ${where} was started on bytes this build does not have (SHA-256 ${unconfirmed.sha256.slice(0,12)}) and never confirmed. ${unconfirmed.rewritten
      ? `A reviewed rewrite in migrations/rewrites.json replaces those bytes; ~/.local/bin/rer deploy retries it under its deploy lock, and this run does not hold one. Run ~/.local/bin/rer deploy for this environment; do not edit d1_migrations.`
      : `rer cannot check bytes it does not have, so it changed nothing. To run this build's ${name}, record the change in migrations/rewrites.json as a reviewed rewrite from ${unconfirmed.sha256} to the file's current SHA-256 (deploy-kit README, Migration safety), then run ${again} again: rer runs it only when it proves none of it applied. Do not edit d1_migrations.`}`;
  }
  const absent = error?.absentMigrations;
  if (Array.isArray(absent) && absent.length) {
    const files = absent.length > 1, commit = /^[0-9a-f]{40}$/.test(error.recordedSource ?? '') ? error.recordedSource : undefined;
    return `This checkout lacks ${absent.length} migration${files ? 's' : ''} ${where} already applied (${absent.slice(0,5).map(safe).join(', ')}${absent.length > 5 ? ', …' : ''}), as after going back to an older commit. rer does not undo migrations, and it changed nothing. ${commit
      ? `The last recorded deploy came from commit ${commit}: run git checkout ${commit}` : `Check out the commit that applied ${files ? 'them' : 'it'}`}, then ${again} from there. To take back only that release's code, revert it in a new commit that keeps ${files ? 'those migration files' : 'that migration file'} and deploy that. Do not edit d1_migrations.`;
  }
  // An owner ledger's file commits with its ledger row and makes no claim (owner-ledgers.mjs).
  if (typeof error?.migration === 'string' && typeof error.ledger === 'string') return `Owner migration ${safe(error.migration)} (ledger ${safe(error.ledger)}) in ${where} ${error.importRolledBack
    ? `did not apply: D1 rolled back its whole import. Fix what D1 reported, then run ${again} again`
    : `${error.importUnstarted ? 'did not start' : 'was not confirmed'}. Run ${again} again`}; its ledger row commits with its SQL, so rer runs it only while that row is absent. Do not edit ${safe(error.ledger)}.`;
  if (typeof error?.migration === 'string') return error.claimReleased
    ? `Migration ${safe(error.migration)} did not apply: ${error.importRolledBack ? `D1 rolled back its whole import, so rer removed its claim. Fix what D1 reported, then run ${again} again` : `D1 never ran any of it, so rer removed its claim. Run ${again} again`}; do not edit d1_migrations.`
    : `Migration ${safe(error.migration)} was not confirmed, so its claim stays. Run ${again} again; do not edit d1_migrations: rer runs it again only when it proves none of it applied, and otherwise refuses and says why.`;
  return undefined;
}
/** Safe call identity travels with errors from independently vendored kits. */
export function providerTransport(error, redact = String) {
  const detail = error?.providerTransport;
  if (typeof detail?.operation !== 'string' || typeof detail.endpoint !== 'string') return undefined;
  const clean = value => redact(value).replace(/[\x00-\x1f\x7f-\x9f]+/g,' ').replace(/\b[a-f0-9]{32}\b/gi,'[REDACTED]').slice(0,300);
  const attempts = detail.attempts > 1 ? ` after ${detail.attempts} attempts` : '';
  const status = Number.isInteger(detail.status) ? `while reading HTTP ${detail.status}` : 'before any HTTP status';
  return `Cloudflare transport failed for ${clean(detail.operation)} at ${clean(detail.endpoint)} ${status}${attempts}${typeof detail.reason === 'string' ? `: ${clean(detail.reason)}` : ''}`;
}
function operation(path, options = {}) {
  const write = options.method && options.method !== 'GET';
  if (/\/d1\/database\/[^/]+\/query/.test(path)) return 'migrate D1';
  for (const [prefix,kind] of [['/d1/database','D1'],['/r2/buckets','R2'],['/queues','queue'],['/storage/kv/namespaces','KV']]) {
    if (path === prefix && options.method === 'POST') return `create ${kind}`;
    if (path.startsWith(prefix)) return `check ${kind}`;
  }
  if (path.includes('/secrets')) return 'secrets';
  if (path.includes('/subdomain') || path.includes('/routes') || path.includes('/domains')) return 'route';
  if (path.includes('/schedules')) return 'scheduled triggers';
  if (write && path.startsWith('/workers/')) return 'upload Worker';
  return 'check Worker';
}
const CREATED_KINDS = {D1:'d1',R2:'r2',KV:'kv',queue:'queues'};
export function deploymentDiagnostics(api, {onCreated} = {}) {
  const created = [];
  const recordCreated = resource => { created.push(resource); onCreated?.(resource); };
  let currentStep = 'prepare deploy', currentCall;
  const guard = method => async (path, options) => {
    const step = operation(path,options);
    currentStep = step;
    currentCall = `${method === 'list' ? 'GET' : options?.method ?? 'GET'} ${path.split('?')[0].replace(/(\/r2\/buckets\/[^/]+\/objects)\/.*/, '$1/[object]')}`;
    try {
      const result = await api[method](path,options);
      if (step.startsWith('create ')) recordCreated(`${step.slice(7)}:${options.body.name ?? options.body.queue_name ?? options.body.title}`);
      return result;
    } catch (error) {
      // A failed create names the resource it asked for: a lost answer may still have created it.
      if (step.startsWith('create ') && error.resource === undefined) error.resource = `${CREATED_KINDS[step.slice(7)]}:${options.body.name ?? options.body.queue_name ?? options.body.title}`;
      error.providerCall ??= {operation:currentCall,reason:error.message};
      throw recordDeployFailure(error,{step,created:[...created]});
    }
  };
  return {...api,request:guard('request'),list:guard('list'),envelope:guard('envelope'),recordCreated,
    async importSql(id, sql) {
      currentStep = 'migrate D1';
      try { return await api.importSql(id, sql); }
      catch (error) { throw recordDeployFailure(error,{step:currentStep,created:[...created]}); }
    },
    annotateFailure(error, step = currentStep) {
      const prior = failures.get(error);
      // Node filesystem/CLI codes are structural; their messages can hold paths
      // and inputs, so retain them privately for the caller's redaction boundary.
      const cliCode = typeof error.code === 'string' && /^(?:E[A-Z0-9_]{1,63}|health-[a-z-]+)$/.test(error.code) ? error.code : undefined;
      recordDeployFailure(error,{step:prior?.step ?? step,created:prior?.created ?? [...created],
        ...(!prior?.code && cliCode ? {code:cliCode,...(!prior?.output ? {output:error.message} : {})} : {})});
      return error;
    }};
}

/** All provider failure paths share the same safe, portable rendering. */
export function providerFailure(error, redact = String, { readOnly = false } = {}) {
  const imported = importFailureText(error,redact);
  if (imported) return imported;
  const readback = error?.writeReadback;
  if (readback) {
    const {target,operation,elapsedMs,reason} = readback;
    const transport = providerText(error.cause?.providerTransport?.reason ?? error.cause?.name ?? 'transport failure',redact,120);
    const outcome = reason ? `. Readback failed (${providerText(reason,redact,120)})` : '';
    return `Cloudflare ${providerText(operation,redact,300)} for ${providerText(target,redact,300)} could not be confirmed (elapsed ${elapsedMs} ms). Response error: ${transport}${outcome}`;
  }
  const retained = failures.get(error)?.providerRequest;
  if (retained) {
    const step = providerText(failures.get(error).step,redact,200);
    const cause = retained.cause === 'timeout' ? `timeout after ${Math.round(retained.timeoutMs / 1000)} s (limit ${retained.timeoutMs} ms${retained.bytes && !readOnly ? `, sized for ${retained.bytes} bytes at ${retained.minUploadKBps} kB/s; on a slower link set RER_UPLOAD_MIN_KBPS lower, for example RER_UPLOAD_MIN_KBPS=${Math.max(1,Math.floor(retained.minUploadKBps / 4))}, then run the command again` : ''})` : retained.cause === 'connection timeout' ? `connection timeout (per-call limit ${retained.timeoutMs} ms)` : retained.cause;
    const body = providerText(failures.get(error).output ?? '',redact,300);
    const outcome = retained.status === null ? cause : `HTTP ${retained.status}${retained.cause === 'HTTP refusal' ? '' : `; ${cause}`}`;
    const specific = providerRefusal(error,redact) ?? providerTransport(error,redact);
    return `${step}: ${retained.method} ${providerText(retained.endpoint,redact,300)}; elapsed ${retained.elapsedMs} ms; ${outcome}${specific ? `; ${specific}` : ''}${body ? `; ${body}` : ''}`;
  }
  const specific = providerRefusal(error,redact) ?? providerTransport(error,redact);
  if (!specific && error?.cause instanceof Error) return providerFailure(error.cause,redact,{readOnly});
  if (specific) return specific;
  const call = error?.providerCall;
  if (typeof call?.operation !== 'string') return undefined;
  const clean = value => redact(String(value)).replace(/[\x00-\x1f\x7f-\x9f]+/g,' ').replace(/\b[a-f0-9]{32}\b/gi,'[REDACTED]').slice(0,300);
  return `Cloudflare call ${clean(call.operation)}: ${clean(call.reason ?? error.message)} (no Cloudflare error code or message supplied)`;
}

// Asset paths are build inputs; the CLI still redacts them before display.
export function nameAssetFailure(error, paths, status = error.status ?? error.providerTransport?.status) {
  error.assetFailure = {paths, status};
  return error;
}
export function assetFailure(error, redact = String) {
  const detail = error?.assetFailure;
  if (!Array.isArray(detail?.paths)) return undefined;
  const names = detail.paths.slice(0,8).map(path => redact(String(path)).replace(/[\x00-\x1f\x7f-\x9f]+/g,' ').slice(0,300));
  return `Asset ${names.join(', ')}${detail.paths.length > 8 ? ` (+${detail.paths.length - 8} more)` : ''}: ${Number.isInteger(detail.status) ? `HTTP ${detail.status}` : 'no HTTP status (transport failure)'}`;
}
