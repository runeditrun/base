import { escapeHtml as escape, type CustomFields, type FieldError } from '../../../../../modules/custom-fields/index.ts'
import type { Session } from '../../../../../modules/operator-auth/index.mjs'
import { seeOther } from '../../../../../foundation/runtime/command-receipts'
import { readableTime } from '../../../../../foundation/runtime/actor'
import { businessTimeZone as timeZone } from '../../app/identity'
import type { Bindings } from '../../platform/bindings.server'
import { personRecordEvent } from '../../../agent-door/person-events.server'
import { fieldsUpdatedStatement } from './repository.server'
import { PERSON } from './fields.server'
import { headers, htmlPage } from './shell.server'

// One person's page: their details and an edit form for their field values.
// A field left out of the post keeps its value; an emptied one is cleared.
export async function personPageResponse(request: Request, bindings: Bindings, session: Session, fields: CustomFields, id: string): Promise<Response> {
  const person = await bindings.DB.prepare('SELECT id,name,email,created_at FROM people WHERE id=?').bind(id).first<{ id: string; name: string; email: string; created_at: string }>()
  if (!person) return htmlPage({ title: 'Not found', body: '<h1>Not found</h1><p>Nobody has that link.</p>', status: 404 })
  const path = `/app/people/${encodeURIComponent(person.id)}`
  const render = async (notice: string, status = 200, posted?: { form: FormData; errors: FieldError[] }) => {
    const current = (await fields.read(PERSON, [person.id])).get(person.id)
    const inputs = await fields.formInputs(PERSON, posted?.form ?? current, posted?.errors)
    const form = inputs ? `<form method="post" action="${path}">${inputs}<button>Save fields</button></form>` : '<p>No fields yet. The owner adds them on <a href="/app/fields">Your fields</a>.</p>'
    return htmlPage({ title: person.name, status, body: `<h1>${escape(person.name)}</h1><p>${escape(person.email)} · added ${escape(readableTime(person.created_at, timeZone))}</p>${notice}${form}<p><a href="/app/people">All people</a></p>` })
  }
  if (request.method !== 'POST') return render(new URL(request.url).searchParams.get('done') === 'saved' ? '<p role="status">Saved.</p>' : '')
  const form = await request.formData().catch(() => null)
  if (!form) return render('<p role="alert">That form could not be read.</p>', 400)
  const parsed = await fields.parse(PERSON, form, 'edit')
  if (!parsed.ok) return render('<p role="alert">Check the fields below.</p>', 400, { form, errors: parsed.errors })
  // Only what changed is written and audited: the form posts every field.
  const current = (await fields.read(PERSON, [person.id])).get(person.id) ?? {}
  const changed = new Map([...parsed.values].filter(([key, value]) => (current[key] ?? null) !== value))
  if (changed.size) {
    await bindings.DB.batch([...fields.saveStatements(PERSON, person.id, changed), fieldsUpdatedStatement(bindings.DB, session.operatorId, person.id, [...changed.keys()])])
    await personRecordEvent(bindings, session.operator, 'person.fields.updated', person.id)
  }
  return seeOther(`${path}?done=saved`, headers)
}
