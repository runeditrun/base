// What Cloudflare refused because of the account itself, in words its owner can act on: no key and no retry changes it.
const needs = [
 [({ code }) => code === 10042, 'This Cloudflare account has R2, its file storage, switched off, and this tool keeps files there. The account\'s owner turns it on once, in the dashboard under R2 Object Storage: https://dash.cloudflare.com/?to=/:account/r2/overview'],
 // Queues says its free limit with a code: https://developers.cloudflare.com/queues/reference/error-codes/
 [({ code, message }) => code === 10253 || /workers paid|free plan/i.test(message ?? ''), 'This Cloudflare account\'s plan does not include something this tool uses, or its free amount is used up. The account\'s owner chooses Workers Paid, in the dashboard under Workers & Pages: https://dash.cloudflare.com/?to=/:account/workers/plans'],
];

/** The sentence for the owner, or undefined when the refusal is about something else. */
export function accountNeed(error) {
 const refused = error?.providerRefusal?.errors ?? [];
 return needs.find(([matches]) => refused.some(item => item && matches(item)))?.[1];
}
