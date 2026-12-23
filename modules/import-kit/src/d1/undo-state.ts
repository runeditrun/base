import { Buffer } from 'node:buffer';
import type { InventorySnapshot } from './inventory-snapshot.ts';
import { loadConversion, conversionGuards } from './reversal-conversion-record.ts';
import type { D1ReversalPolicyConversion } from './undo-types.ts';
import type { ImportJob, ImportPlan, TargetRow } from '../types.ts';
import type { D1ImportContext, D1Sql } from './types.ts';
import type { D1ReversalPolicy, D1UndoDisposition, D1UndoEvidence } from './undo-types.ts';
import { canonicalJson, sha256, attachmentHash, assertNoCredentials, targetIdentity } from '../provenance/identity.ts';
import { effectIdentity } from '../storage/provenance.ts';
import { exactRows, jsonChunks, PACKED_JSON_BYTES } from './sets.ts';
import { guard, sql } from './database.ts';
import { guardBytes, ImportSizeLimitError } from './native-set.ts';
import { REVERSAL_BATCH_BYTES } from './transport.ts';
import { erasedDisposition, redactedEvidenceMatches } from './erasure-disposition.ts';

export const EMPTY_REVERSAL_HASH = sha256('[]');
export const policyHash = (id: string, fingerprint: string, selected: D1ReversalPolicy) => sha256(canonicalJson([id, fingerprint, selected, 'reversal-policy-v1']));
export interface ReversalState { policy: D1ReversalPolicy; binding: string | null; cursor: number; hash: string; rows: any[]; dispositions: D1UndoDisposition[]; conversion?: D1ReversalPolicyConversion; conversionHash?: string | null }
const states = new WeakMap<ImportJob, ReversalState>();
export function policy(context: Pick<D1ImportContext, 'reversalPolicy'>): D1ReversalPolicy {
  const value = context.reversalPolicy ?? 'strict';
  if (!['strict', 'preserve-conflicts'].includes(value)) throw new Error('INVALID_REVERSAL_POLICY');
  return value;
}
export function undoEvidence(row: TargetRow | null, context: D1ImportContext): D1UndoEvidence {
  if (!row) return { revision: null, valueHash: null, attachmentHash: null, ownedHash: null, ownedValue: null };
  const ownedValue = context.storage.targets.ownedContent?.(structuredClone(row)) ?? { revision: row.revision, value: row.value, attachment: row.attachment ?? null };
  const encoded = canonicalJson(ownedValue);
  if (encoded === undefined || canonicalJson(JSON.parse(encoded)) !== encoded) throw new Error('INVALID_UNDO_OWNERSHIP');
  assertNoCredentials(ownedValue);
  return { revision: row.revision, valueHash: sha256(canonicalJson(row.value)), attachmentHash: attachmentHash(row.attachment), ownedHash: sha256(encoded), ownedValue };
}
/** A disposition as its report row stores it. One row holds the record twice, as
 * imported and as observed, so a record near D1's value ceiling keeps the whole
 * imported copy and, of the observed one, its revision and content hashes. */
export function reportRecord(d: D1UndoDisposition): string {
  const whole = canonicalJson(d);
  if (Buffer.byteLength(whole) <= PACKED_JSON_BYTES) return whole;
  const short = canonicalJson({ ...d, observed: { ...d.observed, ownedHash: null, ownedValue: null } });
  if (Buffer.byteLength(short) > PACKED_JSON_BYTES) throw new Error('IMPORT_D1_VALUE_LIMIT');
  return short;
}
/** Sizes, before an import's first effect, what undoing it with an owner's edits
 * kept will store and compare: each record's own report row and, for an adapter
 * that fences its complete native set, that set holding every record of the plan. */
export function admitPreservedUndo(jobId: string, plan: ImportPlan, native: TargetRow[] | undefined, context: D1ImportContext): void {
  const { targets } = context.storage, rows = new Map((native ?? []).map(row => [targetIdentity(row.destination, row.targetKind, row.targetId), row]));
  for (const entry of plan.entries) for (const [index, effect] of entry.effects.entries()) {
    const effectId = effectIdentity(jobId, entry.identity, index), { targetKind, targetId } = effect;
    const row: TargetRow = { destination: plan.destination, targetKind, targetId, revision: effectId, value: effect.value, ...(effect.attachment ? { attachment: effect.attachment } : {}) };
    // Only a record near the ceiling is worth sizing exactly.
    const evidence = Buffer.byteLength(JSON.stringify(row)) * 2 > PACKED_JSON_BYTES ? undoEvidence(row, context) : undefined;
    if (evidence) reportRecord({ jobId, effectId, targetKind, targetId, entity: { table: targetKind, recordId: targetId }, disposition: 'reversed', reason: 'unchanged', expected: evidence, observed: evidence, protectedBy: [], evidence: null });
    rows.set(targetIdentity(plan.destination, targetKind, targetId), row);
  }
  if (native && guardBytes(targets.matchesMany!([...rows.values()], plan.destination).map(guard)) > REVERSAL_BATCH_BYTES) throw new ImportSizeLimitError('IMPORT_D1_TRANSPORT_LIMIT', [...new Set([...rows.values()].map(row => row.targetKind))]);
}
export const reportHash = (rows: any[]) => sha256(canonicalJson(rows.map(r => ({ job_id: r.job_id, effect_id: r.effect_id, position: r.position, record_json: r.record_json }))));
export async function loadReversalState(raw: any, plan: ImportPlan, context: D1ImportContext, checkPolicy = true, snapshot?:InventorySnapshot, reports?: any[]): Promise<ReversalState> {
  const { reversal_policy: selected, reversal_policy_hash: binding, reversal_cursor: cursor, reversal_hash: hash } = raw;
  if (!['strict', 'preserve-conflicts'].includes(selected) || !Number.isSafeInteger(cursor) || cursor < 0 || typeof hash !== 'string') throw new Error('IMPORT_REVERSAL_INTEGRITY');
  if (binding === null ? selected !== 'strict' : binding !== policyHash(raw.id, raw.fingerprint, selected)) throw new Error('IMPORT_REVERSAL_INTEGRITY');
  if (checkPolicy && context.reversalPolicy !== undefined && policy(context) !== selected) throw new Error('REVERSAL_POLICY_CONFLICT');
  const conversion = await loadConversion(raw, context);
  if (selected === 'strict') {
    if (cursor !== 0 || hash !== EMPTY_REVERSAL_HASH || snapshot?.tables.has('ik_d1_reversal_reports') && snapshot.rows('ik_d1_reversal_reports','job_id',[raw.id]).length !== 0) throw new Error('IMPORT_REVERSAL_INTEGRITY');
    return { policy: selected, binding, cursor, hash, rows: [], dispositions: [], conversionHash: raw.reversal_conversion_hash };
  }
  const results=reports??(snapshot?.tables.has('ik_d1_reversal_reports')?snapshot.rows('ik_d1_reversal_reports','job_id',[raw.id]).sort((a,b)=>a.position-b.position):(await context.storage.database.prepare('SELECT r.*,p.reversed AS native_reversed FROM ik_d1_reversal_reports r LEFT JOIN ik_provenance p ON p.id=r.effect_id AND p.job_id=r.job_id WHERE r.job_id=? ORDER BY r.position').bind(raw.id).all()).results);
  if (results.length !== cursor || reportHash(results) !== hash) throw new Error('IMPORT_REVERSAL_INTEGRITY');
  const expected = new Map(plan.entries.flatMap(entry => entry.effects.map((effect, index) => [effectIdentity(raw.id, entry.identity, index), { destination: plan.destination, targetKind: effect.targetKind, targetId: effect.targetId, revision: sha256(canonicalJson([raw.id, entry.identity, index, 'applied'])), value: effect.value, ...(effect.attachment ? { attachment: effect.attachment } : {}) } as TargetRow] as const)));
  const dispositions = results.map((row, index) => {
    let d: D1UndoDisposition;
    try { d = JSON.parse(row.record_json); } catch { throw new Error('IMPORT_REVERSAL_INTEGRITY'); }
    if (d?.redacted === 'erased') {
      const entry = plan.entries.find(entry => entry.erased && entry.identity === d.sourceIdentity);
      if (!entry || row.position !== index || d.jobId !== raw.id || d.effectId !== row.effect_id || d.effectId !== effectIdentity(raw.id, entry.identity, 0) || row.native_reversed !== null || !['reversed','retained'].includes(d.disposition) || (d.disposition === 'reversed' ? d.reason !== 'unchanged' : !['edited','dependency','superseded'].includes(d.reason)) || canonicalJson(d) !== canonicalJson(erasedDisposition(d, entry.identity))) throw new Error('IMPORT_REVERSAL_INTEGRITY');
      return d;
    }
    const applied = expected.get(row.effect_id);
    if (!d || !applied || row.position !== index || d.jobId !== raw.id || d.effectId !== row.effect_id || d.redacted !== 'evidence' && (d.targetKind !== applied.targetKind || d.targetId !== applied.targetId) || !d.entity || typeof d.entity.table !== 'string' || typeof d.entity.recordId !== 'string' || !Array.isArray(d.protectedBy) || !['reversed','retained'].includes(d.disposition) || (d.disposition === 'reversed' ? d.reason !== 'unchanged' || row.native_reversed !== 1 : d.reason === 'superseded' ? row.native_reversed !== 1 || d.protectedBy.length !== 0 : !['edited','dependency'].includes(d.reason) || row.native_reversed !== 0) || !d.observed || (d.redacted === 'evidence' ? !redactedEvidenceMatches(d) : d.redacted !== undefined || canonicalJson(d.expected) !== canonicalJson(undoEvidence(applied, context)) || d.observed.ownedHash !== null && d.observed.ownedHash !== sha256(canonicalJson(d.observed.ownedValue))) || (d.reason === 'dependency' && !d.protectedBy.length)) throw new Error('IMPORT_REVERSAL_INTEGRITY');
    return d;
  });
  if (!['undoing','undone','rolling_back','rolled_back'].includes(raw.state) && cursor !== 0) throw new Error('IMPORT_REVERSAL_INTEGRITY');
  return { policy: selected, binding, cursor, hash, rows: results, dispositions, conversionHash: raw.reversal_conversion_hash, ...(conversion ? { conversion } : {}) };
}
export function attachReversal(job: ImportJob, state: ReversalState): void { states.set(job, state); }
export function reversalState(job: ImportJob): ReversalState {
  const state = states.get(job);
  if (!state) throw new Error('IMPORT_REVERSAL_INTEGRITY');
  return state;
}
/** `added` compares only the rows and dispositions one batch wrote, for a batch
 * whose own preconditions already compared (or fenced) every earlier one. */
export function reversalGuards(id: string, state: ReversalState, added?: Pick<ReversalState, 'rows' | 'dispositions'>): D1Sql[] {
  const columns = ['job_id','effect_id','position','record_json'], { rows, dispositions } = added ?? state;
  return [...(state.conversionHash !== undefined || state.conversion ? conversionGuards(id, state.conversion) : []), guard(sql('EXISTS(SELECT 1 FROM ik_jobs WHERE id=? AND reversal_policy=? AND reversal_policy_hash IS ? AND reversal_cursor=? AND reversal_hash=?)', id, state.policy, state.binding, state.cursor, state.hash)),
    ...(added ? [guard(sql('(SELECT COUNT(*) FROM ik_d1_reversal_reports WHERE job_id=?)=?', id, state.rows.length)), ...exactRows('ik_d1_reversal_reports', columns, rows)]
      : exactRows('ik_d1_reversal_reports', columns, rows, sql('job_id=?', id), undefined, undefined, {key:'job_id',values:[id]})),
    // Every disposition still requires its exact native provenance state. One
    // JSON snapshot per byte-bounded chunk avoids a three-bind predicate for
    // every previously published effect in all later undo/report requests.
    // The report's exact rows and scoped count close the disposition set;
    // pending provenance belongs to the separately fenced full inventory.
    ...jsonChunks(dispositions.filter(d => d.redacted !== 'erased').map(d => [d.effectId, id, Number(d.disposition === 'reversed' || d.reason === 'superseded')])).map(chunk => guard(sql(
      "NOT EXISTS(SELECT 1 FROM json_each(?) e WHERE NOT EXISTS(SELECT 1 FROM ik_provenance p WHERE p.id IS json_extract(e.value,'$[0]') AND typeof(p.id)=typeof(json_extract(e.value,'$[0]')) AND p.job_id IS json_extract(e.value,'$[1]') AND typeof(p.job_id)=typeof(json_extract(e.value,'$[1]')) AND p.reversed IS json_extract(e.value,'$[2]') AND typeof(p.reversed)=typeof(json_extract(e.value,'$[2]'))))", chunk)))];
}

/** A pre-read monotonic revision fences already validated report bytes without
 * copying their private cross-effect evidence into another transport store. */
export function snapshotReversalGuards(raw:any,state:ReversalState):D1Sql[]{
  if(!Number.isSafeInteger(raw.state_revision))throw new Error('IMPORT_CUSTODY_STATE_REQUIRED');
  const fence=guard(sql('EXISTS(SELECT 1 FROM ik_d1_custody_states WHERE job_id=? AND revision=?)',raw.id,raw.state_revision));
  fence.expectedSnapshots=reversalGuards(raw.id,state).flatMap(row=>row.expectedSnapshots??[]);
  return [fence];
}
