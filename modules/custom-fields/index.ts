import { addChoice, defineField, listFields, setArchived, type Store } from './definitions.ts'
import { csvCells, csvHeader, jsonFields, jsonValues, toCsv } from './export.ts'
import { filterInputs, filterQuery, formInputs, rowSummary } from './html.ts'
import { definitionsPage, type PageAccess, type Respond } from './page.ts'
import { filterSql, readFilters, searchSql } from './query.ts'
import { deleteStatement, identifier, parseValues, readValues, saveStatements, type Input } from './values.ts'
import type { CustomFieldsOptions, FieldDefinition, FieldError, FieldValues, NewField } from './types.ts'

export * from './types.ts'
export { escapeHtml } from './html.ts'
export { toCsv } from './export.ts'
export type { PageAccess, Respond } from './page.ts'

/** The custom-fields door for one database and one customer scope. Construct it per
 * request (it caches the scope's definitions for that request only). */
export function createCustomFields(options: CustomFieldsOptions) {
  const types = options.recordTypes
  if (!types.length || new Set(types.map(type => type.type)).size !== types.length || types.some(type => !/^[a-z][a-z0-9_]{0,39}$/.test(type.type)))
    throw new Error('custom-fields: declare 1 or more record types with distinct lowercase keys')
  for (const type of types) for (const name of [type.table, type.idColumn]) if (name !== undefined) identifier(name)
  const store: Store = { db: options.db, scope: options.scope ?? '', recordTypes: types, now: options.now ?? (() => new Date().toISOString()), newId: options.newId ?? (() => crypto.randomUUID()) }
  let loaded: Promise<FieldDefinition[]> | undefined
  const all = () => (loaded ??= listFields(store))
  const known = (recordType: string) => {
    if (!types.some(type => type.type === recordType)) throw new Error(`custom-fields: ${recordType} is not a declared record type`)
    return recordType
  }
  /** The fields that show: on forms, rows, search, filters and downloads. */
  const active = async (recordType: string) => (await all()).filter(field => field.recordType === known(recordType) && !field.archived)
  const changed = <T>(result: Promise<T>) => result.finally(() => { loaded = undefined })

  return {
    recordTypes: types,
    /** Every field of a record type, archived ones included. */
    fields: async (recordType: string) => (await all()).filter(field => field.recordType === known(recordType)),
    active,
    define: (input: NewField, actor: string) => changed(defineField(store, input, actor)),
    archive: (id: string) => changed(setArchived(store, id, true)),
    restore: (id: string) => changed(setArchived(store, id, false)),
    addChoice: (id: string, choice: string) => changed(addChoice(store, id, choice)),

    /** Validates a create (`mode: 'create'`) or edit form, or a JSON `fields` object. */
    parse: async (recordType: string, input: Input | undefined | null, mode: 'create' | 'edit') => parseValues(await active(recordType), input, mode),
    saveStatements: (recordType: string, recordId: string, values: Map<string, string | null>) => saveStatements(store, known(recordType), recordId, values),
    deleteStatement: (recordType: string, recordId: string) => deleteStatement(store, known(recordType), recordId),
    read: (recordType: string, ids: readonly string[]) => readValues(store, known(recordType), ids),
    /** One record's values in every field, archived ones included, keyed by field key: for its subject's own export. */
    subjectValues: async (recordType: string, id: string) => jsonValues((await all()).filter(field => field.recordType === known(recordType)), (await readValues(store, recordType, [id], true)).get(id)),

    searchSql: (recordType: string, idColumn: string, text: string) => searchSql(store, known(recordType), idColumn, text),
    readFilters: async (recordType: string, params: URLSearchParams) => readFilters(await active(recordType), params),
    filterSql: async (recordType: string, idColumn: string, filters: Map<string, string>) => filterSql(store, await active(recordType), known(recordType), idColumn, filters),

    formInputs: async (recordType: string, values?: FieldValues | FormData | URLSearchParams, errors?: FieldError[]) => formInputs(await active(recordType), values, errors),
    rowSummary: async (recordType: string, values: FieldValues | undefined) => rowSummary(await active(recordType), values),
    filterInputs: async (recordType: string, filters: Map<string, string>) => filterInputs(await active(recordType), filters),
    filterQuery,

    csvHeader: async (recordType: string) => csvHeader(await active(recordType)),
    csvCells: async (recordType: string, values: FieldValues | undefined) => csvCells(await active(recordType), values),
    jsonValues: async (recordType: string, values: FieldValues | undefined) => jsonValues(await active(recordType), values),
    jsonFields: async (recordType: string) => jsonFields(await active(recordType)),
    toCsv,

    /** The owner's definitions page; route its path here after the seed's sign-in. */
    page: (request: Request, access: PageAccess, respond: Respond) => definitionsPage(store, request, access, respond).finally(() => { loaded = undefined }),
  }
}

export type CustomFields = ReturnType<typeof createCustomFields>
