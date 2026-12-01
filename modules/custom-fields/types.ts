export type FieldKind = 'text' | 'choice' | 'date' | 'number'
export const FIELD_KINDS: readonly FieldKind[] = ['text', 'choice', 'date', 'number']
export const KIND_LABELS: Record<FieldKind, string> = { text: 'Text', choice: 'Choice', date: 'Date', number: 'Number' }

/** One kind of record the seed lets the owner add fields to: `type` is the
 * stable key values are stored under, `label` what the definitions page shows.
 * `table` (and `idColumn`, default `id`) names where the records live: a value is
 * then only written while its record exists, so a record deleted meanwhile is not
 * left with values. */
export interface RecordType { type: string; label: string; table?: string; idColumn?: string }

export interface FieldDefinition {
  id: string
  recordType: string
  key: string
  label: string
  kind: FieldKind
  choices: string[]
  required: boolean
  position: number
  archived: boolean
}

export interface CustomFieldsOptions {
  db: D1Database
  recordTypes: readonly RecordType[]
  /** The customer the caller signed in to, in a seed whose database holds several; '' otherwise. */
  scope?: string
  now?: () => string
  newId?: () => string
}

/** A record's values, keyed by field key, as the text people read and search. */
export type FieldValues = Record<string, string>

export interface FieldError { key: string; label: string; message: string }
/** Parsed form or JSON input: a field key maps to its new value, or null to clear it.
 * A field absent from the input is absent here and left as it is. */
export type ParsedValues = { ok: true; values: Map<string, string | null> } | { ok: false; errors: FieldError[] }

export interface NewField { recordType: string; label: string; kind: FieldKind; choices?: string[]; required?: boolean }

export class FieldDefinitionError extends Error {
  constructor(message: string) { super(message); this.name = 'FieldDefinitionError' }
}

export interface SqlFragment { sql: string; params: string[] }
