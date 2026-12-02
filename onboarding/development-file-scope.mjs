import { isAbsolute, relative, sep } from 'node:path';

const privatePatterns = new Map([
 ['**/.rer/**', '.rer'],
 ['**/.seed/**', '.seed'],
 ['**/exports/**', 'exports'],
]);

function segments(path) {
 return path.toLowerCase().split(sep === '\\' ? /[\\/]/ : '/');
}

export function developmentFileScope(root) {
 const ancestors = new Set(segments(root));
 let scopedDirectories = new Set();
 let originalPatterns;
 return {
  name: 'rer:dev-file-scope',
  enforce: 'post',
  config: { order: 'post', handler(config) {
   const fs = config.server?.fs;
   if (!fs?.deny) return;
   originalPatterns = fs.deny;
   scopedDirectories = new Set(fs.deny.map(pattern => privatePatterns.get(pattern)).filter(name => ancestors.has(name)));
   if (scopedDirectories.size) fs.deny = fs.deny.filter(pattern => !scopedDirectories.has(privatePatterns.get(pattern)));
  } },
  configResolved(config) {
   if (!scopedDirectories.size) return;
   // Vite matches absolute file IDs. A private directory above the checkout
   // is its container, while a private directory inside it is still denied.
   // A file the checkout imports from outside it (a shared modules folder) is
   // judged below the folders it shares with the checkout, so the container
   // does not deny it either. Keep Vite's original matcher for every other
   // rule and its normal allow list.
   const deny = config.fsDenyGlob;
   config.server.fs.deny = originalPatterns;
   config.fsDenyGlob = file => {
    if (deny(file)) return true;
    const suffix = relative(root, file);
    const inCheckout = isAbsolute(file) && !isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith('..' + sep);
    const own = segments(root), names = segments(inCheckout ? suffix : file);
    let shared = 0;
    if (!inCheckout) while (shared < own.length && names[shared] === own[shared]) shared++;
    return names.slice(shared).some(name => scopedDirectories.has(name));
   };
  },
 };
}
