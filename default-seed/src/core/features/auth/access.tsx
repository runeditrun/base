import { useEffect, useState, type FormEvent } from 'react'
import type { OperatorListing, Session } from '../../../../../modules/operator-auth/index.mjs'
import { isLocalRun } from './local-run'
import { InviteLink, type InviteLinkValue } from './invite-link'

const words: Record<string, string> = {
  display_name_taken: 'An owner here already has this name. Choose another one.',
  owner_restores_access: 'An owner or the Business may have removed this person. Ask an owner to give their access back.',
}
type SessionRow = { id: string; kind: string; createdAt: number; expiresAt: number; active: boolean }
type OperatorRow = OperatorListing & { signInUrl?: string }
export function OperatorAccess({ timezone = 'UTC', ownerOnlyMail = false, teamMail = true }: { timezone?: string; ownerOnlyMail?: boolean; teamMail?: boolean }) {
  const [session, setSession] = useState<Session>()
  const [operators, setOperators] = useState<OperatorRow[]>([])
  const [sessions, setSessions] = useState<SessionRow[]>([])
  const [message, setMessage] = useState('')
  const [localInvite, setLocalInvite] = useState<{ email: string; href?: string }>()
  const [inviteLink, setInviteLink] = useState<InviteLinkValue>()
  const [selected, setSelected] = useState<string>()
  async function request(path: string, input?: object) {
    const response = await fetch(`/auth/${path}`, input ? {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    } : undefined)
    if (!response.ok) {
      const body = await response.json().catch(() => ({})) as { error?: string }
      throw new Error(words[body.error ?? ''] ?? body.error ?? 'Request failed')
    }
    if (response.status === 204) { await response.text(); return undefined }
    return response.json()
  }
  async function refresh(operatorId?: string) {
    const current = await request('session') as Session
    setSession(current)
    if (current.operator.role !== 'member') setOperators(await request('operators') as OperatorRow[])
    setSessions(await request(`sessions${operatorId ? `?operatorId=${encodeURIComponent(operatorId)}` : ''}`) as SessionRow[])
  }
  useEffect(() => { void refresh().catch((error: Error) => setMessage(error.message)) }, [])
  async function mutate(path: string, input: object) {
    try {
      await request(path, input)
      if (path === 'session/revoke' && 'sessionId' in input && input.sessionId === session?.id) {
        window.location.href = '/signin'
        return
      }
      setMessage('Saved.'); await refresh(selected)
    }
    catch (error) { setMessage((error as Error).message) }
  }
  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    await sendInvite(String(form.get('email')), form.get('displayName'), form.get('role'))
  }
  // The normal invitation, also behind Re-invite: the same email, name and role.
  async function sendInvite(email: string, displayName: unknown, role: unknown) {
    setLocalInvite(undefined); setInviteLink(undefined)
    try {
      const result = await request('invite', { email, displayName, role, returnTo: '/app' }) as { delivery?: 'none' | 'failed'; signInUrl?: string; inviteUrl?: string; expiresAt?: number }
      // The mail could not reach them: the owner who invited them is handed the one-time link to pass on.
      if (result.inviteUrl && result.expiresAt) { setInviteLink({ email, url: result.inviteUrl, expiresAt: result.expiresAt }); setMessage('Saved. No email was sent.') }
      // A development mail provider sends nothing: say so rather than claim an invitation went out.
      // The way to sign in on this computer is only true of a local run; a hosted demo has its own "Sign in as" action below.
      else if (result.delivery === 'none') {
        if (isLocalRun(window.location.hostname)) { setLocalInvite({ email, href: result.signInUrl }); setMessage('Saved. No email was sent: this app has no mail provider set up.') }
        else setMessage('Saved. No email was sent.')
      }
      else setMessage('Invitation sent.')
      await refresh(selected)
    } catch (error) { setMessage((error as Error).message) }
  }
  // A wrong sign-in email is corrected here: after a fresh proof (rer signin, a
  // recent email-link sign-in, or the step-up link sent to the current address).
  // The new address counts once the link sent to it is opened; without mail to
  // the team, the owner sets a teammate's address in the list below.
  async function changeEmail(event: FormEvent<HTMLFormElement>, operatorId?: string) {
    event.preventDefault()
    const email = new FormData(event.currentTarget).get('email')
    try {
      const result = await request(operatorId ? 'operator/email' : 'email', { email, ...(operatorId ? { operatorId } : {}) }) as { status?: string }
      setMessage(result.status === 'confirm_sent' ? `Open the link just sent to ${email} in this browser. Until then you sign in with your current email.` : 'Saved.')
      await refresh(selected)
    }
    catch (error) {
      const code = (error as Error).message
      if (code === 'owner_decides_email') { setMessage('No email from this tool reaches that address, so it cannot be confirmed. Ask the owner to change your sign-in email.'); return }
      if (code !== 'step_up_required') { setMessage(code); return }
      try {
        await request('step-up', { action: 'email:change', returnTo: '/app' })
        setMessage('To confirm it is you, open the link just sent to your current email, then save again.')
      }
      catch (inner) { setMessage((inner as Error).message) }
    }
  }
  async function changeName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await mutate('display-name', { displayName: new FormData(event.currentTarget).get('displayName') })
  }
  return <section className="auth-panel">
    <h2>Operator access</h2>
    {session ? <p>{session.operator.email} · {session.operator.role}</p> : null}
    {session ? <form key={session.operator.displayName} onSubmit={changeName}>
      <label>Your name <input name="displayName" required maxLength={120} autoComplete="name" defaultValue={session.operator.displayName} /></label>
      <button type="submit">Save name</button>
    </form> : null}
    {session ? <form key={session.operator.email} onSubmit={changeEmail}>
      <label>Your sign-in email <input name="email" type="email" required defaultValue={session.operator.email} /></label>
      <button type="submit">Save email</button>
    </form> : null}
    <button onClick={() => { void request('signout', {}).then(() => { window.location.href = '/signin' }).catch((error: Error) => setMessage(error.message)) }}>Sign out</button>
    {message === 'unauthenticated'
      ? <p role="status">Your sign-in has ended, so nothing was saved. <a href="/signin?returnTo=%2Fapp" target="_blank" rel="noopener">Sign in again</a> in a new tab, then come back to this one and save again. What you typed is still here.</p>
      : message ? <p role="status">{message}</p> : null}
    {inviteLink ? <InviteLink value={inviteLink} timezone={timezone} /> : null}
    {localInvite ? <p>{localInvite.email} can sign in on this computer. {localInvite.href ? <><a href={localInvite.href}>Open their invitation</a> in a browser where you opened the app from the terminal, or </> : null}run <code>rer dev --as {localInvite.email}</code>.</p> : null}
    {session && session.operator.role !== 'member' ? <>
      {session.operator.role === 'owner' ? <><p><a href="/agents/keys">Let your own agent in</a></p><p><a href="/auth/settings/identity">Business and sign-in settings</a></p></> : null}
      <h3>Invite an operator</h3>
      {ownerOnlyMail && session.operator.role === 'owner' ? <p>Email from this tool reaches only you, the Business owner, so invitations are not emailed. When you invite someone here, you get a one-time link to send them yourself.</p> : null}
      {ownerOnlyMail && session.operator.role !== 'owner' ? <p>Invitations are off: this tool sends email through the Business relay, which reaches only the Business owner. Teammates get no invitation, sign-in or confirmation email.</p> : <form onSubmit={invite}>
        <label>Name <input name="displayName" required maxLength={200} /></label>
        <label>Email <input name="email" type="email" required /></label>
        <label>Role <select name="role"><option value="member">Member</option>{session.operator.role === 'owner' ? <><option value="admin">Admin</option><option value="owner">Owner</option></> : null}</select></label>
        <button type="submit">{ownerOnlyMail ? 'Create invitation link' : 'Send invitation'}</button>
      </form>}
      <h3>Operators</h3>
      <ul>{operators.map((operator) => <li key={operator.id}>
        <p>{operator.email} · {operator.role} · {operator.needsInvite ? 'needs a new invite' : operator.status}</p>
        {operator.needsInvite ? <p>{operator.displayName} cannot sign in until they accept a new invitation{ownerOnlyMail && session.operator.role !== 'owner' ? '. Invitations are off for this tool.' : '.'}</p> : null}
        {operator.needsInvite && (!ownerOnlyMail || session.operator.role === 'owner') ? <><button onClick={() => void sendInvite(operator.email, operator.displayName, operator.role)}>Re-invite</button>{' '}</> : null}
        {operator.signInUrl ? <a href={operator.signInUrl}>Sign in as {operator.displayName}</a> : null}{' '}
        <button onClick={() => { setSelected(operator.id); void refresh(operator.id).catch((error: Error) => setMessage(error.message)) }}>Show sessions</button>{' '}
        {operator.status !== 'invited' && !operator.needsInvite ? <button onClick={() => void mutate('operator/status', { operatorId: operator.id, status: operator.status === 'active' ? 'inactive' : 'active' })}>{operator.status === 'active' ? 'Deactivate' : 'Reactivate'}</button> : null}
        {session.operator.role === 'owner' ? <label> Role <select aria-label={`Role for ${operator.email}`} value={operator.role} onChange={(event) => void mutate('operator/role', { operatorId: operator.id, role: event.target.value })}><option value="member">Member</option><option value="admin">Admin</option><option value="owner">Owner</option></select></label> : null}
        {!teamMail && session.operator.role === 'owner' && operator.role !== 'owner' && operator.status === 'active' ? <form key={operator.email} onSubmit={(event) => void changeEmail(event, operator.id)}>
          <label>Sign-in email <input name="email" type="email" required defaultValue={operator.email} aria-label={`Sign-in email for ${operator.displayName}`} /></label>
          <button type="submit">Save email</button>
        </form> : null}
      </li>)}</ul>
    </> : null}
    <h3>Sessions</h3>
    {selected ? <button onClick={() => { setSelected(undefined); void refresh().catch((error: Error) => setMessage(error.message)) }}>Show my sessions</button> : null}
    <ul>{sessions.map((item) => <li key={item.id}>{item.kind} · {item.active ? 'Active' : 'Ended'} · expires {new Date(item.expiresAt).toLocaleString(undefined, { timeZone: timezone })}{' '}{item.active ? <button onClick={() => void mutate('session/revoke', { sessionId: item.id })}>Revoke</button> : null}</li>)}</ul>
  </section>
}
