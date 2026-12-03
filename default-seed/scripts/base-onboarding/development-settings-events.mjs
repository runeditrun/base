import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { debuglog } from 'node:util';

// @cloudflare/vite-plugin restarts Vite, and with it workerd, on a watcher
// "change" for the Worker's .dev.vars, .env or Wrangler config, even while the
// server is still starting. rer setup's build hides .dev.vars and restores it
// (a hard link back, then the hidden name's unlink) just before the start; on
// a loaded Mac, FSEvents can hand those events to Vite's new watcher tens of
// seconds later. The restart then kills workerd
// under the startup's own request ("fetch failed: other side closed") and the
// start fails. A change whose bytes are the ones this server loaded changes
// nothing, so it never reaches the restart; a real edit still does.
const settingsFile = name => /^(?:\.dev\.vars|\.env)(?:\..+)?$|^wrangler\.(?:jsonc?|toml)$/.test(name);
const debug = debuglog('rer-dev');
const digest = file => { try { return createHash('sha256').update(readFileSync(file)).digest('hex'); } catch { return null; } };

export function unchangedSettingsEvents(root) {
 return {
  name: 'rer:unchanged-settings-events',
  enforce: 'pre',
  // Runs for every server, including one a restart creates, before the
  // Cloudflare plugin reads the settings that server will use.
  configureServer(server) {
   const loaded = new Map();
   for (const name of readdirSync(root).filter(settingsFile)) loaded.set(resolve(root, name), digest(resolve(root, name)));
   const emit = server.watcher.emit;
   server.watcher.emit = function (event, file, ...rest) {
    if (event === 'change' && typeof file === 'string' && dirname(resolve(file)) === resolve(root) && settingsFile(basename(file))) {
     const bytes = digest(resolve(file));
     if (bytes !== null && loaded.get(resolve(file)) === bytes) { debug(`ignored an unchanged ${basename(file)} change event`); return false; }
    }
    return emit.call(this, event, file, ...rest);
   };
  },
 };
}
