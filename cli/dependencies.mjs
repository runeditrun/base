import {linkApproval,approvalPath} from './dependency-approval.mjs';
import { unlink } from 'node:fs/promises';
import { withReceiptOwnerSession } from './deploy-claim-session.mjs';
import { missing } from './errors.mjs';
import { INTERFACE, providerMetadata } from '../modules/dependencies/protocol.mjs';
import { readJson } from '../modules/operator-auth/identity/oidc/network.mjs';

// Only an owner-only, untracked token file is accepted. The token never enters
// setup answers, generated runtime configuration, logs or an archive. Returns
// connected dependencies and the verified native owner outcome; an unanswered
// optional dependency is skipped.
export async function linkDependencies({project,input,origin,store,signal,appSetupToken,signin,fetch:fetcher=globalThis.fetch,clock=Date.now}) {
 const links=[],connected=[];
 const ownerDependency = project.setupManifest?.steps?.find(step => step.type === 'owner-claim' && step.mode === 'idp')?.dependency;
 let ownerClaimed = false;
 let ownerIssuer;
 const ownerState = async () => {
  if (ownerDependency !== INTERFACE || !ownerIssuer) return undefined;
  const document = await readJson(fetcher, origin+'/.well-known/rer-dependencies', {timeoutMs:5000});
  // claim:false also describes apps without owner-capable dependencies.
  if (document.origin === origin && document.dependencies?.some(item => item.interface === INTERFACE) && typeof document.claim === 'boolean') return document.claim;
 };
 for(const dependency of project.setupManifest?.dependencies??[]) {
  const issuer=input?.[dependency.address];
  if(!issuer) {if(!dependency.optional)throw missing('A required dependency address is missing.');continue;}
  connected.push(dependency);
  if(dependency.interface===ownerDependency)ownerIssuer=issuer;
  const tokenPath=approvalPath(project,dependency.interface);
  if(!tokenPath) {
   const current=await readJson(fetcher,origin+'/auth/dependencies/status',{timeoutMs:5000});
   if(current.links?.some(link=>link.interface===dependency.interface && link.issuer===issuer && link.linked===true)){ if(dependency.interface===ownerDependency)ownerClaimed=true;continue; }
  }
  if(!tokenPath)throw missing('Use the authorized provider connection to obtain a grant for this origin and callback set. Supply its untracked private JSON file with RER_LINK_TOKEN_FILE.');
  const {path,value}=await linkApproval({project,dependency,issuer,origin,store,clock});
  links.push({dependency,issuer,path,value});
 }
 // Validate every approval first, then distinguish an existing native owner
 // from one this link is about to claim, without relying on local deploy history.
 const unclaimedBefore = await ownerState();
 // Open every initial app approval before the first provider can claim its owner.
 // Hosted runtimes accept their private setup token; no local CLI HMAC is sent.
 const pending = [];
 if (appSetupToken) store.addSecrets?.([appSetupToken]);
 for (const { dependency, issuer } of links) {
  const body = { interface: dependency.interface, issuer };
  if (appSetupToken) {
   const response = await fetcher(origin+'/auth/dependencies/setup', { method:'POST', redirect:'manual',
    signal:signal?AbortSignal.any([signal,AbortSignal.timeout(5000)]):AbortSignal.timeout(5000),
    headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({...body,token:appSetupToken}) });
   await response.body?.cancel();
   if (response.status === 200 && !response.redirected) continue;
   if (response.status !== 409 || response.redirected) throw missing(`Application dependency setup returned HTTP ${response.status}.`);
  }
  // Local setup opens its own native approvals. A hosted, claimed install
  // uses the deployment receipt and still needs the provider's exact grant.
  if (signin || appSetupToken) pending.push(body);
 }
 const finishLinks = async () => {
  for(const {dependency,issuer,path,value} of links) {
   const metadata=await providerMetadata(issuer,fetcher,dependency.interface);
   let result;try {result=await readJson(fetcher,metadata.link.initiate,{timeoutMs:10000},{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({origin,interface:dependency.interface,token:value.token})});}catch{throw missing('Provider link approval was refused or the provider is unavailable.');}
   if(result.linked!==true)throw missing('Provider approval did not complete linking.');
   const status=await readJson(fetcher,origin+'/auth/dependencies/status',{timeoutMs:5000});
   if(!status.links?.some(link=>link.interface===dependency.interface && link.issuer===issuer && link.linked===true))throw missing('The application has not accepted the provider link.');
   if(dependency.interface===ownerDependency)ownerClaimed=true;
   await unlink(path);
   store.report('Dependency linked; its one-time approval token was deleted.');
  }
 };
 if (pending.length) {
  await withReceiptOwnerSession({ signin, origin, fetch:fetcher, signal, addSecret:value=>store.addSecrets?.([value]), report:line=>store.report(line) }, async cookie => {
   for (const body of pending) {
    const response = await fetcher(origin+'/auth/dependencies/relink', { method:'POST', redirect:'manual', signal,
     headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(body) });
    await response.body?.cancel();
    if (!response.ok || response.redirected) throw missing(`Application dependency relink returned HTTP ${response.status}.`);
   }
   // The provider callback fences against this active session.
   await finishLinks();
  });
 } else await finishLinks();
 if (ownerClaimed) {
  const status = await readJson(fetcher, origin+'/auth/dependencies/status', {timeoutMs:5000});
  ownerClaimed = unclaimedBefore !== undefined && await ownerState() === false && status.links?.some(link => link.interface === ownerDependency && link.issuer === ownerIssuer && link.linked === true) === true;
 }
 return {connected,ownerClaimed, ...(ownerClaimed ? {ownerOutcome: unclaimedBefore ? 'claimed' : 'kept'} : {})};
}
