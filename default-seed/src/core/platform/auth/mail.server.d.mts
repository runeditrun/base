import type { MailSender } from '../../../../../modules/operator-auth/index.mjs'
import type { MailSender as PeopleMailSender } from '../../../../../modules/mail/index.mjs'
import type { Bindings } from '../bindings.server'
export function operatorMail(env: Bindings): MailSender | undefined;
export function peopleMail(env: Bindings): Pick<PeopleMailSender, 'send'> | undefined;
export function silentMail(env: Pick<Bindings, 'RER_DEMO' | 'AUTH_LOCAL' | 'AUTH_ORIGIN'>): boolean;
export function ownerOnlyMail(env: Pick<Bindings, 'MAIL_PROVIDER' | 'RER_DEMO' | 'AUTH_LOCAL' | 'AUTH_ORIGIN'>): boolean;
export function relayOwnerEmail(env: Pick<Bindings, 'OWNER_EMAIL'>): string | null;
export function operatorMailHooks(env: Bindings): { beforeMagicLink?: (input: { email: string }) => boolean; mailReaches?: (input: { email: string }) => boolean };
export function teamMail(env: Bindings): boolean;
