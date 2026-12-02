import { firstRunColumns, firstRunFingerprint, firstRunImage, firstRunRows } from '../first-run/row-images.mjs';
import { asciiFold } from './sqlite-tokens.mjs';
import { all, quote, statement } from './storage.mjs';

export async function firstRunState(db) {
 const exists = await statement(db, "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", firstRunRows).first();
 const records = new Map();
 if (exists) for (const {name, fingerprints} of await all(db, `SELECT name,fingerprints FROM ${firstRunRows}`)) {
  const key = asciiFold(name), hashes = records.get(key) ?? [];
  records.set(key, hashes.concat(JSON.parse(fingerprints)));
 }
 return {
  has: name => records.has(asciiFold(name)),
  async seeded(name) {
   const hashes = records.get(asciiFold(name));
   if (!hashes?.length || (await statement(db, `SELECT count(*) AS n FROM ${quote(name)}`).first()).n !== hashes.length) return;
   const columns = await firstRunColumns(db, name);
   if (!columns.length) return;
   const images = (await all(db, imageSql(name, columns))).map(row => row.image);
   const found = await Promise.all(images.map(image => firstRunFingerprint(columns, image)));
   if (JSON.stringify(found.sort()) === JSON.stringify([...hashes].sort())) return {name, columns, images, firstRun: true};
  },
  // The restored rows are the owner's data, even when they match the installer.
  retire(names) {
   return names.length ? [statement(db, `UPDATE ${firstRunRows} SET fingerprints='[]'
    WHERE name IN (SELECT value FROM json_each(?))`, JSON.stringify(names))] : [];
  },
 };
}

const imageSql = (name, columns) => `SELECT ${firstRunImage(columns)} AS image FROM ${quote(name)}`;
export const firstRunCondition = ({name, columns, images}) => [
 `(SELECT count(*) FROM ${quote(name)})=? AND NOT EXISTS(
   SELECT image,count(*) FROM (${imageSql(name, columns)}) GROUP BY image
   EXCEPT SELECT value,count(*) FROM json_each(?) GROUP BY value)`,
 images.length, JSON.stringify(images),
];
