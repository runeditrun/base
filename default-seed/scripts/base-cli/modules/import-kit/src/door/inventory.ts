import { canonicalJson, sha256, attachmentHash } from '../provenance/identity.ts';
import type { ProvenanceRow, TargetRow } from '../types.ts';
import type { DoorPlanRow, DoorRecord, DoorRequest, DoorTarget } from './types.ts';
import { DoorError } from './protocol.ts';
import { readD1PersistedImport, readD1SelectedImport } from '../d1/index.ts';
import { jsonChunks } from '../d1/sets.ts';

export { recordKey } from './record-writes.ts';
/** `edited`: the record is there and was changed in the seed since its file brought it in. */
export interface ImportedTarget { provenance: ProvenanceRow; matches: boolean; edited: boolean }
type Owner = Pick<DoorPlanRow,'id'|'job_id'> & { state: string | null };
/** Each distinct owning plan's job and its state, in one read. */
async function ownerPlans(request: DoorRequest, ids: string[]): Promise<Map<string, Owner>> {
  const {results} = await request.options.database.prepare('SELECT p.id,p.job_id,j.state FROM ik_door_plans p LEFT JOIN ik_jobs j ON j.id=p.job_id WHERE p.id IN (SELECT value FROM json_each(?)) AND p.installation_id=? AND p.namespace=? AND p.complete=1')
    .bind(JSON.stringify(ids), request.access.installationId, request.access.namespace).all<Owner>();
  return new Map(results.map(row => [row.id, row]));
}
/** The earlier files, by plan, that an undo has fully taken back while a later
 * one stands. A snapshot still lists what they brought in; the seed does not. */
export async function withdrawnPlans(request: DoorRequest, records: Iterable<DoorRecord>): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const record of records) for (const target of record.targets) ids.add(target.ownerPlanId);
  if (!ids.size) return ids;
  const owners = [...(await ownerPlans(request,[...ids])).values()];
  return new Set(owners.filter(owner => owner.state === 'undone' || owner.state === 'rolled_back').map(owner => owner.id));
}
/** One source record writes all its targets, so one file owns them together. */
export const withdrawn = (record: DoorRecord, plans: Set<string>): boolean => record.targets.some(target => plans.has(target.ownerPlanId));
/** `records` as the seed holds them: one whose own file was undone since went
 * back to the file before it, when that one still stands, and is null when no
 * file of this source holds it any more, as when an undo kept it (`undoKept`). */
export async function standingRecords(request: DoorRequest, records: DoorRecord[], undone: Set<string>, kept: Set<string>): Promise<(DoorRecord | null)[]> {
  const left = records.filter(record => withdrawn(record,undone)), held = new Map<string, DoorTarget & {hash: string; mapping: string}>();
  for (const chunk of jsonChunks(left.flatMap(record => record.targets.map(target => [target.kind,target.id])))) {
    const {results} = await request.options.database.prepare(`SELECT p.target_kind AS kind,p.target_id AS id,d.id AS ownerPlanId,p.source_identity AS sourceIdentity,s.source_hash AS hash,s.mapping_version AS mapping
      FROM json_each(?) k CROSS JOIN ik_provenance p JOIN ik_jobs j ON j.id=p.job_id JOIN ik_door_plans d ON d.id=substr(j.operation_key,6) AND d.job_id=j.id JOIN ik_sources s ON s.identity=p.source_identity
      WHERE p.reversed=0 AND p.destination=? AND p.target_kind=json_extract(k.value,'$[0]') AND p.target_id=json_extract(k.value,'$[1]')
      AND j.state NOT IN ('undone','rolled_back') AND d.installation_id=? AND d.namespace=?`)
      .bind(chunk,request.options.destination,request.access.installationId,request.access.namespace).all<DoorTarget & {hash: string; mapping: string}>();
    for (const row of results) held.set(canonicalJson([row.kind,row.id]),row);
  }
  return records.map(record => {
    if (keptByUndo(record,kept)) return null;
    if (!withdrawn(record,undone)) return record;
    const found = record.targets.map(target => held.get(canonicalJson([target.kind,target.id])));
    if (!found[0] || found.some(target => target?.sourceIdentity !== found[0]!.sourceIdentity)) return null;
    // A record written under another mapping version never counts as unchanged.
    return {kind:record.kind,sourceId:record.sourceId,sourceHash:found[0].mapping === request.options.mapping.version ? found[0].hash : '',
      targets:found.map(target => ({kind:target!.kind,id:target!.id,ownerPlanId:target!.ownerPlanId,sourceIdentity:target!.sourceIdentity}))};
  });
}
/** The records, by kind and id, that an undo of this source left as they stood in
 * the seed: a person had changed or deleted them, or something else needed them.
 * No file replaces one, or brings back one the person deleted. */
export async function undoKept(request: DoorRequest): Promise<Set<string>> {
  const {results} = await request.options.database.prepare(`SELECT p.target_kind AS kind,p.target_id AS id FROM ik_door_plans d
    CROSS JOIN ik_jobs j ON j.id=d.job_id CROSS JOIN ik_provenance p ON p.job_id=j.id
    WHERE d.installation_id=? AND d.namespace=? AND j.state IN ('undone','rolled_back') AND p.reversed=0 AND p.destination=?`)
    .bind(request.access.installationId,request.access.namespace,request.options.destination).all<{kind: string; id: string}>();
  return new Set(results.map(row => canonicalJson([row.kind,row.id])));
}
export const UNDO_KEPT = 'An earlier undo left this record as it stands in the seed; a deleted one stays deleted.';
const keptByUndo = (record: DoorRecord, kept: Set<string>): boolean => record.targets.some(target => kept.has(canonicalJson([target.kind,target.id])));
/** Product lineage only locates evidence. The kit's immutable plan/provenance
 * owns the revision and full native snapshot; a current native revision is never
 * promoted to permission to overwrite an edit. Every target's current state comes
 * from the native rows the kit read fenced under its atomic guard, so the
 * statements stay fixed however many records the import holds. A plan asks only
 * for the earlier targets its file changes, whatever else the workspace holds. */
export async function importedTargets(request: DoorRequest, targets: DoorTarget[]): Promise<ImportedTarget[]> {
  return (await readImportedTargets(request,targets,true)).found;
}
async function readImportedTargets(request: DoorRequest, targets: DoorTarget[], selected: boolean): Promise<{found: ImportedTarget[]; rows: TargetRow[]}> {
  if (!targets.length) return {found:[],rows:[]};
  const owners = await ownerPlans(request, [...new Set(targets.map(t => t.ownerPlanId))]);
  for (const target of targets) {
    const owner = owners.get(target.ownerPlanId);
    if (!owner) throw new DoorError('plan_not_found', 404);
    if (!owner.job_id) throw new DoorError('import_lineage_incomplete', 409);
  }
  const leaving = [...owners.values()].filter(owner => owner.state === 'undoing' || owner.state === 'rolling_back').map(owner => owner.id);
  if (leaving.length) throw new DoorError('import_undo_unfinished',409,{planIds:leaving,reason:'An earlier file that brought in some of these records is part-way through its undo, so finish that undo first.'});
  const destination = request.options.destination;
  const context = {destination,namespace:request.access.namespace,mappingVersion:request.options.mapping.version,
    storage:{database:request.options.database,targets:request.options.targets},
    authorization:{principalId:request.options.ownerPrincipalId,predicate:(action: string)=>action==='read'?request.authority:{sql:'0'}}};
  const persisted = selected ? await readD1SelectedImport(context, {targets}) : await readD1PersistedImport(context);
  const live = new Map<string, ProvenanceRow>();
  for (const p of persisted.provenance) {
    const key = canonicalJson([p.jobId,p.sourceIdentity,p.targetKind,p.targetId]);
    if (!p.reversed && p.destination === destination && !live.has(key)) live.set(key, p);
  }
  // A kind/id the native set holds twice is ambiguous and never matches.
  const rows = new Map<string, TargetRow | null>();
  for (const row of persisted.rows) if (row.destination === destination) {
    const key = canonicalJson([row.targetKind,row.targetId]);
    rows.set(key, rows.has(key) ? null : row);
  }
  const found = targets.map(target => {
    const provenance = live.get(canonicalJson([owners.get(target.ownerPlanId)!.job_id,target.sourceIdentity,target.kind,target.id]));
    if (!provenance) throw new DoorError('import_attribution_missing', 409);
    const current = rows.get(canonicalJson([target.kind,target.id]));
    let matches = false, edited = false;
    try {
      matches = !!current && current.revision === provenance.appliedRevision && sha256(canonicalJson(current.value)) === provenance.valueHash && attachmentHash(current.attachment) === provenance.attachmentHash;
      edited = !!current && !matches;
    } catch { /* Corrupt native attachment is a conflict, never replacement authority. */ }
    return {provenance,matches,edited};
  });
  return {found,rows:persisted.rows};
}
/** Why a record that was changed in the seed stays as it is. */
export const EDITED_HERE = 'It was changed here after it was imported.';
const UNDONE = 'Brought in by an earlier file that was undone since.';
/** `page` reports one page of records, so it reads those records alone; a whole
 * report reads the destination's native set once. */
export async function inspectRecords(request: DoorRequest, listed: DoorRecord[], page: boolean) {
  const kept = await undoKept(request), standing = await standingRecords(request,listed,await withdrawnPlans(request,listed),kept);
  const records = standing.map((record,i) => record ?? {...listed[i],targets:[],explanation:keptByUndo(listed[i],kept) ? UNDO_KEPT : UNDONE});
  const result = [], {found,rows} = await readImportedTargets(request,records.flatMap(record => record.targets),page);
  request.options.observeReportRows?.(rows);
  let present = 0, explained = 0, targets = 0, next = 0;
  const counts: Record<string, number> = Object.create(null);
  for (const record of records) {
    const conflicts: string[] = [];
    let edited = false;
    for (const target of record.targets) {
      const {matches,edited:here} = found[next++];
      if (here) { edited = true; targets++; counts[target.kind] = (counts[target.kind] ?? 0) + 1; }
      else if (!matches) conflicts.push(canonicalJson([target.kind,target.id]));
      else { targets++; counts[target.kind] = (counts[target.kind] ?? 0) + 1; }
    }
    if (!record.targets.length && !record.explanation) conflicts.push('no_native_target_or_explanation');
    if (conflicts.length) result.push({kind:record.kind,sourceId:record.sourceId,status:'mismatched',conflicts});
    else if (edited) { explained++; result.push({kind:record.kind,sourceId:record.sourceId,status:'explained',reason:EDITED_HERE}); }
    else if (record.explanation) { explained++; result.push({kind:record.kind,sourceId:record.sourceId,status:'explained',reason:record.explanation}); }
    else { present++; result.push({kind:record.kind,sourceId:record.sourceId,status:'present'}); }
  }
  return {ok: result.every(r=>r.status!=='mismatched'), sourceIds:result, counts:{sourceRecords:records.length,present,explained,nativeTargets:targets,byKind:counts}};
}
