import { rerInvocation, shared } from './shared.mjs';
import {randomBytes} from 'node:crypto';
import {realpath} from 'node:fs/promises';
import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import {readAnswersFile} from './answers-file.mjs';
import {localSettingKeys} from './settings.mjs';
import {mailbox} from './parse.mjs';
import {invalid,missing,refuse} from './errors.mjs';
import {savedSetupAnswers} from './setup-answers.mjs';

// RER_SETUP_LOCAL_DEFAULTS=1 is set only by the zero-setup `rer dev` launch for
// its own setup run: it fills each empty active field that declares a
// localDefault. Explicit setup and deploy never read it.
export const localDefaultsVariable = 'RER_SETUP_LOCAL_DEFAULTS';

export async function setupInput(project, options, vars, signal, { origin, movedFrom, out } = {}) {
 let answers = {};
 const { loadInstallerSeed } = await shared('setup-manifest.mjs');
 let seed;
 try { seed = project.setupSeed ?? await loadInstallerSeed(project.root, project.adapter); }
 catch { throw invalid('Setup manifest is missing, invalid or incompatible with its installer. Restore the declared manifest and presentation sources.'); }
 project.setupManifest = seed.manifest;
 if (options.answers) {
  const { text, inside } = await readAnswersFile(project.root, options.answers);
  try { answers = JSON.parse(text); } catch { throw invalid('Answers must be a private JSON object using the installer model names.'); }
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) throw invalid('Answers must be a JSON object.');
  if (Object.keys(answers).some(key=>/LINK.*TOKEN|IDENTITY_PRIVATE_KEY/i.test(key))) throw invalid('Link credentials are not setup answers. Use RER_LINK_TOKEN_FILE.');
  // A file inside the checkout is hidden from builds; one outside it never reaches them.
  if (inside) project.privateInputs=[inside];
  // What the agent knows about the company (cli/company.mjs): shared keys fill the
  // fields this seed declares for them; setup writes the rest for the app.
  if (Object.hasOwn(answers, 'company')) {
   const { readCompany, companyFieldAnswers } = await import('./company.mjs');
   const given = readCompany(answers.company); delete answers.company;
   const filled = await companyFieldAnswers(given, seed.manifest.fields, answers);
   answers = { ...filled.answers, ...answers };
   project.company = { given, fieldApplied: filled.applied };
  }
 }
 const names = { name: 'displayName', ...project.adapter.input?.names, email: localSettingKeys(project).email };
 // An answers file may carry settings this installer's setup does not declare, such as the relay sender's
 // answer written as given. Setup ignores them, says once which, and names the command that takes them.
 const ignored = Object.keys(answers).filter(key => key !== names.email && !Object.hasOwn(seed.model.fields, key));
 for (const key of ignored) delete answers[key];
 if (ignored.length) {
  const message = `This installer's setup does not take ${ignored.join(', ')}, so setup ignored ${ignored.length > 1 ? 'them' : 'it'}. Put hosting settings in the private file you pass to ${rerInvocation()} deploy --env-file.`;
  if (options.json) out.event('warning', { code: 'undeclared_setup_answer', names: ignored, message }); else out.progress(`${message}\n`);
 }
 const hasOwnerName = Object.hasOwn(seed.model.fields, names.name);
 if (!hasOwnerName && options.ownerName !== undefined) throw invalid('This installer does not declare an owner-name field; --owner-name is unsupported.');
 for (const [flag, name] of [['ownerEmail', names.email], ['ownerName', names.name]]) {
  if (options[flag] !== undefined && answers[name] !== undefined && options[flag] !== answers[name]) throw invalid('A setup flag conflicts with the answers file. Choose one consistent answer before setup.');
  if (options[flag] !== undefined) answers[name] = options[flag];
 }
 const defaults=Object.fromEntries(seed.manifest.fields.filter(field=>field.kind!=='secret'&&field.default!==undefined).map(field=>[field.name,field.default]));
 const adapterDefaults=await project.adapter.input?.defaults?.(project.root) ?? {};
 // Older installations saved runtime bindings only. A runtime select value
 // outside the installer domain is not an answer to that field; retain its
 // private bytes and use the adapter's declared local installer choice.
 const savedAnswers = Object.fromEntries(seed.manifest.fields.filter(field => field.kind !== 'secret' && typeof vars[field.name] === 'string' &&
  !(field.kind === 'select' && Object.hasOwn(adapterDefaults, field.name) && !seed.model.fields[field.name].valid(vars[field.name]))).map(field => [field.name, vars[field.name]]));
 const installerAnswers = await savedSetupAnswers(project, seed.model);
 const supplied = answers;
 answers = { ...defaults, ...adapterDefaults, ...(installerAnswers ?? savedAnswers), ...answers };
 const savedEmail = vars[names.email];
 if (!answers[names.email] && savedEmail) answers[names.email] = savedEmail;
 if (hasOwnerName) answers[names.name] ??= seed.model.fields[names.name].default ?? 'Owner';
 // The zero-setup `rer dev` run reads nothing from the Business; explicit setup does.
 if (process.env[localDefaultsVariable] !== '1') {
  const { businessPrefills } = await import('./setup-business-prefill.mjs');
  for (const { name, value } of await businessPrefills({ fields: seed.manifest.fields, answers, supplied, signal })) {
   if (options.json) out.event('prefill', { name, source: 'business', value }); else out.progress(`${name} from your Business: ${value}\n`);
  }
 }
 // Saved secrets satisfy readiness and must also reach the seed's owner hook
 // when setup resumes. Keep them in private input, never the saved safe answers.
 for(const field of seed.manifest.fields)if(field.kind==='secret'&&!answers[field.name]&&typeof vars[field.name]==='string')answers[field.name]=vars[field.name];
 if(process.env[localDefaultsVariable]==='1')applyLocalDefaults(seed,answers,vars,origin);
 // A checkout moving to another origin takes along each setting that was its
 // origin (localDefault from: origin); one the owner set elsewhere stays.
 if(movedFrom)for(const field of seed.manifest.fields)if(field.localDefault?.from==='origin'&&answers[field.name]===movedFrom)answers[field.name]=origin;
 // A move interrupted after the settings were written leaves the saved answers on the old origin while the settings already hold the current one; the settings win unless the answers file names the field.
 if(origin)for(const field of seed.manifest.fields)if(field.localDefault?.from==='origin'&&vars[field.name]===origin&&answers[field.name]!==origin&&!Object.hasOwn(supplied,field.name))answers[field.name]=origin;
 const entered=seed.manifest.fields.filter(field=>field.kind==='secret'&&field.input==='entered');
 for(const field of entered)if(!answers[field.name]&&!vars[field.name]&&process.env[field.name])answers[field.name]=process.env[field.name];
 const known={secretReadiness:Object.fromEntries(seed.manifest.fields.filter(field=>field.kind==='secret').map(field=>[field.name,Boolean(vars[field.name])]))};
 if(!options.nonInteractive&&!options.json&&process.stdin.isTTY){
  const asked=new Set();
  for(;;){
   const required=seed.model.setupModel(answers,known).missing;
   const key=required.find(key=>!asked.has(key)&&seed.model.fieldVisible(key,answers));
   if(!key)break;
   asked.add(key);
   const field=seed.model.fieldDefinition(key,answers);
   if(field.kind==='secret'&&field.input!=='entered')continue;
   const choices=field.options?.map(([value])=>value).join(' | ');
   const label=`${field.label??key} (${key})${choices?` [${choices}]`:''}: `;
   answers[key]=await question(label,field.type==='password',signal);
  }
 }
 const invalidKeys=Object.entries(answers).filter(([key,value])=>!seed.model.fields[key]||(value!==''&&value!==undefined&&!seed.model.fields[key].valid(value))).map(([key])=>key);
 const missingKeys=seed.model.setupModel(answers,known).missing;
 const keys=[...new Set([...missingKeys,...invalidKeys])];
 if(keys.length){
  const mail=seed.model.fields.MAIL_PROVIDER;
  let mailHelp='', omitMail=false;
  if(invalidKeys.includes('MAIL_PROVIDER')&&mail?.options){
   const {localOperatorMailProvider}=await shared('operator-settings.mjs');
   if(answers.MAIL_PROVIDER===localOperatorMailProvider){
    mailHelp=` The shared operator adapter requires MAIL_PROVIDER=${localOperatorMailProvider} for local startup. This checkout's setup manifest does not offer that value.`;
    const implicitProvider=(installerAnswers??savedAnswers).MAIL_PROVIDER??adapterDefaults.MAIL_PROVIDER??defaults.MAIL_PROVIDER;
    omitMail=!project.adapter.localPrerequisites&&mail.valid(implicitProvider);
    if(omitMail)mailHelp+=" Omit MAIL_PROVIDER from the answers file to use this checkout's local setup settings.";
   }
  }
  // Only declared metadata and example choices are public, never supplied values.
  // The example takes a field's declared local default (MAIL_PROVIDER: development), so
  // the shape shown is one a headless local setup can use as written.
  const declared=Object.fromEntries(seed.manifest.fields.map(field=>[field.name,field]));
  const shape={},details=keys.map(key=>{
   const field=Object.hasOwn(seed.model.fields,key)?seed.model.fields[key]:undefined;
   if(!field)return '(undeclared field)';
   const privateValue=field.type==='password',choices=privateValue?undefined:field.options?.map(([value])=>value);
   const type=privateValue?'secret':field.kind??(choices?'select':field.type??'text');
   const local=!privateValue&&typeof declared[key]?.localDefault==='string'&&(!choices||choices.includes(declared[key].localDefault))?declared[key].localDefault:undefined;
   if(key!=='MAIL_PROVIDER'||!omitMail)shape[key]=privateValue?'<private value>':local??(key===names.email?'you@example.com':choices?.[0]??'<value>');
   return `${key} (${type}${choices?`; choices: ${choices.map(value=>JSON.stringify(value)).join(' | ')}`:''}${choices&&local!==undefined?`; on this computer: ${JSON.stringify(local)}`:''})`;
  });
  const fileHelp=omitMail&&!Object.keys(shape).length?'Keep the other answers in the owner-only JSON file (chmod 600 FILE)':`Write ${JSON.stringify(shape)} to an owner-only JSON file (chmod 600 FILE)`;
  const flags=`--owner-email EMAIL sets ${names.email}${hasOwnerName?` and --owner-name NAME sets ${names.name}`:''} without a file`;
  throw missing(`Headless setup needs these answers: ${details.join(', ')}.${mailHelp} ${fileHelp}, then run ${rerInvocation()} setup --answers FILE --non-interactive, where FILE is an absolute path anywhere or a path relative to the checkout. ${flags}. Use manifest field names inside the JSON, never an environment-file wrapper.`);
 }
 if(!mailbox(answers[names.email]))throw invalid('Provide a valid plain owner mailbox.');
 answers[names.email]=answers[names.email].toLowerCase();
 const {assertLocalOwner,zeroSetupOwner}=await shared('local/owner.mjs');
 const {owners,placeholder}=await assertLocalOwner(project.root,answers[names.email],message=>refuse(message),project.adapter.hooks?.localOwner,`${names.email} in ${project.adapter.hooks?.secrets?.file??'.dev.vars'}`);
 // The zero-setup owner gives way to the real one; lifecycle renames it in place.
 if(placeholder&&placeholder.toLowerCase()!==answers[names.email])project.ownerReplacement={from:placeholder,to:answers[names.email]};
 if(savedEmail&&!mailbox(savedEmail))throw refuse(`Saved owner is malformed. Restore private settings or run ${rerInvocation()} reset --yes.`);
 if(savedEmail&&savedEmail.toLowerCase()!==answers[names.email]&&(owners.length?!placeholder:savedEmail.toLowerCase()!==zeroSetupOwner(await realpath(project.root)))){
  if(owners.length)throw refuse(`Private setting ${names.email} differs from the retained database owner. Restore ${names.email} in ${project.adapter.hooks?.secrets?.file??'.dev.vars'} to ${answers[names.email]}, then run ${rerInvocation()} setup --owner-email ${answers[names.email]}; or back up data and run ${rerInvocation()} reset --yes. Private bytes were kept.`);
  throw refuse(`Owner conflicts with the saved installation (${savedEmail}). Run ${rerInvocation()} setup --owner-email ${savedEmail}, or back up data, run ${rerInvocation()} dev --stop, then ${rerInvocation()} reset --yes followed by ${rerInvocation()} setup --owner-email ${answers[names.email]}. Reset deletes local data.`);
 }

 try{return seed.model.validateInput(answers,known);}catch{throw missing(`Installer answers are incomplete. Supply the active manifest fields using ${rerInvocation()} setup --answers answers.json --non-interactive.`);}
}

async function question(label,privateValue,signal){
 let muted=false;
 const output=new Writable({write(chunk,_encoding,done){if(!muted)process.stderr.write(chunk);done();}});
 const prompt=createInterface({input:process.stdin,output,terminal:true});
 prompt.on('SIGINT',()=>process.kill(process.pid,'SIGINT'));
 const closed=new Promise((_,reject)=>prompt.once('close',()=>reject(missing(`Terminal input closed before setup answers were complete. Use ${rerInvocation()} setup --answers answers.json --non-interactive.`))));
 try{const pending=prompt.question(label+'\n',{signal});muted=privateValue;return await Promise.race([pending,closed]);}finally{prompt.close();muted=false;output.end();if(privateValue)process.stderr.write('\n');}
}

// A generated value goes only into the answers, which setup writes to the
// checkout's 0600 private settings and registers for redaction.
function applyLocalDefaults(seed,answers,vars,origin){
 for(const field of seed.manifest.fields){
  const value=field.localDefault;
  if(value===undefined||answers[field.name]||vars[field.name]||!seed.model.fieldVisible(field.name,answers))continue;
  answers[field.name]=typeof value==='string'?value:value.generate?randomBytes(32).toString(value.generate):origin;
 }
}
