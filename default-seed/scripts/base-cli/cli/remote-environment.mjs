import { declarationFor, checkEnvironmentName } from './deploy-declaration.mjs';
import { recordedDeployments } from './deployment-record.mjs';
import { missing, refuse } from './errors.mjs';
import { rerInvocation } from './shared.mjs';
import { httpsOrigin } from '../modules/deploy-kit/public-origin.mjs';

/** Which deployment `--target remote` means: --environment, else production when this checkout holds its
 * record, else the only one it holds. Returns the name with its record, and `state`, the record's path when
 * it is not where rer itself looks. A checkout without any record gives the name alone. */
export async function remoteEnvironment(project, options) {
 const { verb, environment: asked } = options, did = `Nothing was ${verb === 'import' ? 'imported' : 'exported'}.`;
 if (asked !== undefined) checkEnvironmentName(asked, did);
 // An owner's own session names its tool by --origin, and needs no deployment.
 else if (options.sessionFile && project.adapter?.portability?.hostedExport === undefined) return {};
 const { held, unreadable } = await recordedDeployments(project.root), names = [...held.keys()].sort();
 const choices = `Name one with --environment: ${names.join(', ')}.`;
 // An unreadable record may be the one that was meant, so another is never taken in its place unasked.
 const broken = held.has(asked ?? 'production') ? undefined : asked ?? [...unreadable.keys()][0];
 if (unreadable.has(broken)) throw refuse(`The deploy record for ${broken} (${unreadable.get(broken)}) cannot be read. Restore it from its backup, or run this from the checkout that deployed ${broken}. ${names.length ? `${choices} ` : ''}${did}`);
 const environment = asked ?? (names.length === 1 ? names[0] : 'production');
 if (!names.length) return { environment };
 if (!held.has(environment)) {
  const failure = asked === undefined
   ? missing(`This checkout holds several deploy records and none is named production. ${choices} ${did}`)
   : refuse(`This checkout holds no deploy record for ${asked}. ${choices} To reach ${asked}, run this from the checkout that deployed it. ${did}`);
  throw Object.assign(failure, { environment, availableDeployments: names.map(name => ({ environment: name, command: `${rerInvocation()} ${verb} --target remote --environment ${name}` })) });
 }
 if (options.origin !== undefined) await requireRecordedOrigin(project, new URL(options.origin).origin, environment, held, did);
 return { environment, ...held.get(environment) };
}

/** What is missing, and what to do, when a hosted copy needs a deployment and the checkout holds no record. */
export function noDeployRecord({ verb }, environment, { session = false } = {}) {
 const again = verb === 'import' ? 'Import' : 'Export';
 return `This checkout holds no deploy record. A deploy leaves it at .rer/deploy/ENVIRONMENT.json in the checkout that ran it. ${again} from that checkout, or restore that file here from its backup.${session
  ? ' Without it, add --origin URL and --session-file FILE, a private file with the owner\'s signed-in session cookie.'
  : ` This run used the name ${environment}: if the tool was deployed under another, add --environment NAME.`}`;
}

async function requireRecordedOrigin(project, origin, environment, held, did) {
 const addresses = await recordedOrigins(project, held.get(environment).record);
 // A record without an address cannot tell: the tool's own export script compares the origin.
 if (!addresses.length || addresses.includes(origin)) return;
 let other;
 for (const [name, { record }] of held) if ((await recordedOrigins(project, record)).includes(origin)) other ??= name;
 throw refuse(`--origin ${origin} is not the ${environment} deployment, which this checkout recorded at ${addresses.join(' and ')}. ${other ? `It is ${other}: add --environment ${other}` : 'Correct it, or leave --origin out'}. ${did}`);
}

// Where a deployment answers: the address its record names, and the public one its deploy configured.
async function recordedOrigins({ root, adapter }, record) {
 const receipt = record.receipt ?? record, vars = receipt.config?.vars;
 // A tool that deploys by its own script need not have rer's declaration: the recorded address stands alone.
 const originVar = vars && await declarationFor(root, adapter).then(({ value }) => value.originVar, () => undefined);
 return [...new Set([receipt.origin, vars?.[originVar]].map(httpsOrigin).filter(Boolean))];
}
