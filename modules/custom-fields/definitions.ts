import { FIELD_KINDS, FieldDefinitionError, type FieldDefinition, type FieldKind, type NewField, type RecordType } from './types.ts'

export const MAX_FIELDS = 40
export const MAX_CHOICES = 50
const LABEL_MAX = 60
const CONTROL = /[\u0000-\u001f\u007f]/

type Row = { id: string; record_type: string; field_key: string; label: string; kind: string; choices: string; required: number; position: number; archived_at: string | null }
export const toDefinition = (row: Row): FieldDefinition => ({
  id: row.id, recordType: row.record_type, key: row.field_key, label: row.label, kind: row.kind as FieldKind,
  choices: JSON.parse(row.choices) as string[], required: row.required === 1, position: row.position, archived: row.archived_at !== null,
})

export interface Store { db: D1Database; scope: string; recordTypes: readonly RecordType[]; now: () => string; newId: () => string }

/** Every field of the scope, archived ones included, in form order. */
export async function listFields(store: Store): Promise<FieldDefinition[]> {
  const rows = (await store.db.prepare('SELECT id,record_type,field_key,label,kind,choices,required,position,archived_at FROM cf_fields WHERE scope=? ORDER BY record_type,position,id')
    .bind(store.scope).all<Row>()).results
  return rows.map(toDefinition)
}

export function cleanLabel(value: unknown, what = 'A label'): string {
  const label = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
  if (!label || label.length > LABEL_MAX || CONTROL.test(label)) throw new FieldDefinitionError(`${what} needs 1 to ${LABEL_MAX} characters on one line.`)
  return label
}

/** A stable key from the label: what JSON export, filters and form names use. */
export function keyFor(label: string, taken: Set<string>): string {
  const base = (label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'field').replace(/^(\d)/, 'f_$1')
  let key = base
  for (let n = 2; taken.has(key); n++) key = `${base}_${n}`
  return key
}

function cleanChoices(kind: FieldKind, choices: unknown): string[] {
  const list = Array.isArray(choices) ? choices : []
  if (kind !== 'choice') {
    if (list.length) throw new FieldDefinitionError('Only a choice field has choices.')
    return []
  }
  const clean = list.map(choice => cleanLabel(choice, 'A choice'))
  if (!clean.length || clean.length > MAX_CHOICES) throw new FieldDefinitionError(`A choice field needs 1 to ${MAX_CHOICES} choices.`)
  if (new Set(clean.map(choice => choice.toLowerCase())).size !== clean.length) throw new FieldDefinitionError('Each choice must differ from the others.')
  return clean
}

export async function defineField(store: Store, input: NewField, actor: string): Promise<FieldDefinition> {
  if (!store.recordTypes.some(type => type.type === input.recordType)) throw new FieldDefinitionError('Choose a record type this app declares.')
  if (!FIELD_KINDS.includes(input.kind)) throw new FieldDefinitionError('Choose text, choice, date or number.')
  const label = cleanLabel(input.label)
  const choices = cleanChoices(input.kind, input.choices)
  const existing = (await listFields(store)).filter(field => field.recordType === input.recordType)
  if (existing.length >= MAX_FIELDS) throw new FieldDefinitionError(`A record type holds at most ${MAX_FIELDS} fields, archived ones included.`)
  if (existing.some(field => field.label.toLowerCase() === label.toLowerCase())) throw new FieldDefinitionError(`A field named ${label} already exists${existing.find(field => field.label.toLowerCase() === label.toLowerCase())!.archived ? ' (archived: restore it instead)' : ''}.`)
  const id = store.newId(), key = keyFor(label, new Set(existing.map(field => field.key)))
  const position = Math.max(0, ...existing.map(field => field.position)) + 1
  try {
    await store.db.prepare('INSERT INTO cf_fields(id,scope,record_type,field_key,label,kind,choices,required,position,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .bind(id, store.scope, input.recordType, key, label, input.kind, JSON.stringify(choices), input.required ? 1 : 0, position, store.now(), actor).run()
  } catch (error) {
    if (String(error).includes('UNIQUE')) throw new FieldDefinitionError('That field was just added by someone else. Reload the page.')
    throw error
  }
  return { id, recordType: input.recordType, key, label, kind: input.kind, choices, required: Boolean(input.required), position, archived: false }
}

async function fieldById(store: Store, id: string) {
  const row = await store.db.prepare('SELECT id,record_type,field_key,label,kind,choices,required,position,archived_at FROM cf_fields WHERE scope=? AND id=?').bind(store.scope, id).first<Row>()
  if (!row) throw new FieldDefinitionError('That field no longer exists.')
  return toDefinition(row)
}

/** Archiving hides a field from forms, lists, search and downloads; its values stay
 * stored and in the archive, and restoring brings them back. */
export async function setArchived(store: Store, id: string, archived: boolean) {
  const field = await fieldById(store, id)
  await store.db.prepare(`UPDATE cf_fields SET archived_at=? WHERE scope=? AND id=? AND archived_at IS ${archived ? 'NULL' : 'NOT NULL'}`)
    .bind(archived ? store.now() : null, store.scope, id).run()
  return field
}

/** Choices are only ever added: a stored value always names a choice that still exists. */
export async function addChoice(store: Store, id: string, choice: unknown) {
  const field = await fieldById(store, id)
  if (field.kind !== 'choice') throw new FieldDefinitionError('Only a choice field has choices.')
  const choices = cleanChoices('choice', [...field.choices, choice])
  const changed = await store.db.prepare('UPDATE cf_fields SET choices=? WHERE scope=? AND id=? AND choices=?').bind(JSON.stringify(choices), store.scope, id, JSON.stringify(field.choices)).run()
  if (!changed.meta.changes) throw new FieldDefinitionError('The choices changed meanwhile. Reload the page.')
  return { ...field, choices }
}
