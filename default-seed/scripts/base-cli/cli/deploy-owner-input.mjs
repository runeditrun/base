import { shared } from './shared.mjs';
import { invalid, refuse } from './errors.mjs';
import { validOwnerName } from './parse.mjs';
import { normalizeEmail } from '../modules/operator-auth/policy.mjs';
import { savedSetupAnswers, rememberSetupAnswers } from './setup-answers.mjs';
import { heldDeployments } from './deployment-record.mjs';
import { deployBusiness } from './deploy-business.mjs';
import { serverSaid, toolRefusal, refusalView } from './business/refusal.mjs';
import { redact } from './business/errors.mjs';

// Resolve the installer identity before building or uploading. Names are safe
// installer answers, not runtime secrets, and use the same custody as setup.
export async function deployOwnerInput({ root, adapter, setupSeed, options, signal, declaration, store, businessConnection, answerInput, env = process.env }) {
 const key = adapter.input?.names?.name ?? 'displayName';
 const field = setupSeed?.model.fields[key];
 if (!field || field.type === 'password') {
  if (options.ownerName !== undefined) throw invalid('This installer does not declare an owner-name field; --owner-name is unsupported.');
  return { input: {} };
 }
 const project = { root, adapter, setupSeed };
 const input = await savedSetupAnswers(project, setupSeed.model) ?? {};
 const given = env[key]?.trim() ? env[key] : undefined;
 let displayName = options.ownerName ?? answerInput?.answers[key] ?? given ?? input[key];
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
  remember = false;
  if (displayName === undefined) {
   const emailField = setupSeed.manifest?.steps.find(step => step.type === 'owner-claim')?.emailField;
   const fromEmail = emailField && emailName(emailField, declaration, env);
   displayName = fromEmail || 'Owner';
   ownerNameSource = fromEmail ? 'email' : 'default';
  }
 }
 if (!validOwnerName(displayName)) throw invalid('Provide a valid owner name.');
 input[key] = displayName;
 if (!options.dryRun && !answerInput && remember) await rememberSetupAnswers(project, input);
 if (ownerNameSource === 'business') store.report(`owner name from your Business: ${displayName.trim()}`);
 return { input, displayName: displayName.trim(), ownerNameSource };
}

async function businessOwnerName(connection) {
 let handover;
 try { handover = await connection.readHandover(); }
 catch (error) {
  if (error.outcomeUnknown) throw refuse(`Could not read the Business owner name. ${error.message} Nothing was uploaded.`);
  throw businessNameFailure(refusalView(error?.message).sentence);
 }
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
