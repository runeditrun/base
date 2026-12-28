import { createMailSender, createOwnerRelaySender } from '../../../../../modules/mail/index.mjs'
import { localDevelopmentEnabled } from './local.server.mjs'
import { createBusinessSettings } from '../../../../../modules/business-settings/index.ts'
import { parseAddress } from '../../../../../modules/mail/src/core/validation.mjs'

// The company name only dresses the From line. When it cannot be read, the mail goes from MAIL_FROM as configured. The
// warning is fixed words: an error's name or message is whatever threw it chose. Only the read is caught, never the send.
async function companyName(env) {
  const settings = createBusinessSettings({ db: env.DB, business: { settings: 1, values: ['display_name'] } })
  try { return await settings.resolve('display_name', null) }
  catch {
    console.warn('Mail goes from the configured address without the company name: reading it failed. If this keeps happening, check that the app can read its settings from its database.')
    return null
  }
}

function businessSender(env, sender) {
  return { async send(message) {
    const name = await companyName(env)
    if (typeof name === 'string') {
      // Encode punctuation that the mail facade cannot represent in an unquoted
      // display name. This is RFC 2047 header encoding, not a different value.
      const display = /[<>"\\]/.test(name) ? `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(name)))}?=` : name
      message = { ...message, from: `${display} <${parseAddress(message.from).email}>` }
    }
    return sender.send(message)
  } }
}

// The Business relay delivers to the Business owner only. The development and
// demo senders take precedence in operatorMail, so they are never owner-only.
export function ownerOnlyMail(env) {
  return env.MAIL_PROVIDER === 'rer' && env.RER_DEMO !== '1' && !localDevelopmentEnabled(env)
}

// The address the relay mails; an unreadable owner admits no one.
export function relayOwnerEmail(env) {
  try { return parseAddress(env.OWNER_EMAIL).email.toLowerCase() } catch { return null }
}

// On the relay a non-owner address is answered like an unknown one: no link, no
// send, so the public response does not reveal who is a teammate.
export function operatorMailHooks(env) {
  if (!ownerOnlyMail(env)) return {}
  return { beforeMagicLink: ({ email }) => email === relayOwnerEmail(env), mailReaches: ({ email }) => email === relayOwnerEmail(env) }
}

// Whether mail from this tool reaches people other than the owner. Where it does not, the owner sets their sign-in address.
export function teamMail(env) {
  return Boolean(operatorMail(env) && env.MAIL_FROM) && env.RER_DEMO !== '1' && !localDevelopmentEnabled(env) && !ownerOnlyMail(env)
}

// A demo and a local copy use the development sender: it accepts a message and sends nothing.
export function silentMail(env) {
  return env.RER_DEMO === '1' || localDevelopmentEnabled(env)
}

// Mail to a person on file. The relay takes it for any address and refuses a letter to somebody who said stop.
export function peopleMail(env) {
  return ownerOnlyMail(env) ? createMailSender({ provider: 'rer', mode: 'production', relayUrl: env.MAIL_RELAY_URL, apiKey: env.MAIL_API_KEY }) : operatorMail(env)
}

// Construct only on a send: first-owner setup never depends on mail credentials.
export function operatorMail(env) {
  if (silentMail(env)) {
    return createMailSender({ provider: 'development', mode: 'development' })
  }
  if (!env.MAIL_PROVIDER || env.MAIL_PROVIDER === 'none' || env.MAIL_PROVIDER === 'development') return undefined
  if (env.MAIL_PROVIDER === 'rer') {
    return createOwnerRelaySender({ ownerEmail: env.OWNER_EMAIL, relayUrl: env.MAIL_RELAY_URL, apiKey: env.MAIL_API_KEY })
  }

  return businessSender(env, {
    async send(message) {
      if (!['resend', 'sendgrid', 'cloudflare'].includes(env.MAIL_PROVIDER)) {
        throw new Error('unsupported_mail_provider')
      }
      return createMailSender({
        provider: env.MAIL_PROVIDER,
        mode: 'production',
        apiKey: env.MAIL_API_KEY,
        ...(env.MAIL_PROVIDER === 'cloudflare' ? { accountId: env.MAIL_ACCOUNT_ID } : {}),
      }, env.MAIL_PROVIDER === 'cloudflare' ? { EMAIL: env.EMAIL } : {}).send(message)
    },
  })
}
