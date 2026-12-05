// Read only the generated pnpm v9 package inventory. The online process receives three
// validated scalar fields and optional platform selectors, never the lockfile or checkout.
export function lockedPackages(text) {
 if (text.length > 4 * 1024 ** 2 || !/^lockfileVersion: '9\.0'$/m.test(text)) throw new Error('The isolated build requires a pnpm v9 lockfile.');
 if (/^packages: \{\}$/m.test(text)) return [];
 const start = text.indexOf('\npackages:\n'), end = text.indexOf('\nsnapshots:', start);
 if (start < 0 || end < 0) throw new Error('Missing pnpm lockfile package inventory.');
 const packages = [];
 let item;
 for (const line of text.slice(start + '\npackages:\n'.length,end).split('\n')) {
  if (!line) continue;
  if (/^  \S/.test(line)) {
   const match = /^  ('?)((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)@(\d+\.\d+\.\d+(?:-[\da-zA-Z.-]+)?(?:\+[\da-zA-Z.-]+)?)\1:$/.exec(line);
   if (!match || packages.length >= 4096) throw new Error('Only exact public registry packages are supported in an isolated build.');
   item = {name:match[2],version:match[3]}; packages.push(item);
  } else if (/^    resolution:/.test(line)) {
   const match = /^    resolution: \{integrity: (sha512-[A-Za-z0-9+/]{86}==)\}$/.exec(line);
   if (!match || !item || item.integrity) throw new Error('The isolated build requires SHA-512 locked public registry tarballs.');
   item.integrity = match[1];
  } else if (/^    (?:os|cpu|libc):/.test(line)) {
   const match = /^    (os|cpu|libc): \[([!a-zA-Z0-9_-]+(?:, [!a-zA-Z0-9_-]+)*)\]$/.exec(line);
   if (!match || !item) throw new Error('Unsupported package platform selector.');
   item[match[1]] = match[2].split(', ');
  } else if (!/^    \S|^      /.test(line)) throw new Error('Invalid pnpm package inventory.');
 }
 if (packages.some(item => !item.integrity)) throw new Error('Missing public registry tarball integrity.');
 return packages;
}
