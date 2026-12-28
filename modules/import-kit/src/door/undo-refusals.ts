import type { DoorRequest } from './types.ts';
import { DoorError } from './protocol.ts';
import { FILE_NOT_KEPT } from './erased.ts';
import { isTransient } from './failures.ts';
import { authorized, erasedSince } from './store.ts';
import { sizeLimitError } from './limits.ts';
import { canonicalJson, sha256 } from '../provenance/identity.ts';

/** The later files, newest first, whose own version of a record sits on top of
 * one this job wrote. Undoing them in this order frees this job's undo. */
async function laterFiles(request: DoorRequest, jobId: string): Promise<{id: string; name: string | null}[]> {
  const {results} = await request.options.database.prepare(`WITH RECURSIVE later(id) AS (
      SELECT successor_id FROM ik_d1_history WHERE job_id=?
      UNION SELECT h.successor_id FROM later l JOIN ik_d1_history h ON h.id=l.id),
    owners(job_id) AS (
      SELECT p.job_id FROM later l JOIN ik_provenance p ON p.id=l.id
      UNION SELECT h.job_id FROM later l JOIN ik_d1_history h ON h.id=l.id)
    SELECT d.id,(SELECT u.name FROM ik_door_uploads u WHERE u.installation_id=d.installation_id AND u.namespace=d.namespace AND u.bundle_sha256=d.bundle_sha256 AND u.name<>'${FILE_NOT_KEPT}' ORDER BY u.rowid DESC LIMIT 1) AS name
    FROM owners o JOIN ik_door_plans d ON d.job_id=o.job_id WHERE d.installation_id=? AND d.namespace=? ORDER BY d.rowid DESC`)
    .bind(jobId, request.access.installationId, request.access.namespace).all<{id: string; name: string | null}>();
  return results;
}
async function superseded(request: DoorRequest, jobId: string): Promise<DoorError> {
  const later = await laterFiles(request,jobId), names = [...new Set(later.map(file => file.name).filter(name => name))].map(name => `"${name}"`).join(', ');
  const reason = later.length > 1 ? `${later.length} newer files changed records this file brought in, so undo them first, newest first${names ? ': ' + names : ''}.`
    : `A newer file${names ? ', ' + names + ',' : ''} changed records this file brought in, so undo that one first.`;
  return new DoorError('import_superseded',409,{reason,...later.length ? {undoFirst:later.map(file => file.id)} : {}});
}
interface Refused { kind: string; id: string }
const SHOWN = 20;
/** The records an undo still had to take back when it was refused. */
async function waiting(request: DoorRequest, jobId: string): Promise<(Refused & {revision: string; valueHash: string})[]> {
  const {results} = await request.options.database.prepare('SELECT record_json FROM ik_provenance WHERE job_id=? AND reversed=0 ORDER BY ordinal DESC,effect_ordinal DESC LIMIT 200').bind(jobId).all<{record_json: string}>();
  return results.map(row => JSON.parse(row.record_json)).map(p => ({kind: p.targetKind, id: p.targetId, revision: p.appliedRevision, valueHash: p.valueHash}));
}
/** Up to SHOWN records for which `inTheWay` holds. It explains a refusal, so a read that fails ends it with what was found. */
async function find<T extends Refused>(records: T[], inTheWay: (record: T) => Promise<boolean>): Promise<Refused[]> {
  const found: Refused[] = [];
  try { for (const record of records) { if (found.length === SHOWN) break; if (await inTheWay(record)) found.push({kind: record.kind, id: record.id}); } } catch { /* The refusal stands without the rest. */ }
  return found;
}
const edited = (request: DoorRequest, records: Awaited<ReturnType<typeof waiting>>) => find(records, async record => {
  const row = await request.options.targets.read(request.options.database, request.options.destination, record.kind, record.id);
  return !row || row.revision !== record.revision || sha256(canonicalJson(row.value)) !== record.valueHash;
});
/** An adapter refuses inside the batch with `SELECT CASE WHEN (…) THEN 1 ELSE json('CODE') END`. D1 answers that with "malformed JSON"
 * alone, so each check is asked again by itself, and the one that still refuses names its code. */
async function refusedChecks(request: DoorRequest, records: Refused[]): Promise<{code?: string; records: Refused[]}> {
  const {database, targets, destination} = request.options;
  let code: string | undefined;
  const found = await find(records, async record => {
    for (const check of targets.remove(destination, record.kind, record.id)) {
      const named = /^\s*SELECT\s+CASE\b/i.test(check.sql) && /\bjson\('([A-Z][A-Z0-9_]*)'\)\s*END\s*$/i.exec(check.sql)?.[1];
      if (!named || code && named !== code) continue;
      try { await database.prepare(check.sql).bind(...check.params ?? []).all(); }
      catch (error) { if (!/malformed JSON/i.test(String(error))) throw error; code = named; return true; }
    }
    return false;
  });
  return {code, records: found};
}
const inUse = 'Later work in this app uses records this file brought in, so they cannot be taken away. Remove or move that work, then undo again. Until this undo is finished the records stay, and no later file can change them.';
/** Why an undo was refused, for the page and the agent alike: never a bare conflict. `left` says how many records it still has to take
 * back, because an earlier batch may have gone through. No text of a database or an adapter's error is repeated. */
export async function undoRefusal(request: DoorRequest, jobId: string, error: unknown): Promise<DoorError | undefined> {
  if (!(error instanceof Error) || error instanceof DoorError || sizeLimitError(error)) return undefined;
  if (error.message === 'IMPORT_SUPERSEDED') return superseded(request,jobId);
  // An erasure that came first has its own answer, and so has an authority that ended meanwhile.
  if (await erasedSince(request).catch(() => false)) return undefined;
  await authorized(request);
  if (error.message === 'REVERSAL_MODE_CONFLICT') return new DoorError('undo_refused',409,{reason:'This import is already being taken back in another way. Read its status before you try again.'});
  const records = await waiting(request,jobId), {database, targets, destination} = request.options;
  const refuse = (code: string, reason: string, found: Refused[] = []) => new DoorError(code,409,{reason,left:records.length === 200 ? undefined : records.length,...found.length ? {records:found} : {}});
  if (error.message === 'NATIVE_EDIT_CONFLICT') return refuse('native_edit_conflict','Records this import wrote were changed in the seed since, and its undo is strict, so nothing more was undone.',await edited(request,records));
  const own = await targets.undoRefused?.(database,destination,records.map(({kind,id}) => ({kind,id}))).catch(() => null);
  if (own?.reason) return refuse('undo_refused',own.reason,own.records?.slice(0,SHOWN));
  if (isTransient(error)) return refuse('undo_interrupted','The database did not answer in time. Nothing more was undone. Undo again.');
  const checks = await refusedChecks(request,records);
  if (checks.code === 'NATIVE_DEPENDENCY_CONFLICT' || error.message === 'NATIVE_DEPENDENCY_CONFLICT' || /FOREIGN KEY constraint failed/i.test(String(error))) return refuse('import_in_use',inUse,checks.records);
  if (checks.code) return refuse('undo_refused',`A check of this app does not allow it now (${checks.code}). Nothing more was undone, and the records stay as they are.`,checks.records);
  return refuse('undo_refused','Something changed while this ran, or a check of this app does not allow it. Nothing more was undone. Undo again. If that is refused too, the records can only be removed in the app.');
}
/** The job of a plan is gone. An erasure takes everything an undo needs with it where the import itself was named after the person. */
export async function retiredImport(request: DoorRequest, jobId: string): Promise<DoorError | undefined> {
  const row = await request.options.database.prepare("SELECT retired_at FROM ik_d1_retirements WHERE id=? AND kind='job' AND destination=?").bind(jobId,request.options.destination).first<{retired_at: string}>().catch(() => null);
  return row ? new DoorError('import_retired',410,{retiredAt:row.retired_at,reason:'Somebody was erased here whose details were part of this import’s own name, so everything kept about the import went with them. It can no longer be continued or undone. The records it brought in stay, and you can remove them in the app.'}) : undefined;
}
