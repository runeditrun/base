import { refuse } from './errors.mjs';

// What `rer deploy --business` tells the owner: why it changed nothing, and what holds from now on.

/** Why the setting was not changed. Undefined for a failure that is not about the setting itself. */
export function businessAccessRefusal(error, { again, deploy, signin, access }) {
 if (error.message === 'business-access-not-ended') return refuse(`The Business may only ask from now on, but the tool did not answer, so what was let in while the new version took over may not have ended yet. Run ${again} again.`);
 const why = {
  'business-access-unlinked': 'this tool is linked to no Business, so nothing the Business signs works here already.',
  'business-access-unreadable-link': `the link on this Worker cannot be read in full. Apply it again with ${deploy} --pair and the trust_env_file app.pair gives, then run ${again} again.`,
  'business-access-page-worker': 'this tool also has a page Worker that holds the link, and rer cannot change both as one.',
  'business-access-unsupported': `the version that runs now does not know this setting, or did not answer. Update the tool first, then run ${again} again.`,
  'business-access-our-mailbox': "this tool's customer mail comes in and goes out through Run Edit Run, and that would stop. Connect your own mailbox or mail provider in the tool, take RER_MAILBOX_ID off, then run the same command again.",
  'business-access-no-way-in': `you could not prove who you are in this tool without mail from Run Edit Run, which ends with this setting. While that mail still comes, set a password in the tool, or give it your own mail provider. Then run ${again} again. A link from ${signin} opens the tool, but may not be enough to answer a request.`,
  'business-access-moved': `this Worker changed while the command ran. Run ${again} again.`,
  'owner-not-claimed': `nobody owns this tool yet, so nobody could sign in to answer. ${deploy} claims the owner first.`,
  'owner-signin-unsupported': 'this tool signs its owner in by its own way, which rer cannot check.',
  'owner-signin-ambiguous': 'more than one database of this tool holds sign-in links, so rer cannot tell which one signs you in.',
  'business-only-asks': `in this tool the Business may ask and not enter, and --pair would let it in again. If you want that, run ${deploy} --business enter first.`,
 }[error.message];
 return why && refuse(`Nothing was changed: ${why}${access ? '' : ' To take the Business off altogether, use --unpair.'}`);
}

export function businessAccessOutcome({ access, unchanged, ended, alsoEnds, owner }, { environment, deploy, signin }) {
 if (access === 'enter') return [unchanged ? 'The Business may already enter this tool: no new version was made.'
  : 'The Business may enter this tool again, as before this setting. Its next signed rules apply as soon as it sends them, also to your own agent, and a key that may ask to write to a customer stops working.'];
 return [unchanged ? 'The Business may already ask here and not enter, and nothing else: no new version was made.'
  : `The Business may now ask in this tool and not enter. One new version of the running code serves the ${environment} environment; nothing was built, and every other setting was kept.`,
 ...(unchanged ? [] : !ended ? ['It could not enter before this either, so what you set up here stays: you stay signed in, and your rules, your own agent\'s key and the requests that wait go on.'] : [
  'Everybody is signed out, and every pass, agent key, connected app, open request, lasting yes and rule for agents given before has ended. Sign-in mail through Run Edit Run is off here.',
  // rer hides whatever follows "secret:" or "key:" in what it prints, so the tool's sentence gets a dash for its colon.
  ...(alsoEnds ? [`This tool itself adds: ${alsoEnds.replace(/:(?=\s)/g, ' –')}`] : []),
  `Sign in ${owner ? `as ${owner} ` : ''}with your password or your own mail provider's link. ${signin} opens the tool too, but may not be enough to answer a request. Then set your rules for agents and make your own agent's key at /agents, and look through the people, API keys and webhooks: those stay as they were.`]),
 access === 'ask-with-words' ? 'The words of a waiting request, which can quote a customer, go to your Business through the helper on your computer. Your answer comes back the same way. For that, make a key at /agents that may look, work and ask, and save it yourself with pack/own-key, in a terminal in your company folder. Your agent has the steps in pack/skills/set-up/own-key.md. If they are not there, run Connect again on that computer first.'
  : 'No words of a waiting request leave the tool. Your Business shows how many wait, and you answer them here.',
 'This is about what your Business signs. While it can still use your Cloudflare account, Run Edit Run can read what the tool stores there, and undo this choice. To end that, take its permission back in Cloudflare.',
 `Later deploys keep this. ${deploy} --business enter turns it off. A rollback in Cloudflare to a version from before it was on lets the Business in again.`];
}
