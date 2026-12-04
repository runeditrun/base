import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';

// rer reads back the files it and a seed's hooks write (a custom installer's
// owner declaration, a receipt) only by a path with no symbolic link in it
// (deploy-kit/artifact.mjs regularBytes). A stock Mac's temporary folder is
// reached through one: TMPDIR=/var/folders/…/T/, and /var links to /private/var.
// Penny 0.2.8's installer wrote its declaration under tmpdir(), so its pinned
// rer refused it and the public dry run failed (invalid-owner-declaration).
// Every rer that runs in this process (a checkout's pinned one too) and every
// tool it starts gets the same temporary folder by its physical path. A path a
// caller names is still checked as given.
export function physicalTempRoot(env = process.env) {
 let physical;
 try { physical = realpathSync(tmpdir()); } catch { return; }   // a TMPDIR that does not exist yet stays as given
 if (physical !== tmpdir()) env.TMPDIR = physical;
}
