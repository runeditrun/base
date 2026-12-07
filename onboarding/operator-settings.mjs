import { rerInvocation } from './rer-invocation.mjs';
import { readSettings, replaceSavedSetting } from './adapter-settings.mjs';
import { writePrivateFile } from './private-files.mjs';

export const localOperatorMailProvider = 'development';

export function localOperatorSettings(vars) {
 if(vars.AUTH_LOCAL!=='true')return {field:'AUTH_LOCAL',found:JSON.stringify(vars.AUTH_LOCAL??'unset'),expected:'true'};
 if(vars.MAIL_PROVIDER!==localOperatorMailProvider)return {field:'MAIL_PROVIDER',found:JSON.stringify(vars.MAIL_PROVIDER??'unset'),expected:localOperatorMailProvider};
 if(!vars.SESSION_SECRET)return {field:'SESSION_SECRET',found:'unset',expected:'set'};
}

// AUTH_LOCAL does not suppress remote senders in every adopting seed, so this
// computer always runs MAIL_PROVIDER=development. A setup manifest may offer the
// hosted choices too (none, rer, a provider): setup takes one, runs locally with
// development and says where the hosted choice belongs.
export async function prepareOperatorMail({input,store}) {
 if(input.MAIL_PROVIDER===undefined||input.MAIL_PROVIDER===localOperatorMailProvider)return;
 store.report(`MAIL_PROVIDER=${input.MAIL_PROVIDER} is a hosted choice; this computer uses MAIL_PROVIDER=${localOperatorMailProvider}, so local mail stays in its development outbox. Put MAIL_PROVIDER=${input.MAIL_PROVIDER} in the private settings file you pass to ${rerInvocation()} deploy --env-file.`);
 input.MAIL_PROVIDER=localOperatorMailProvider;
}

export async function repairOperatorMail(context) {
 if((context.verb&&!['installer','setup'].includes(context.verb))||context.vars.MAIL_PROVIDER===localOperatorMailProvider)return;
 const current=await readSettings(context.root,{});
 if(current.values.MAIL_PROVIDER===undefined){
  await writePrivateFile(current.path,current.text.replace(/\n*$/,'\n')+`MAIL_PROVIDER=${localOperatorMailProvider}\n`);
  context.vars={...context.vars,MAIL_PROVIDER:localOperatorMailProvider};
 }else context.vars=await replaceSavedSetting(context.root,{},'MAIL_PROVIDER',localOperatorMailProvider);
 context.store.report(`Local MAIL_PROVIDER was repaired to ${localOperatorMailProvider}; local mail is suppressed.`);
}
