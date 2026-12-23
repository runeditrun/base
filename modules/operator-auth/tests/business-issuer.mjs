import { readFile } from 'node:fs/promises';
import { ownerSigninDigest } from '../owner-signin-grant.mjs';
import { opaqueToken } from '../crypto.mjs';
import { applySql } from './apply-sql.mjs';

export const issuer = 'https://business.test';
export const start = '/auth/business-open', finish = '/auth/owner-signin';
const navigation = { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', 'Content-Type': 'application/x-www-form-urlencoded' };
export const cookie = response => response.headers.get('set-cookie')?.split(';')[0];
export const schema = async (db, name) => applySql(db, await readFile(new URL('../accounts/schema/' + name + '.sql', import.meta.url), 'utf8'));

/** The Business's side of an Open: its write into the bound D1 and its form posts. */
export async function businessIssuer(r) {
  const db = await r.db;
  const owner = await db.prepare('SELECT claim_id FROM oa_bootstrap WHERE singleton=1').first('claim_id');
  const form = (path, fields, origin, cookie, extra) => r.call(path, { method: 'POST', origin, cookie,
    body: new URLSearchParams(fields).toString(), headers: { ...navigation, ...extra } });
  async function mint({ tool = r.config.origin, age = 1000, duration = 60000, version = 0, target = owner } = {}) {
    const id = 'business_open:' + crypto.randomUUID(), token = opaqueToken(), created = Date.now() - age;
    await db.prepare(`INSERT INTO oa_business_opens(id,token_hash,operator_id,operator_version,created_at,expires_at,issuer_origin,tool_origin)
      SELECT ?,?,id,version+?,?,?,?,? FROM oa_operators WHERE id=?`)
      .bind(id, await ownerSigninDigest(token), version, created, created + duration, issuer, tool, target).run();
    return { token, id, begin: (origin = issuer, extra, fields = {}) => form(start, { token, ...fields }, origin, undefined, extra),
      complete: (proof, origin, extra = {}) => form(finish, { businessOpen: id, ...extra }, origin, proof) };
  }
  return { db, owner, form, mint };
}
