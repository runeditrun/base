import { refuse } from './errors.mjs';

/** What `--unpair` ended of the Business's rules for agents, what stays, and where the owner reads the rules that apply. */
export function policyOutcome({ door, ended, origin }) {
 if (!door) return [];
 return [...(ended ? [`The Business's rules for agents have ended${ended.waiting ? `, and so ${ended.waiting === 1 ? 'has the request its agents were waiting on' : `have the ${ended.waiting} requests its agents were waiting on`}` : ''}.`] : []),
  `This tool's own rules for agents apply now: check them at ${origin}/agents. Agent keys made there still work, and what those agents asked still waits for an answer there.`];
}

/** Why the Business's rules are still stored after its access has ended. */
export function policyUnfinished(error, { again, deploy, reason }) {
 const worker = error.resource?.replace('worker:', '');
 if (error.message === 'still-paired') return refuse(`The Business's rules for agents were kept, because the Worker ${worker} still holds a Business pairing. If this tool was paired again just now, that is right and nothing is left to do. If not, run ${deploy}, which takes the pairing off every Worker of this tool, then ${again}.`);
 if (error.message === 'owned-resource-replaced') return refuse(`The Business's rules for agents were kept, because the Worker ${worker} changed while this ran. Look in Cloudflare who changed it. If no Business is paired there, finish with: ${again}`);
 return refuse(`The Business has no access to this tool any more, but rer could not confirm that its rules for agents have ended there too (${reason}). Until they have, your own agents can be refused, or act by rules that are no longer shown. Finish it with: ${again}`);
}
