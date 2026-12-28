import type { Json, ImportPlan, OriginalErasurePolicy, PlanEntry, SourceRecord } from '../types.ts';
import type { D1FieldRedaction, D1FieldMatch, D1RelatedErasure, D1RetainedValue } from './types.ts';
import { requireText, canonicalJson, sha256, sourceIdentity } from '../provenance/identity.ts';
import { planFingerprint } from '../plan/index.ts';
import { withdrawArtifacts } from './erased-artifacts.ts';

/** Snapshot the caller's selectors before any awaited reads. Never retain the
 * selected private values in the plan or journal. */
export function fieldRedactions(fields: readonly D1FieldRedaction[] = []): D1FieldRedaction[] {
  return fields.map(({ path, value, optional }) => {
    requireText(value, 'redaction value');
    if (!Array.isArray(path) || !path.length || path.length > 256 || path.some(segment =>
      typeof segment !== 'string' && !(Number.isSafeInteger(segment) && segment >= 0))) throw new Error('IMPORT_INVALID_REDACTION_PATH');
    if (optional !== undefined && typeof optional !== 'boolean') throw new Error('IMPORT_INVALID_REDACTION_PATH');
    return { path: [...path], value, ...optional ? { optional } : {} };
  });
}

/** A path matched nowhere is a typo unless every selector on it is optional. */
export function unmatchedPath(fields: readonly D1FieldRedaction[], counts: readonly D1FieldMatch[]): boolean {
  return counts.some(count => count.matches === 0 && fields.some(field => !field.optional && canonicalJson(field.path) === canonicalJson(count.path)));
}

export function fieldMatches(fields: readonly D1FieldRedaction[]): D1FieldMatch[] {
  return [...new Map(fields.map(field => [canonicalJson(field.path), { path: [...field.path], matches: 0 }])).values()];
}

const removed = Symbol('removed JSON field');
/** Copy only changed branches. Wildcards select arrays, never arbitrary object
 * properties; exact leaves prevent substring replacement in unrelated text. */
export function redactFields(value: Json, fields: readonly D1FieldRedaction[], counts?: D1FieldMatch[]): Json {
  const visit = (input: Json, selected: readonly D1FieldRedaction[], at: number): Json | typeof removed => {
    const matched = selected.filter(field => field.path.length === at && input === field.value);
    if (matched.length) {
      for (const count of counts ?? []) if (matched.some(field => canonicalJson(field.path) === canonicalJson(count.path))) count.matches++;
      return removed;
    }
    if (input === null || typeof input !== 'object') return input;
    const result: Json[] | Record<string, Json> = Array.isArray(input) ? [] : {};
    let changed = false;
    for (const [key, item] of Object.entries(input)) {
      const matching = selected.filter(field => field.path.length > at && (Array.isArray(input)
        ? field.path[at] === '*' || field.path[at] === Number(key) : field.path[at] === key));
      const next = matching.length ? visit(item, matching, at + 1) : item;
      changed ||= next !== item;
      if (next === removed) continue;
      if (Array.isArray(result)) result.push(next);
      else Object.defineProperty(result, key, { value: next, enumerable: true, writable: true, configurable: true });
    }
    return changed ? result : input;
  };
  return visit(value, fields, 0) as Json;
}

/** What leaves records that stay: exact leaves by path, and whatever the product's own `rewrite` takes out. */
export interface Redaction { fields: readonly D1FieldRedaction[]; rewrite?: D1RelatedErasure['rewrite'] }
export const redaction = (related?: D1RelatedErasure): Redaction => ({ fields: related?.fields ?? [], rewrite: related?.rewrite });
export const redacts = ({ fields, rewrite }: Redaction): boolean => fields.length > 0 || rewrite !== undefined;
/** The same value, by identity, where nothing leaves it. */
export function redactValue(value: Json, of: D1RetainedValue, { fields, rewrite }: Redaction, counts?: D1FieldMatch[]): Json {
  const kept = redactFields(value, fields, counts);
  if (!rewrite) return kept;
  const next = rewrite(structuredClone(kept), of), body = canonicalJson(next);
  if (body === canonicalJson(kept)) return kept;
  // Later reads must find nothing left to take out, or an undo would meet a value nobody planned.
  if (canonicalJson(rewrite(structuredClone(next), of)) !== body) throw new Error('IMPORT_REWRITE_NOT_FINAL');
  return next;
}
const redactText = (text: string, kind: string, id: string, redaction: Redaction): string => {
  if (!redaction.rewrite) return text;
  const next = redactValue(text, { store: 'text', kind, id }, { ...redaction, fields: [] });
  if (typeof next !== 'string') throw new Error('IMPORT_REWRITE_TEXT_REQUIRED');
  return next;
};
const redactRecord = (source: SourceRecord, redaction: Redaction, counts?: D1FieldMatch[]): SourceRecord => {
  const payload = redactValue(source.payload, { store: 'source', kind: source.kind, id: source.sourceId }, redaction, counts);
  return payload === source.payload ? source : { ...source, payload, payloadHash: sha256(canonicalJson(payload)) };
};
/** One entry without the selected values, or the same entry where it holds none. */
export function redactEntry(entry: PlanEntry, redaction: Redaction, counts?: D1FieldMatch[]): PlanEntry {
  const { kind, sourceId } = entry.source, source = redactRecord(entry.source, redaction, counts);
  const effects = entry.effects.map(effect => {
    const value = redactValue(effect.value, { store: 'target', kind: effect.targetKind, id: effect.targetId }, redaction, counts);
    return value === effect.value ? effect : { ...effect, value };
  });
  const unmapped = entry.unmapped.map(item => { const reason = redactText(item.reason, kind, sourceId, redaction); return reason === item.reason ? item : { ...item, reason }; });
  const rejection = entry.rejection === undefined ? undefined : redactText(entry.rejection, kind, sourceId, redaction);
  return source === entry.source && rejection === entry.rejection && effects.every((effect, i) => effect === entry.effects[i]) && unmapped.every((item, i) => item === entry.unmapped[i]) ? entry
    : { ...entry, source, effects, unmapped, ...rejection === undefined ? {} : { rejection } };
}

/** Entries `from` (inclusive) to `to` (exclusive) of one job's plan: one page
 * of a job too large to redact in one request. */
export interface EntryRange { from: number; to: number }
export const inRange = (range: EntryRange | undefined, ordinal: number): boolean => !range || ordinal >= range.from && ordinal < range.to;

/** With `range`, only those entries and the source records they collapse are
 * redacted; the rest of the plan stays as it is until a later page. */
export function redactPlanFields(plan: ImportPlan, redaction: Redaction, policy?: OriginalErasurePolicy, range?: EntryRange): { plan: ImportPlan; identities: Set<string> } {
  const identities = new Set<string>();
  const paged = range && new Set(plan.entries.slice(range.from, range.to).map(entry => entry.identity));
  const record = (source: SourceRecord) =>
    paged && !paged.has(sourceIdentity(plan.destination, plan.namespace, source.kind, source.sourceId)) ? source : redactRecord(source, redaction);
  const entries = plan.entries.map((entry, ordinal) => {
    const next = inRange(range, ordinal) ? redactEntry(entry, redaction) : entry;
    if (next !== entry) identities.add(entry.identity);
    return next;
  });
  const said = (items: ImportPlan['diagnostics']) => items.map(item => ({ ...item, message: redactText(item.message, item.kind ?? '', item.sourceId ?? '', redaction) }));
  const next = { ...plan, entries, source: { ...plan.source, records: plan.source.records.map(record), diagnostics: said(plan.source.diagnostics) }, diagnostics: said(plan.diagnostics),
    erasure: plan.erasure ?? { reviewedFingerprint: plan.fingerprint } };
  if (identities.size && policy === undefined && plan.source.artifacts.some(a => a.original?.status === 'available')) throw new Error('IMPORT_ERASURE_RETAINED_ORIGINAL');
  withdrawArtifacts(plan, next, identities, policy);
  next.fingerprint = planFingerprint(next);
  return { plan: next, identities };
}
