import { accentInk } from '../../branding.mjs';
import { escapeHtml } from '../../http.mjs';
import { linkExpiry } from './expiry.mjs';

/** The confirmation address a link carries: the mailed one, or the invitation link an owner hands on. */
export function linkUrl(origin, token) {
  const url = new URL('/auth/confirm', origin);
  url.searchParams.set('token', token.token);
  return url.href;
}

/** A notice of something that has happened to the reader's own sign-in, in the frame of the link mail. */
function noticeMessage(config, heading, lines) {
  const closing = config.branding.wording?.mail;
  const all = [...lines, ...(closing ? [closing] : [])];
  return {
    subject: heading, text: all.join('\n\n'),
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(heading)}</title></head><body style="margin:0;font-family:Arial,sans-serif;background:#fff;color:#172033"><main style="max-width:480px;margin:0 auto;padding:32px 24px"><h1>${escapeHtml(heading)}</h1>${all.map(line => `<p>${escapeHtml(line)}</p>`).join('')}</main></body></html>`,
  };
}
export function ownerKeyNotice(config, { replaced, at }) {
  const { productName } = config.branding;
  const when = `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  return noticeMessage(config, `${replaced ? 'New owner key' : 'Owner key made'} for ${productName}`, [
    `${replaced ? 'A new owner key replaced the earlier one' : 'An owner key was made'} on ${when}. It signs in as the owner of ${productName} without email.`,
    `If this was you, there is nothing to do. If not, sign in, make a new key at ${config.origin}/auth/owner-key, which ends this one, and then end the sessions you do not know.`,
  ]);
}
export function emailNotice(config, at) {
  const { productName } = config.branding;
  return noticeMessage(config, `Your sign-in address for ${productName} was changed`, [
    `Since ${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC this address no longer signs you in to ${productName}. The new one does.`,
    `If you did not ask for this, tell the owner of ${productName} now: they can end your sessions and turn the account off.`,
  ]);
}

export function linkMessage(config, token, url) {
  const { productName, accentColor } = config.branding;
  // The installation's own closing line (branding.wording.mail), after the link in both parts.
  const closing = config.branding.wording?.mail;
  const invitation = token.kind === 'invite', stepUp = token.kind === 'step_up', address = token.kind === 'email';
  const action = invitation ? 'accept your invitation to' : stepUp ? 'confirm a sensitive change in' : address ? 'use this address to sign in to' : 'sign in to';
  const minutes = (invitation ? config.invitationSeconds : config.linkSeconds) / 60;
  const expiry = `This link works once and expires in ${linkExpiry(minutes)}.${address ? ' Open it in the browser where you asked for it. If you did not ask, ignore this mail: nothing changes.' : ''}`;
  const heading = invitation ? `Accept your invitation to ${productName}` : stepUp ? `Confirm it's you in ${productName}` : address ? `Confirm your new sign-in address for ${productName}` : `Confirm sign-in to ${productName}`;
  return {
    subject: invitation ? `You're invited to ${productName}` : stepUp || address ? heading : `Your sign-in link for ${productName}`,
    text: `Open this link to review and confirm. On the confirmation page, press Confirm to ${action} ${productName}. ${expiry}\n\n${url}${closing ? `\n\n${closing}` : ''}`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(heading)}</title></head><body style="margin:0;font-family:Arial,sans-serif;background:#fff;color:#172033"><main style="max-width:480px;margin:0 auto;padding:32px 24px"><h1>${escapeHtml(heading)}</h1><p>Open this link to review and confirm. On the confirmation page, press Confirm to ${action} ${escapeHtml(productName)}.</p><p>${expiry}</p><p><a href="${escapeHtml(url)}" style="display:inline-block;padding:14px 24px;border:1px solid #64748b;border-radius:8px;background:${accentColor};color:${accentInk(accentColor)};font-family:Arial,sans-serif;font-weight:bold;text-decoration:none">Confirm</a></p>${closing ? `<p>${escapeHtml(closing)}</p>` : ''}</main></body></html>`,
  };
}
