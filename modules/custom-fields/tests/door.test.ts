import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { DatabaseSync } from '../../container/adapters/d1-sqlite.mjs'
import { database } from '../../operator-auth/identity/oidc/tests/runtime.mjs'
import { createCustomFields } from '../index.ts'

// The door a seed adopts, end to end on one record type: the owner defines fields,
// a create form saves values with the record, the list finds them by search and
// filter, the downloads carry them, an edit keeps what it leaves out, and another
// customer's scope sees none of it.
test('a defined field carries through create, list, search, filter, CSV/JSON and edit, inside its scope', async () => {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(await readFile(new URL('../schema/0001_custom_fields.sql', import.meta.url), 'utf8'))
  sqlite.exec('CREATE TABLE things(id TEXT PRIMARY KEY, name TEXT NOT NULL)')
  const db = database(sqlite) as unknown as D1Database
  const fields = createCustomFields({ db, recordTypes: [{ type: 'thing', label: 'Things', table: 'things' }], scope: 'acme' })
  const region = await fields.define({ recordType: 'thing', label: 'Region', kind: 'choice', choices: ['North', 'South'], required: true }, 'owner')
  await fields.define({ recordType: 'thing', label: 'Size', kind: 'number' }, 'owner')
  await fields.define({ recordType: 'thing', label: 'Due', kind: 'date' }, 'owner')
  await assert.rejects(fields.define({ recordType: 'thing', label: 'region', kind: 'text' }, 'owner'), /already exists/)

  const missing = await fields.parse('thing', new URLSearchParams({ 'field.size': '3' }), 'create')
  assert.equal(missing.ok, false, 'a required field is required on create')
  const bad = await fields.parse('thing', { region: 'East', size: 'lots', due: '2026-02-30' }, 'create')
  assert.deepEqual(bad.ok ? [] : bad.errors.map(error => error.key), ['region', 'size', 'due'])
  assert.equal((await fields.parse('thing', { region: 'North', colour: 'red' }, 'create')).ok, false, 'an unknown JSON key is refused, never dropped')

  const save = async (id: string, input: URLSearchParams) => {
    const parsed = await fields.parse('thing', input, 'create')
    assert.ok(parsed.ok)
    await db.batch([db.prepare('INSERT INTO things VALUES(?,?)').bind(id, id), ...fields.saveStatements('thing', id, parsed.values)])
  }
  await save('a', new URLSearchParams({ 'field.region': 'north', 'field.size': '1,200', 'field.due': '2026-12-24' }))
  await save('b', new URLSearchParams({ 'field.region': 'South', 'field.size': '007' }))
  await db.batch(fields.saveStatements('thing', 'gone', new Map([['region', 'North']])))
  assert.equal((await fields.read('thing', ['gone'])).size, 0, 'no value is written for a record that no longer exists')

  const values = await fields.read('thing', ['a', 'b'])
  assert.deepEqual(values.get('a'), { region: 'North', size: '1200', due: '2026-12-24' })
  assert.deepEqual(await fields.jsonValues('thing', values.get('b')), { region: 'South', size: '007', due: null }, 'a number keeps every digit as typed')
  assert.match(await fields.rowSummary('thing', values.get('a')), /Region: North.*Size: 1200.*Due: 2026-12-24/)
  assert.match(await fields.formInputs('thing', values.get('a')), /name="field\.region" required><option value="">None<\/option><option value="North" selected>/)

  const ids = async (where: { sql: string; params: string[] }) => (await db.prepare(`SELECT id FROM things WHERE ${where.sql} ORDER BY id`).bind(...where.params).all<{ id: string }>()).results.map(row => row.id)
  assert.deepEqual(await ids(fields.searchSql('thing', 'things.id', 'sout')), ['b'], 'search finds a field value')
  const filters = await fields.readFilters('thing', new URLSearchParams({ 'field.region': 'NORTH', 'field.nope': 'x' }))
  assert.deepEqual(await ids(await fields.filterSql('thing', 'things.id', filters)), ['a'], 'a choice filter matches exactly')

  const csv = fields.toCsv([['Name', ...await fields.csvHeader('thing')], ['a', ...await fields.csvCells('thing', values.get('a'))], ['=cmd()', ...await fields.csvCells('thing', undefined)]])
  assert.equal(csv, "﻿Name,Region,Size,Due\r\na,North,1200,2026-12-24\r\n'=cmd(),,,\r\n")
  assert.deepEqual(await fields.jsonValues('thing', values.get('a')), { region: 'North', size: 1200, due: '2026-12-24' })

  const edit = await fields.parse('thing', new URLSearchParams({ 'field.size': '' }), 'edit')
  assert.ok(edit.ok)
  await db.batch(fields.saveStatements('thing', 'a', edit.values))
  assert.deepEqual((await fields.read('thing', ['a'])).get('a'), { region: 'North', due: '2026-12-24' }, 'an edit clears what it empties and keeps what it leaves out')

  await fields.archive(region.id)
  assert.deepEqual((await fields.read('thing', ['a'])).get('a'), { due: '2026-12-24' }, 'an archived field leaves every surface')
  await fields.restore(region.id)
  assert.equal((await fields.read('thing', ['a'])).get('a')?.region, 'North', 'restoring brings its values back')

  const other = createCustomFields({ db, recordTypes: [{ type: 'thing', label: 'Things' }], scope: 'globex' })
  assert.deepEqual(await other.fields('thing'), [], 'another customer sees no fields')
  assert.equal((await other.read('thing', ['a', 'b'])).size, 0, 'nor any value')
  assert.equal((await other.parse('thing', { region: 'North' }, 'create')).ok, false)
  await db.batch(other.saveStatements('thing', 'a', new Map([['region', 'South']])))
  assert.equal((await fields.read('thing', ['a'])).get('a')?.region, 'North', "a key from another scope never writes this scope's value")
  sqlite.close()
})
