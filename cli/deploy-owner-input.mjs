import { rerInvocation } from '../onboarding/rer-invocation.mjs';
import { createInterface } from 'node:readline/promises';
import { invalid, missing, refuse } from './errors.mjs';
import { validOwnerName } from './parse.mjs';
import { normalizeEmail } from '../modules/operator-auth/policy.mjs';
import { savedSetupAnswers, rememberSetupAnswers } from './setup-answers.mjs';
import { shared } from './shared.mjs';
import { heldDeployments } from './deployment-record.mjs';
import { deployBusiness } from './deploy-business.mjs';
import { serverSaid, toolRefusal, refusalView } from './business/refusal.mjs';
import { redact } from './business/errors.mjs';

// Resolve the installer identity before building or uploading. Names are safe
// installer answers, not runtime secrets, and use the same custody as setup.
export async function deployOwnerInput({ root, adapter, setupSeed, options, signal, declaration, store, businessConnection, env = process.env }) {
 const key = adapter.input?.names?.name ?? 'displayName';
 const field = setupSeed?.model.fields[key];
 if (!field || field.type === 'password') {
  if (options.ownerName !== undefined) throw invalid('This installer does not declare an owner-name field; --owner-name is unsupported.');
  return { input: {} };
 }
 const project = { root, adapter, setupSeed };
 const input = await savedSetupAnswers(project, setupSeed.model) ?? {};
 const given = env[key]?.trim() ? env[key] : undefined;
 let displayName = options.ownerName ?? given ?? input[key];
 let remember = options.ownerName !== undefined || given === undefined;
 let ownerNameSource;
 if (!displayName?.trim() && adapter.hooks?.secrets) {
  const { readSettings } = await shared('adapter-settings.mjs');
  displayName = (await readSettings(root, adapter.hooks.secrets)).values[key];
 }
 if (!displayName?.trim()) {
  // A recorded bootstrap keeps its owner; resolving inputs needs no provider read.
  const held = (await heldDeployments(root)).find(item => item.environment === (options.environment ?? 'production'));
  if (['claimed', 'kept'].includes(held?.record.ownerClaim?.outcome)) return { input };
  if (!options.dryRun) {
   displayName = await businessOwnerName(businessConnection ?? deployBusiness(signal));
   if (displayName !== undefined) {
    remember = false;
    ownerNameSource = 'business';
   }
  }
 }
 if (!displayName?.trim()) {
  const defaults = await adapter.input?.defaults?.(root);
  displayName = [defaults?.[key], field.default].find(value => typeof value === 'string' && value.trim());
  if (displayName !== undefined || field.optional) {
   remember = false;
   if (displayName === undefined) {
    const emailField = setupSeed.manifest?.steps.find(step => step.type === 'owner-claim')?.emailField;
    if (!emailField) return { input };
    ownerNameSource = 'email';
    displayName = emailName(emailField, declaration, env);
    if (displayName === undefined) return { input, ownerNameSource };
   }
  } else {
   if (options.dryRun) return { input, neededForRealDeploy: [`owner name (--owner-name or ${rerInvocation()} setup)`] };
   displayName = await promptForName(options, signal);
  }
 }
 if (!validOwnerName(displayName)) throw invalid('Provide a valid owner name.');
 input[key] = displayName;
 if (!options.dryRun && remember) await rememberSetupAnswers(project, input);
 if (ownerNameSource === 'business') store.report(`owner name from your Business: ${displayName.trim()}`);
 return { input, displayName: displayName.trim(), ownerNameSource };
}

async function businessOwnerName(connection) {
 let handover;
 try { handover = await connection.readHandover(); }
 catch (error) { throw businessNameFailure(refusalView(error?.message).sentence); }
 if (!handover) return;
 const result = handover.result, facts = result?.structuredContent;
 if (result?.isError) throw businessNameFailure(serverSaid(toolRefusal(result).message).trimStart());
 if (!facts || typeof facts !== 'object' || Array.isArray(facts)) throw businessNameFailure('The handover response is invalid.');
 const name = facts.owner_name;
 if (name == null || typeof name === 'string' && !name.trim()) return;
 if (!validOwnerName(name) || redact(name) !== name) throw businessNameFailure('The handover returned an invalid owner name.');
 return name.trim();
}

function businessNameFailure(reason) {
 return refuse(`Could not read the owner name from your Business (read_handover).${reason ? ` ${reason}` : ''} Nothing was uploaded. Supply --owner-name "Your name" to deploy without it.`);
}

function emailName(emailField, declaration, env) {
 const key = declaration?.secrets?.find(item => item.binding === emailField)?.environment ?? emailField;
 try {
  const name = normalizeEmail(env[key]).split('@')[0];
  if (validOwnerName(name)) return name;
 } catch { /* Deploy handles missing or invalid owner email separately. */ }
}

async function promptForName(options, signal) {
 const advice = `Deploy needs your owner name; run ${rerInvocation()} deploy --owner-name "Your name" (or ${rerInvocation()} setup --owner-name "Your name"). Nothing was uploaded.`;
 if (options.nonInteractive || options.json || !process.stdin.isTTY) throw missing(advice);
 const prompt = createInterface({ input: process.stdin, output: process.stderr });
 const closed = new Promise((_, reject) => prompt.once('close', () => reject(missing(advice))));
 try { return await Promise.race([prompt.question('Your name (hosted owner): ', { signal }), closed]); }
 finally { prompt.close(); }
}
