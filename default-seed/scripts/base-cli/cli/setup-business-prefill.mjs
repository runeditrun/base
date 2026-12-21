import { refuse } from './errors.mjs';
import { webAddress } from './company.mjs';
import { deployBusiness } from './deploy-business.mjs';
import { serverSaid, toolRefusal, refusalView } from './business/refusal.mjs';

// A setup field declaring "prefill": "company-website" takes the company's live
// site from the connected Business (read_handover website.address, which the
// owner gave at Start) when it is still empty and this run's answers do not name
// it. Not connected, or no address: it stays empty and setup asks as before.
export async function businessPrefills({ fields, answers, supplied, signal }) {
 const wanted = fields.filter(field => field.prefill === 'company-website' && !Object.hasOwn(supplied, field.name) && !answers[field.name]);
 if (!wanted.length) return [];
 const name = wanted.map(field => field.name).join(', ');
 const failure = reason => refuse(`Could not read the company's website from your Business (read_handover).${reason ? ` ${reason}` : ''} Nothing was saved. Give ${name} in the answers file (an empty string leaves it unset) to set up without it.`);
 let handover;
 try { handover = await deployBusiness(signal).readHandover(); }
 catch (error) {
  if (error.outcomeUnknown) throw refuse(`Could not read the Business website. ${error.message} No local answers were saved.`);
  throw failure(refusalView(error?.message).sentence);
 }
 if (!handover) return [];
 const result = handover.result, facts = result?.structuredContent;
 if (result?.isError) throw failure(serverSaid(toolRefusal(result).message).trimStart());
 if (!facts || typeof facts !== 'object' || Array.isArray(facts)) throw failure('The handover response is invalid.');
 const given = facts.website?.address;
 if (given == null || typeof given === 'string' && !given.trim()) return [];
 const address = webAddress(given);
 if (!address) throw failure('The handover returned a website that is not a web address.');
 for (const field of wanted) answers[field.name] = address;
 return wanted.map(field => ({ name: field.name, value: address }));
}
