import { rerInvocation } from '../shared.mjs';
import { realpath, readFile } from 'node:fs/promises';
import { saveState } from './state.mjs';
import { Api } from './api.mjs';
import { validateCommands } from './commands.mjs';
import { git } from './workspace.mjs';

export const pairArgs = 'pair URL CODE [--project PROJECT_ID] [--provider codex|claude] [--name NAME]';

// A project maps to one checkout whose origin is exactly the named repository.
async function mapProject(root,state,projectId,repository,path) {
  if(!projectId||!repository||!path) throw new Error(`Usage: ${rerInvocation()} companion map PROJECT_ID OWNER/REPO CHECKOUT`);
  const checkout=await realpath(path);const remote=await git(checkout,'remote','get-url','origin');
  if(![ `https://github.com/${repository}.git`,`https://github.com/${repository}`,`git@github.com:${repository}.git`].includes(remote)) throw new Error('Repository identity and checkout origin differ.');
  state.mappings[projectId]={repository,checkout,remote};await saveState(root,state);console.log(`Approved ${projectId}: ${repository} at ${checkout}`);
}

export function map(root,state,[projectId,repository,path]) { return mapProject(root,state,projectId,repository,path); }

export async function commands(root,state,[projectId,file]) {
  if(!state.mappings[projectId])throw new Error('Map project first.');
  state.mappings[projectId].commands=validateCommands(JSON.parse(await readFile(file,'utf8')));await saveState(root,state);console.log('Locally approved setup and verification argv saved. These commands have network access and no deployment credentials.');
}

// The pairing screen gives URL and CODE. Project and provider come from flags,
// the legacy positional form (URL CODE PROJECT_ID [PROVIDER] [NAME]), the only
// mapped project, or the current checkout mapping.
function pairArguments(args) {
  const [server,code,...rest]=args,given={},positional=[];
  for(let index=0;index<rest.length;index++) {
    const flag=/^--(project|provider|name)$/.exec(rest[index]);
    if(!flag){if(rest[index].startsWith('--'))throw new Error(`Usage: ${rerInvocation()} companion ${pairArgs}`);positional.push(rest[index]);continue;}
    const value=rest[++index];
    if(value===undefined||value.startsWith('--')||Object.hasOwn(given,flag[1]))throw new Error(`Usage: ${rerInvocation()} companion ${pairArgs}`);
    given[flag[1]]=value;
  }
  if(!server||!code||positional.length>3)throw new Error(`Usage: ${rerInvocation()} companion ${pairArgs}`);
  const options={};
  for(const [index,key] of ['project','provider','name'].entries()) {
    if(positional[index]!==undefined&&given[key]!==undefined)throw new Error(`Usage: ${rerInvocation()} companion ${pairArgs}`);
    options[key]=given[key]??positional[index];
  }
  return {server,code,...options};
}

export async function pair(root,state,args) {
  const options=pairArguments(args);
  const mapped=Object.keys(state.mappings);
  const here=await realpath(process.cwd());
  const current=mapped.filter(id=>state.mappings[id].checkout===here);
  const projectId=options.project??(mapped.length===1?mapped[0]:current.length===1?current[0]:undefined);
  if(!projectId) throw new Error(`Pair with --project PROJECT_ID from the company's checkout, or map it with ${rerInvocation()} companion map PROJECT_ID OWNER/REPO CHECKOUT.`);
  let mapping=Object.hasOwn(state.mappings,projectId)?state.mappings[projectId]:undefined;
  if(!mapping) {
    const checkout=await realpath(await git(here,'rev-parse','--show-toplevel'));
    const remote=await git(checkout,'remote','get-url','origin');
    const repository=/^(?:https:\/\/github\.com\/|git@github\.com:)([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+?)(?:\.git)?$/.exec(remote)?.[1];
    if(!repository) throw new Error('Pair from a checkout with a plain GitHub origin or map the repository explicitly.');
    mapping={repository,checkout,remote};
  }
  const provider=options.provider??'codex';
  const name=options.name??'Local engineering computer';
  if(!['codex','claude'].includes(provider)) throw new Error('Provider must be codex or claude.');
  const paired=await new Api(options.server).post('/api/local/pair',{code:options.code,name,provider,project_id:projectId});
  if(paired.repository!==mapping.repository) throw new Error('Paired installation repository differs from local mapping. Revoke this device.');
  state.mappings={...state.mappings,[projectId]:mapping};
  Object.assign(state,{server:options.server,token:paired.token,device:paired.device,provider});await saveState(root,state);
  console.log(`Paired device ${paired.device.id} to ${paired.repository}. Selected requests and provider progress are relayed to RER; provider credentials stay here.`);
  console.log(`Next: ${rerInvocation()} companion ${provider}-auth, then ${rerInvocation()} companion run.`);
}
