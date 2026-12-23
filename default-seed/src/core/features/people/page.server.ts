import { z } from 'zod'
import { escapeHtml as escape, type CustomFields, type FieldError } from '../../../../../modules/custom-fields/index.ts'
import type { Bindings } from '../../platform/bindings.server'
import { actorLine, evidenceHtml, fieldLabel, operatorDirectory, readableTime } from '../../../../../foundation/runtime/actor'
import { CommandKeyError, commandKey, commandKeyInput, readReceipt, runOnce, seeOther } from '../../../../../foundation/runtime/command-receipts'
import { businessTimeZone as timeZone } from '../../app/identity'
import { personRecordEvent } from '../../../agent-door/person-events.server'
import { createPerson } from './repository.server'
import { stopsNotTold } from './stops.server'
import { PERSON, peopleFields } from './fields.server'
import { findPeople, listQuery, peopleDownload, type ListQuery } from './list.server'
import { personPageResponse } from './edit-page.server'
import { headers, htmlPage, operatorGate } from './shell.server'

// The reference server-rendered page for Base's two shared presentation rules:
// actors and evidence read as names, times and labelled fields (actor.ts), and
// a create form posts once, then 303s to this GET (command-receipts.ts).
// Its custom fields come from the custom-fields door (fields.server.ts).
const PATH = '/app/people'
const personForm = z.object({ name: z.string().trim().min(1).max(200), email: z.string().trim().email().max(320) })
const actions: Record<string, string> = { 'person.created': 'Added a person', 'note.added': 'Added a note', 'file.attached': 'Attached a file', 'person.erasure_requested': 'Asked to erase a person', 'person.fields.updated': 'Changed a person\'s fields' }

async function page(bindings: Bindings, fields: CustomFields, query: ListQuery, notice: string, status = 200, posted?: { form: FormData; errors: FieldError[] }) {
  const directory = await operatorDirectory(bindings.DB)
  const { rows: people, values } = await findPeople(bindings.DB, fields, query, 50)
  const events = (await bindings.DB.prepare('SELECT actor,action,details,created_at FROM audit_events ORDER BY created_at DESC, id DESC LIMIT 20').all<{ actor: string; action: string; details: string; created_at: string }>()).results
  const downloads = fields.filterQuery(query.text, query.filters)
  const rows = await Promise.all(people.map(async person => {
    const summary = await fields.rowSummary(PERSON, values.get(person.id))
    return `<li><a href="${PATH}/${escape(person.id)}">${escape(person.name)}</a> (${escape(person.email)}) · added ${escape(readableTime(person.created_at, timeZone))}${summary ? ` · ${summary}` : ''}</li>`
  }))
  const filtering = query.text || query.filters.size, untold = await stopsNotTold(bindings)
  const body = `<h1>People</h1><p><a href="/app/import">Move your people in or export people</a> · <a href="/app/fields">Your fields</a></p>${notice}${untold.map(line => `<p>${escape(line)}</p>`).join('')}
<form method="post" action="${PATH}">${commandKeyInput()}<label>Name<input name="name" required maxlength="200" autocomplete="off"></label><label>Email<input name="email" type="email" required maxlength="320" autocomplete="off"></label>${await fields.formInputs(PERSON, posted?.form, posted?.errors)}<button>Add person</button></form>
<h2>Everyone</h2><form method="get" action="${PATH}" role="search"><label>Search names, emails and fields<input name="q" type="search" maxlength="200" value="${escape(query.text)}"></label>${await fields.filterInputs(PERSON, query.filters)}<button>Search</button></form>
<p>Download ${filtering ? 'these matches' : 'everyone'}: <a href="${PATH}.csv${downloads}">CSV</a> · <a href="${PATH}.json${downloads}">JSON</a></p>
${rows.length ? `<ul>${rows.join('')}</ul>` : `<p>${filtering ? 'Nobody matches.' : 'No people yet.'}</p>`}
<h2>Recent activity</h2>${events.length ? events.map(event => `<section><h3>${escape(actions[event.action] ?? fieldLabel(event.action.replaceAll('.', '_')))}</h3><p>${escape(actorLine(directory, event.actor, event.created_at, timeZone))}</p>${evidenceHtml(event.details, { directory, timeZone })}</section>`).join('') : '<p>Nothing has happened yet.</p>'}`
  return htmlPage({ title: 'People', body, status })
}

/** /app/people (GET, POST), its downloads, each person's page and /app/fields, for
 * signed-in owners and admins; null for every other path. */
export async function peoplePageResponse(request: Request, bindings: Bindings): Promise<Response | null> {
  const url = new URL(request.url)
  const download = url.pathname === `${PATH}.csv` ? 'csv' : url.pathname === `${PATH}.json` ? 'json' : null
  const person = url.pathname.startsWith(`${PATH}/`) ? url.pathname.slice(PATH.length + 1) : null
  if (url.pathname !== PATH && url.pathname !== '/app/fields' && !download && !person) return null
  const gate = await operatorGate(request, bindings, download ? ['GET', 'HEAD'] : ['GET', 'HEAD', 'POST'])
  if ('response' in gate) return gate.response
  const { session } = gate, actor = session.operatorId, fields = peopleFields(bindings.DB)
  if (url.pathname === '/app/fields') return fields.page(request, { actor, canDefine: session.operator.role === 'owner' }, htmlPage)
  if (download) return peopleDownload(bindings.DB, fields, url, download)
  if (person) return personPageResponse(request, bindings, session, fields, decodeURIComponent(person))
  const query = await listQuery(fields, url)
  if (request.method !== 'POST') {
    const done = await readReceipt<{ id: string; name: string }>(bindings.DB, actor, url.searchParams.get('done'))
    return page(bindings, fields, query, done?.command === 'person.create' ? `<p role="status">Added ${escape(done.result.name)}.</p>` : '')
  }
  const form = await request.formData().catch(() => null)
  const parsed = personForm.safeParse({ name: form?.get('name'), email: form?.get('email') })
  if (!form || !parsed.success) return page(bindings, fields, query, '<p role="alert">Enter a name and an email address.</p>', 400)
  const values = await fields.parse(PERSON, form, 'create')
  if (!values.ok) return page(bindings, fields, query, '<p role="alert">Check the fields below.</p>', 400, { form, errors: values.errors })
  try {
    const key = commandKey(form)
    await runOnce(bindings.DB, { actor, command: 'person.create', key }, async () => {
      const id = await createPerson(bindings.DB, actor, { ...parsed.data, details: {} }, undefined, id => fields.saveStatements(PERSON, id, values.values))
      await personRecordEvent(bindings, session.operator, 'person.created', id)
      return { result: { id, name: parsed.data.name } }
    })
    return seeOther(`${PATH}?done=${key}`, headers)
  } catch (error) {
    if (error instanceof CommandKeyError) return page(bindings, fields, query, `<p role="alert">${escape(error.message)}</p>`, error.status)
    throw error
  }
}
