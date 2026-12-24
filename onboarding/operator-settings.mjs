import { basename } from 'node:path';
import { rerInvocation } from './rer-invocation.mjs';
import { readSettings, replaceSavedSetting } from './adapter-settings.mjs';
import { writePrivateFile } from './private-files.mjs';

export const localOperatorMailProvider = 'development';

// Setup writes MAIL_PROVIDER=development where the checkout has none. A provider
// its owner saved is theirs, so dev and preview run with it.
export function localOperatorSettings(vars) {
 if(vars.AUTH_LOCAL!=='true')return {field:'AUTH_LOCAL',found:JSON.stringify(vars.AUTH_LOCAL??'unset'),expected:'true'};
 if(!vars.MAIL_PROVIDER)return {field:'MAIL_PROVIDER',found:vars.MAIL_PROVIDER===undefined?'unset':'empty',expected:localOperatorMailProvider};
 if(!vars.SESSION_SECRET)return {field:'SESSION_SECRET',found:'unset',expected:'set'};
}

// A fresh checkout starts with MAIL_PROVIDER=development. A setup manifest may
// offer the hosted choices too (none, rer, a provider): setup takes one, runs
// locally with development and says where the hosted choice belongs. A provider
// already saved in the checkout's own settings stands before either.
export async function prepareOperatorMail({root,input,store}) {
 const saved=(await readSettings(root,{})).values.MAIL_PROVIDER;
 if(saved){
  if(input.MAIL_PROVIDER!==undefined)input.MAIL_PROVIDER=saved;
  return;
 }
 if(input.MAIL_PROVIDER===undefined||input.MAIL_PROVIDER===localOperatorMailProvider)return;
 store.report(`MAIL_PROVIDER=${input.MAIL_PROVIDER} is a hosted choice; this computer uses MAIL_PROVIDER=${localOperatorMailProvider}, so local mail stays in its development outbox. Put MAIL_PROVIDER=${input.MAIL_PROVIDER} in the private settings file you pass to ${rerInvocation()} deploy --env-file.`);
 input.MAIL_PROVIDER=localOperatorMailProvider;
}

export async function settleOperatorMail(context) {
 if(context.verb&&!['installer','setup'].includes(context.verb))return;
 const current=await readSettings(context.root,{}),saved=current.values.MAIL_PROVIDER,file=basename(current.path);
 if(saved===localOperatorMailProvider)return;
 if(saved){
  context.store.report(`Kept MAIL_PROVIDER=${saved} from ${file}. For local mail that stays in the development outbox, set MAIL_PROVIDER=${localOperatorMailProvider} there.`);
  return;
 }
 if(saved===undefined){
  await writePrivateFile(current.path,current.text.replace(/\n*$/,'\n')+`MAIL_PROVIDER=${localOperatorMailProvider}\n`);
  context.vars={...context.vars,MAIL_PROVIDER:localOperatorMailProvider};
 }else context.vars=await replaceSavedSetting(context.root,{},'MAIL_PROVIDER',localOperatorMailProvider);
 context.store.report(`MAIL_PROVIDER was not set in ${file}; setup wrote MAIL_PROVIDER=${localOperatorMailProvider}, so local mail is suppressed.`);
}
