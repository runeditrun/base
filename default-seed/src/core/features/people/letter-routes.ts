import type { Hono } from 'hono'
import { z } from 'zod'
import type { Session } from '../../../../../modules/operator-auth/index.mjs'
import type { Bindings } from '../../platform/bindings.server'
import { peopleMail } from '../../platform/auth/mail.server.mjs'
import { newUlid } from '../../platform/identifiers.server'
import { recordLettersYes } from './repository.server'
import { companyStops } from './stops.server'

type Environment = { Bindings: Bindings; Variables: { session: Session; files: R2Bucket } }
const said_to = z.string().trim().min(1).max(200)
// What letters are about, in the company's own word. A yes opens the letters of the same word only.
const about = z.string().trim().toLowerCase().min(1).max(60).default('news')
const answerInput = z.discriminatedUnion('answer', [
  z.object({ answer: z.literal('stop'), said_to, at: z.string().max(40).optional() }).strict(),
  z.object({ answer: z.literal('yes'), said_to, about }).strict(),
])
const messageInput = z.object({ kind: z.enum(['letter', 'bill']), about, subject: z.string().trim().min(1).max(200), text: z.string().trim().min(1).max(10_000) }).strict()

/** What a person said about letters, and a mail to them. Under /api/people, so owners and admins only. */
export function letterRoutes(app: Hono<Environment>) {
  const emailOf = (db: D1Database, id: string) => db.prepare('SELECT email FROM people WHERE id=?').bind(id).first<string>('email')
  /** Who would get no letter about this, in one check for everybody. With `relay=no`, as this app knows it alone. */
  app.get('/api/people/letters', async (context) => {
    const parsed = about.safeParse(context.req.query('about'))
    if (!parsed.success) return context.json({ error: 'invalid_about' }, 400)
    const to = (await context.env.DB.prepare('SELECT email FROM people').all<{ email: string }>()).results.map(person => person.email)
    return context.json({ people: to.length, held: await companyStops(context.env).check({ to, about: parsed.data }, { relay: context.req.query('relay') !== 'no' }) })
  })
  app.post('/api/people/:id/letters', async (context) => {
    const id = context.req.param('id'), email = await emailOf(context.env.DB, id)
    if (!email) return context.json({ error: 'not found' }, 404)
    const parsed = answerInput.safeParse(await context.req.json().catch(() => null))
    if (!parsed.success) return context.json({ error: 'invalid_answer' }, 400)
    if (parsed.data.answer === 'yes') {
      const { about, said_to } = parsed.data
      await recordLettersYes(context.env.DB, context.get('session').operatorId, id, { about, said_to })
      return context.json({ answer: 'yes', about }, 201)
    }
    const { unreadable, ...stop } = await companyStops(context.env).take([{ email, at: parsed.data.at ?? new Date().toISOString(), said_to: parsed.data.said_to }])
    return unreadable.length ? context.json({ error: 'invalid_stop', field: unreadable[0].why }, 400) : context.json({ answer: 'stop', ...stop }, 201)
  })
  app.post('/api/people/:id/messages', async (context) => {
    const email = await emailOf(context.env.DB, context.req.param('id'))
    if (!email) return context.json({ error: 'not found' }, 404)
    const parsed = messageInput.safeParse(await context.req.json().catch(() => null))
    if (!parsed.success) return context.json({ error: 'invalid_message' }, 400)
    const { kind, about, subject, text } = parsed.data, sender = peopleMail(context.env), from = context.env.MAIL_FROM
    if (!sender || !from) return context.json({ error: 'mail_off' }, 409)
    const mail = { deliveryId: newUlid(), from, to: [email], subject, text, ...(kind === 'bill' ? { kind: 'transactional' as const } : {}) }
    const held = await companyStops(context.env).check({ ...mail, about })
    if (held.length) return context.json({ error: 'letter_held', held }, 409)
    const { status } = await sender.send(mail)
    return context.json({ status }, ['accepted', 'development'].includes(status) ? 202 : 502)
  })
}
