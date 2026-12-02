import { isDeepStrictEqual } from 'node:util';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// src/branding.json is tracked: the company's committed brand. A seed's setup
// answers own only the keys its installer writes (name, primaryColor). Whatever
// the seed's prepare step writes, setup leaves the file as it was when no value
// changed (same bytes, so Git sees nothing), keeps every key it does not own
// (wording, logo, ...) in its place, and keeps the file's indentation.
export const brandingFile = 'src/branding.json';

const read = path => readFile(path, 'utf8').catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
const object = text => { try { const value = JSON.parse(text); return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined; } catch { return undefined; } };
const indent = text => text.match(/^\{\r?\n([ \t]+)"/)?.[1] ?? 2;

export async function keepBranding(root, write) {
 const path = join(root, brandingFile), before = await read(path);
 await write();
 const after = await read(path), committed = before === undefined ? undefined : object(before), written = after === undefined ? undefined : object(after);
 if (after === before || !committed || !written) return;
 const merged = { ...committed, ...written };
 const text = isDeepStrictEqual(merged, committed) ? before : JSON.stringify(merged, null, indent(before)) + (before.endsWith('\n') ? '\n' : '');
 if (text !== after) await writeFile(path, text);
}
