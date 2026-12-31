// The sign-in link is a credential: it is printed once, on the RER_OPEN line.
// The human summary only says where it is, and what kind of link it is.

// `rer dev --as` on a seed whose dev layer predates links for one account gets
// the checkout-key link with `as=`: say so, since that link can sign in as anyone.
export function memberKeyLink(openUrl) {
 let fragment; try { fragment = new URLSearchParams(new URL(openUrl).hash.slice(1)); } catch { return false; }
 return fragment.has('rer-dev') && Boolean(fragment.get('as')) && fragment.get('as') !== 'owner';
}
export const MEMBER_KEY_NOTE = "This app's local sign-in predates links for one account, so this RER_OPEN link carries the checkout's dev key, which can sign in as anyone here: keep it on this computer. Refreshing the seed's operator-auth copy from Base gives a 15-minute link for that one account.";

// Keep the local sharing advice in human output, including launches from older ready events.
export function devNotes({ notes = [], demo }) {
 return demo ? notes : [...notes, "Only this computer can open this local copy, and its links, QR codes and scripts won't work for others until you host the app."];
}

export function readySummary(ready) {
 const { url, openUrl, signedInAs, siteUrl } = ready;
 const lines = [openUrl
  ? `Your app is ready${signedInAs ? `, signed in as ${signedInAs}` : ''}: open the RER_OPEN link below on this computer.`
  : `Open your app on this computer: ${url}`];
 if (siteUrl) lines.push(`Help and public site preview (secondary): ${siteUrl}`);
 if (openUrl) lines.push(`App address (without sign-in): ${url}`, 'Keep the RER_OPEN link private: it signs in whoever opens it.');
 if (memberKeyLink(openUrl)) lines.push(MEMBER_KEY_NOTE);
 lines.push(...devNotes(ready));
 return lines;
}

// The one-line form for a server outside a checkout summary (preview, demo, detached).
export function readyLine({ url, openUrl }) {
 return openUrl ? 'Your app is ready: open the RER_OPEN link below on this computer.' : `Your app is ready, open it: ${url}`;
}
