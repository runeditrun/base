import { rerInvocation } from './shared.mjs';
import { resolve } from 'node:path';
import { authoringVerbs, browserInstallVerb, cloudflareVerb, commonFlags, logsVerb, serverDefaults, signinVerb, sizeVerb, smokeVerb, verbs } from './contract.mjs';
import { invalid, refuse } from './errors.mjs';
import { isLoopbackHost } from '../modules/operator-auth/loopback.mjs';
import { accountNameRule, uuid } from '../modules/deploy-kit/validation.mjs';
import { businessAccessValues } from '../modules/business-access/setting.mjs';
import { normalizeEmail } from '../modules/operator-auth/policy.mjs';
import { appSignInHelp } from './app-address.mjs';
const booleans = new Set(['--help', '--json', '--non-interactive', '--yes', '--dry-run', '--stop', '--detach', '--foreground', '--no-queue', '--legacy-v1', '--acknowledge-unverified-metadata', '--acknowledge-unverified-schema-objects', '--door', '--direct', '--site', '--remove', '--demo', '--offline', '--from-api', '--mail', '--allow-seed-defaults', '--version-only', '--pair', '--unpair', '--login', '--logout', '--device', '--use-keyring']);
export const mailbox = value => typeof value === 'string' && value.length <= 254 && /^[a-zA-Z0-9.!+_%\-]+@[a-zA-Z0-9\-]+(?:\.[a-zA-Z0-9\-]+)+$/.test(value);
// Match the hosted bootstrap's display name limit before any upload.
export const validOwnerName = value => typeof value === 'string' && Boolean(value.trim()) && value.length <= 120 && !/[\p{Cc}\p{Cf}]/u.test(value);
// A loopback host: the shared predicate (including `*.localhost` door names),
// plus `::1` as --host and a bracket-stripped hostname spell it.
export const loopback = host => host === '::1' || isLoopbackHost(host);
// The addresses rer binds directly. A `*.localhost` name is reached through the
// front door; binding one would give a `::1`-only listener on macOS.
export const listenHost = host => ['127.0.0.1', 'localhost', '::1'].includes(host);
// rer serves localhost on 127.0.0.1: every client resolving localhost reaches
// it, while a socket bound by name can land on ::1 where Linux clients (with
// AI_ADDRCONFIG) and WSL2's forwarding look only at 127.0.0.1.
export const bindAddress = host => host === 'localhost' ? '127.0.0.1' : host;
export const origin = (host, port) => `http://${host === '::1' ? '[::1]' : host}:${port}`;

export function parse(argv, cwd = process.cwd(), { independent = false, deferTail = false, flags } = {}) {
 const [verb, ...args] = argv;
 if (!verb || verb === '--help') return { help: true };
 if (verb === 'listing') return { verb, listingArgs: args };
 // Release validates its own flags, including its integer publication scan timeout.
 if (verb === 'release') return { verb, releaseArgs: args };
 if (verb === 'archive') return { verb, archiveArgs: args };
 // rer demo is rer dev --demo.
 if (verb === 'demo' && !independent) return parse(['dev', '--demo', ...args], cwd, { independent, deferTail });
 // Independent projects own verb names; only the common wrapper flags apply
 // to unknown names. Profile resolution rejects undeclared commands later.
 if (!/^[a-z][a-z0-9-]*$/.test(verb)) throw invalid(`Unknown rer command. Run ${rerInvocation()} --help.`);
 const allowed = new Set(independent ? [...commonFlags,...(['install','setup','build','verify','deploy','release','export','import','dev','preview'].includes(verb)?['--no-queue']:[])] : flags ?? (verbs[verb] ?? authoringVerbs[verb] ?? (verb === 'signin' ? signinVerb : verb === 'cloudflare' ? cloudflareVerb : verb === 'smoke' ? smokeVerb : verb === 'size' ? sizeVerb : verb === 'browser-install' ? browserInstallVerb : verb === 'logs' ? logsVerb : undefined))?.flags ?? commonFlags), options = { verb, cwd: resolve(cwd), forwarded: [], supplied: new Set() };
 let separator = false;
 for (let i = 0; i < args.length; i++) {
  const flag = args[i];
  if (flag === '--') { if (separator) throw invalid('Use only one -- separator.'); separator = true; if (independent || deferTail) { options.forwarded = args.slice(i + 1); break; } continue; }
  if (separator && !flag.startsWith('--')) { options.forwarded.push(...args.slice(i)); break; }
  // pnpm run VERB -- FLAGS forwards the separator before wrapper flags.
  if (separator && !allowed.has(flag) && !flag.startsWith('--')) { options.forwarded.push(...args.slice(i)); break; }
  if (!allowed.has(flag)) {
   if(flag==='--strictPort')throw invalid('Unsupported --strictPort. Use --port PORT; strict port binding is automatic.');
   const suggestion=[...allowed].sort((a,b)=>distance(flag,a)-distance(flag,b))[0];
   throw invalid(`Unsupported flag ${/^--[a-zA-Z-]{1,40}$/.test(flag)?flag:'(invalid)'} for ${verb}.${suggestion?` Did you mean ${suggestion}?`:''} Run ${rerInvocation()} ${verb} --help.`);
  }
  // Several secrets change in one deploy: --set-secret A --set-secret B is --set-secret A,B.
  const listed = ['--set-secret', '--unset-secret', '--edition-migration', '--copy', '--env-file'].includes(flag);
  if (options.supplied.has(flag) && !listed) throw invalid(`Repeated flag ${flag} for ${verb}. Run ${rerInvocation()} ${verb} --help.`);
  options.supplied.add(flag);
  const key = flag.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  if (booleans.has(flag)) options[key] = true;
  else {
   const value = args[++i];
   if (value === undefined || value.startsWith('--') || !value.trim()) throw invalid(`A value is required for ${flag}.`);
   // Several --env-file files are read as one; envFile names the first.
   if (flag === '--env-file') options.envFiles = [...(options.envFiles ?? []), value];
   options[key] = flag === '--copy' ? [...(options[key] ?? []), value]
    : flag === '--env-file' ? options[key] ?? value
    : listed && options[key] !== undefined ? `${options[key]},${value}` : value;
  }
 }
 if (options.help) return options;
 if (deferTail) { options.cwd=resolve(cwd,options.cwd);return options; }
 if (verb === 'refresh-base' && !independent && !options.ref && (!options.copy || options.baseArchive || options.fromApi)) throw invalid(`Provide --ref with the full immutable Base commit or use --copy with the exact rer pin and a Git Base source. Run ${rerInvocation()} refresh-base --help.`);
 if (verb === 'smoke' && options.local && (!['recorder', 'none'].includes(options.local) || options.envFile || options.environment)) throw invalid('--local takes recorder or none and uses only isolated settings. Omit --environment and --env-file.');
 if (options.detach && options.foreground) throw invalid('Choose one of --detach and --foreground.');
 if(options.stop && ['--port','--host','--idle-timeout','--detach','--foreground','--no-queue','--as','--models','--models-service','--door','--direct'].some(flag=>options.supplied.has(flag)))throw invalid('--stop cannot be combined with start-only flags.');
 // --port and --host always mean direct mode; --door and --direct pick a mode.
 if(options.door&&options.direct)throw invalid('Choose one of --door and --direct.');
 if(options.door&&['--port','--host'].some(flag=>options.supplied.has(flag)))throw invalid('--door cannot be combined with --port or --host, which always serve directly.');
 if(options.models!==undefined && !['fake','live'].includes(options.models))throw invalid('--models takes fake or live.');
 if(options.modelsService!==undefined && options.models!=='live')throw invalid('--models-service requires --models live.');
 if(options.as!==undefined) {
  if(options.as.includes('@')) {
   try { options.as=normalizeEmail(options.as); }
   catch { throw invalid('--as takes a persona name or an invited person\'s email.'); }
  }
  else if(!/^[a-z][a-z0-9-]{0,39}$/.test(options.as))throw invalid('--as takes a persona name or an invited person\'s email.');
 }
 if(options.demo&&['--door','--direct','--as','--models','--models-service'].some(flag=>options.supplied.has(flag)))throw invalid('A demo opens signed in as the owner on its own data: --demo takes only --port, --host, --idle-timeout, --stop, --detach and --foreground.');
 if(['dev','preview'].includes(verb) && !options.stop){
  // A demo ends one hour after it starts unless --idle-timeout says otherwise.
  options.idleChosen=options.idleTimeout!==undefined||Boolean(options.demo)||process.env.RER_SERVER_IDLE_SECONDS!==undefined;
  const value=options.idleTimeout??(options.demo?'3600':process.env.RER_SERVER_IDLE_SECONDS??String(serverDefaults.idleSeconds));
  if(!/^[1-9][0-9]*$/.test(value)||!Number.isSafeInteger(Number(value)))throw invalid('Idle timeout must be positive integer seconds.');
  options.idleTimeout=Number(value);
 }
 if (options.port !== undefined) {
  if (!/^\d+$/.test(options.port) || Number(options.port) < 1 || Number(options.port) > 65535) throw Object.assign(invalid('Port must be a decimal integer from 1 to 65535.'), { humanMessage: `Port ${JSON.stringify(options.port)} is invalid. Use a port from 1 to 65535, for example: ${rerInvocation()} ${verb} --port 4800` });
  options.port = Number(options.port);
 }
 for(const key of ['httpPort','httpsPort'])if(options[key]!==undefined){if(!/^[0-9]+$/.test(options[key])||Number(options[key])<1||Number(options[key])>65535)throw invalid('Ingress port must be an integer from 1 to 65535.');options[key]=Number(options[key]);}
 if(options.site&&['platform','image','bindAddress','httpPort','httpsPort','envFile','host'].some(key=>options[key]!==undefined))throw invalid('--site takes no platform, container or host flags: the run site is static files on an assets-only Worker.');
 if(['image','bindAddress','httpPort','httpsPort'].some(key=>options[key]!==undefined)&&options.platform!=='container')throw invalid('Container image and ingress flags require --platform container.');
 if(options.platform !== undefined && !['workers','container'].includes(options.platform))throw invalid('Platform must be workers or container.');
 if (options.host !== undefined && !(verb === 'deploy' && options.platform === 'container') && !listenHost(options.host)) throw refuse('Host must be exactly 127.0.0.1, localhost or ::1.');
 if (options.ownerEmail !== undefined) { if (!mailbox(options.ownerEmail)) throw invalid('Provide a valid plain owner mailbox.'); options.ownerEmail = options.ownerEmail.toLowerCase(); }
 if (options.ownerName !== undefined && !validOwnerName(options.ownerName)) throw invalid('Provide a valid owner name.');
 if (options.companyName !== undefined && !validOwnerName(options.companyName)) throw invalid('--company-name takes the company name as its signed-out page shows it (at most 120 characters).');
 if (options.target !== undefined && !['local', 'remote'].includes(options.target)) throw invalid('Target must be local or remote.');
 if (options.profile !== undefined && options.profile !== 'first-party') throw invalid('The supported explicit profile is first-party.');
 if (options.environment !== undefined && !/^[a-z][a-z0-9-]{0,39}$/.test(options.environment)) throw invalid('Provide a valid deployment environment name.');
 if (['export', 'import'].includes(verb) && options.environment !== undefined && options.target !== 'remote') throw invalid(`--environment names a hosted deployment, and this would ${verb === 'export' ? 'export' : 'restore'} the local copy. Add --target remote, or leave --environment out. Nothing was ${verb}ed.`);
 for (const key of ['setSecret', 'unsetSecret']) if (options[key] !== undefined) {
  const entries = options[key].split(',');
  const assignments = key === 'setSecret' ? entries.filter(entry => entry.includes('=')) : [];
  if (assignments.length) {
   options.setSecretValues = {};
   for (const entry of assignments) {
    const at = entry.indexOf('='), name = entry.slice(0, at), value = entry.slice(at + 1);
    if (!value.trim() || value.length > 1024 || /[\u0000-\u001f\u007f]/.test(value) || Object.hasOwn(options.setSecretValues, name)) throw invalid('--set-secret NAME=VALUE requires one nonempty public setting value per binding.');
    options.setSecretValues[name] = value;
   }
  }
  const names = [...new Set(entries.map(entry => key === 'setSecret' ? entry.split('=', 1)[0] : entry))];
  if (names.length > 16 || !names.every(name => /^[A-Z][A-Z0-9_]{0,63}$/.test(name))) throw invalid(`--${key === 'setSecret' ? '' : 'un'}set-secret names declared secret bindings, repeated or separated by commas, such as SESSION_SECRET or MAIL_API_KEY,MAIL_FROM.`);
  options[key] = names.join(',');
 }
 if (options.rotateSecret !== undefined && !/^[A-Z][A-Z0-9_]{0,63}(?:,[A-Z][A-Z0-9_]{0,63}){0,15}$/.test(options.rotateSecret)) throw invalid('--rotate-secret names generated secret bindings, separated by commas, such as SESSION_SECRET.');
 if (options.reopenInstallationKey !== undefined && !/^[A-Za-z0-9_-]{43}$/.test(options.reopenInstallationKey)) throw invalid('--reopen-installation-key takes the installation key ID from a sealed envelope or private retired custody.');
 if (options.envFiles?.length > 1 && options.platform === 'container') throw invalid('A container deploy reads one --env-file.');
 if (verb === 'deploy' && options.answers !== undefined && (options.site || options.demo || options.platform === 'container' || options.remove || options.setSecret || options.unsetSecret || options.rotateSecret || options.reopenInstallationKey)) throw invalid('--answers is for first-party application deploys and their dry runs.');
 if(verb==='deploy'&&options.demo&&(options.site||['platform','image','bindAddress','httpPort','httpsPort','envFile','host','setSecret','unsetSecret','rotateSecret','reopenInstallationKey'].some(key=>options[key]!==undefined)))throw invalid('--demo takes only --environment, --dry-run and --remove: the hosted demo is its own Worker on demo.<domain>.');
 if (verb === 'deploy' && (options.versionOnly || options.putBack)) {
  const flag = options.putBack ? '--put-back' : '--version-only';
  const other = ['versionOnly', 'putBack', 'site', 'demo', 'remove', 'setSecret', 'unsetSecret', 'rotateSecret', 'reopenInstallationKey', 'pair', 'unpair', 'business', 'answers', 'ownerName', 'host', 'image', 'bindAddress', 'httpPort', 'httpsPort'].filter(key => options[key] !== undefined && key !== (options.putBack ? 'putBack' : 'versionOnly'));
  if (other.length || options.platform === 'container') throw invalid(`${flag} changes only an existing installation's serving version. Run it on its own, with --environment, --env-file and --json as needed.`);
  if (options.putBack) {
   if (!uuid(options.putBack)) throw invalid('--put-back requires the Worker version ID from the deployment’s put-back command.');
   options.putBack = options.putBack.toLowerCase();
  }
  if (options.putBack && options.dryRun) throw invalid('--put-back has no dry run: it changes nothing until every check against the installation has passed.');
 }
 if (verb === 'deploy' && (options.pair || options.unpair) && (options.site || options.demo || options.answers !== undefined || options.ownerName !== undefined || options.platform === 'container')) throw invalid(`${options.pair ? '--pair applies the Business pairing to' : '--unpair takes the Business pairing off'} the deployed application Worker. Run it on its own, with --environment, --env-file and --json as needed.`);
 if (options.business !== undefined && (!businessAccessValues.includes(options.business) || options.site || options.demo || options.answers !== undefined || options.ownerName !== undefined || options.platform === 'container')) throw invalid('--business takes ask, ask-with-words or enter: what the Business may do in the deployed application. Run it on its own, with --environment, --env-file and --json as needed.');
 if (options.endBusiness !== undefined && (!options.pair || !options.endBusiness.split(',').every(id => /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(id)))) throw invalid('--end-business goes with --pair and takes the installation ID of the pairing that ends. Run --pair without it first: it changes nothing while the tool has another Business, and names what ends and the ID.');
 if (options.workersDevName !== undefined) {
  options.workersDevName = options.workersDevName.trim().toLowerCase().replace(/\.workers\.dev$/, '');
  if (!accountNameRule.test(options.workersDevName)) throw invalid('--workers-dev-name takes the first part of the account\'s workers.dev address: lowercase letters, digits and hyphens, at most 63, no hyphen first or last.');
  if (options.platform === 'container' || ['dryRun', 'site', 'demo', 'versionOnly', 'putBack', 'pair', 'unpair', 'business', 'remove', 'setSecret', 'unsetSecret', 'rotateSecret', 'reopenInstallationKey'].some(key => options[key] !== undefined)) throw invalid('--workers-dev-name goes with a plain application deploy: it registers the name when the Cloudflare account has none, then deploys.');
 }
 if ((options.remove || options.setSecret || options.unsetSecret || options.rotateSecret || options.reopenInstallationKey) && options.site) throw invalid('--remove, --set-secret, --unset-secret, --rotate-secret and --reopen-installation-key act on the application Worker, not the run site.');
 if (options.origin !== undefined) {
  let url; try { url = new URL(options.origin); } catch { throw invalid('Provide a valid credential-free origin.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw invalid('Provide a credential-free HTTP origin without a path.');
 }
 if (options.cwd !== undefined) options.cwd = resolve(cwd, options.cwd);
 return options;
}

// Children start inside the selected checkout. Only rewrite a parsed wrapper
// option: an independent program owns every argument after its separator.
export function checkoutArgs(argv, options, root) {
 if (!options.supplied.has('--cwd')) return argv;
 const args = [...argv];
 args[args.indexOf('--cwd') + 1] = root;
 return args;
}

export function help(verb, command) {
 if (!verb) return `Usage: ${rerInvocation()} VERB [FLAGS]\nCommands: ${Object.keys({...verbs, ...authoringVerbs}).join(', ')}, signin, cloudflare, smoke, size, browser-install, logs, release, listing, rehearse\nRun ${rerInvocation()} VERB --help for flags.\n${appSignInHelp}\n`;
 const known = command ?? verbs[verb] ?? authoringVerbs[verb] ?? (verb === 'signin' ? signinVerb : verb === 'cloudflare' ? cloudflareVerb : verb === 'smoke' ? smokeVerb : verb === 'size' ? sizeVerb : verb === 'browser-install' ? browserInstallVerb : verb === 'logs' ? logsVerb : undefined);
 const door = ['export', 'import'].includes(verb) ? `To move records, start the app and open its signed-in owner import door:\n\n  ${rerInvocation()} dev\n\nOpen its Move in page (/app/import in the Base reference; the project's own docs name its path), then export or upload and review supported records there.\n\nTo back up or restore this installation:\n` : '';
 const browser = ['dev', 'preview'].includes(verb) ? '\nThe headless owner-entry probe uses a temporary browser profile. Set RER_OWNER_BROWSER_HOME to override the Chromium process home (the system account home on macOS). Set PLAYWRIGHT_BROWSERS_PATH to choose its browser cache.\n' : '';
 return `${door}Usage: ${rerInvocation()} ${verb} [FLAGS]\nFlags: ${(known?.flags ?? commonFlags).join(', ')}\n${known?.effects ?? 'Execute the declared OPERATIONS v2 argv with explicit arguments after --.'}\n${browser}`;
}

function distance(a,b){let row=Array.from({length:b.length+1},(_,i)=>i);for(let i=1;i<=a.length;i++){const next=[i];for(let j=1;j<=b.length;j++)next[j]=Math.min(next[j-1]+1,row[j]+1,row[j-1]+(a[i-1]===b[j-1]?0:1));row=next;}return row[b.length];}
