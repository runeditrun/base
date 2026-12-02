import { useRef, useState } from 'react'

export type InviteLinkValue = { email: string; url: string; expiresAt: number }

/** The one-time invitation link handed to the owner when its email could not reach the invitee. It lives in this
 * page's memory only: the app never stores, logs or sends it anywhere else. */
export function InviteLink({ value, timezone }: { value: InviteLinkValue; timezone: string }) {
  const field = useRef<HTMLInputElement>(null)
  const [copied, setCopied] = useState('')
  async function copy() {
    try { await navigator.clipboard.writeText(value.url); setCopied('Copied.') }
    catch { field.current?.select(); setCopied('Your browser blocked copying: the link is selected, copy it yourself.') }
  }
  return <div className="invite-link">
    <p>The invitation email did not reach {value.email}. Copy this link and send it to them yourself. It works once and
      stops working on {new Date(value.expiresAt).toLocaleString(undefined, { timeZone: timezone })}. Whoever opens it
      first joins as {value.email}, so send it only to them.</p>
    <label>Invitation link for {value.email} <input ref={field} readOnly value={value.url} onFocus={(event) => event.currentTarget.select()} /></label>
    <button type="button" onClick={() => void copy()}>Copy link</button>
    {copied ? <p role="status">{copied}</p> : null}
  </div>
}
