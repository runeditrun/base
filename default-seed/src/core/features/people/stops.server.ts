import { createCompanyStops } from '../../../../../modules/company-stops/index.ts'
import type { MailMessage } from '../../../../../modules/mail/index.mjs'
import type { Bindings } from '../../platform/bindings.server'
import { silentMail } from '../../platform/auth/mail.server.mjs'

/** `about` names the letters this one belongs to, such as `news`. */
export type PersonMail = Pick<MailMessage, 'to' | 'kind'> & { about?: string }

/** Who asked not to be written to, as this app keeps it. What is Base's own: a mail to a person is a letter unless it is
 * sent as one of their own (`transactional`, such as a bill); a yes is what an owner or admin recorded on the person, for
 * the letters it was given for. No yes opens a letter that belongs to none. */
export const companyStops = (bindings: Bindings) => createCompanyStops<PersonMail>({
  db: bindings.DB, tool: 'base', name: 'Base',
  letter: mail => mail.kind === 'transactional' ? [] : mail.to,
  // A demo and a local copy send nothing, so they tell and ask nobody either.
  ...(silentMail(bindings) ? {} : { relay: bindings }),
  async yes(emails, mail) {
    const { results } = await bindings.DB.prepare(`SELECT lower(p.email) AS email,max(a.created_at) AS at FROM people p
      JOIN audit_events a ON a.entity_type='person' AND a.entity_id=p.id AND a.action='person.letters_yes'
      WHERE lower(p.email) IN (SELECT value FROM json_each(?1)) AND (?2 IS NULL OR json_extract(a.details,'$.about')=?2) GROUP BY lower(p.email)`)
      .bind(JSON.stringify(emails), mail ? mail.about ?? '' : null).all<{ email: string; at: string }>()
    return new Map(results.map(({ email, at }) => [email, at]))
  },
  known: async () => (await bindings.DB.prepare('SELECT email FROM people').all<{ email: string }>()).results.map(person => person.email),
})

/** The schedule: stops the company's mail relay did not hear yet, such as while it was down. They stay until it answers. */
export async function tellStops(bindings: Bindings) {
  const answer = await companyStops(bindings).tell()
  if ('problem' in answer) console.warn('The mail relay has not heard the latest stops', answer.problem)
}

/** The person's stop could not reach the company's mail relay, so nothing of them was erased. */
export class StopNotTold extends Error {}
export async function tellStopsBeforeErasure(bindings: Bindings, id: string) {
  const person = await bindings.DB.prepare('SELECT email FROM people WHERE id=?').bind(id).first<{ email: string }>()
  const problem = person && await companyStops(bindings).toldBeforeErasure([person.email])
  if (problem) throw new StopNotTold(problem)
}
