import assert from 'node:assert/strict';
import { randomUUID, webcrypto } from 'node:crypto';
import { signSettings, testDocument, testTrust } from '../../../modules/business-settings/testing/index.mjs';

/** An invented Business: its signing key and the public bindings of a tool that trusts it. */
export async function trustBindings(email) {
 const pair=await webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 const issuer='https://synthetic-base-2.invalid',kid='synthetic-base-1',installationId=randomUUID();
 const publicKeys=JSON.stringify({[kid]:await webcrypto.subtle.exportKey('jwk',pair.publicKey)});
 return { signer:{issuer,kid,installationId,privateKey:pair.privateKey}, bindings:origin=>({
  RER_OWNER_CLAIM_ISSUER:issuer,RER_OWNER_CLAIM_INSTALLATION_ID:installationId,RER_OWNER_CLAIM_APP_ORIGIN:origin,
  RER_OWNER_CLAIM_PUBLIC_KEYS:publicKeys,
  RER_BUSINESS_TRUST:JSON.stringify(testTrust({email,issuer,subject:installationId,audience:origin})),
 }) };
}

/** Its signed settings, which link the owner. `change` holds other members, such as a later `rev`. */
export async function mapBusiness(request,signer,origin,email,ownerId,team=null,change={}) {
 const response=await request('/api/rer/business-settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
  settings:await signSettings(testDocument({iss:signer.issuer,sub:signer.installationId,aud:origin,email,owner_id:ownerId,team,business:'synthetic-base-1',...change})),
 })});
 assert.equal(response.status,200,await response.text());
}
