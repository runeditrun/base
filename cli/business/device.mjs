import { hostname, userInfo } from 'node:os';
import { readFileSync } from 'node:fs';

export function operatingSystem() {
 if (process.platform === 'darwin') return 'macos';
 if (process.platform === 'win32') return 'windows';
 if (process.platform !== 'linux') return 'other';
 if (process.env.WSL_DISTRO_NAME) return 'wsl';
 try { if (/microsoft/i.test(readFileSync('/proc/sys/kernel/osrelease', 'utf8'))) return 'wsl'; } catch { /* Ordinary Linux without procfs. */ }
 return 'linux';
}

/** A plain name for this computer, from its host name: the first label only,
 * words instead of dashes, the login name removed, at most 64 characters, and
 * never a path. Empty when nothing plain is left, so the server names the
 * computer by its system and agent instead.
 */
export function deviceName({ host = hostname(), user = loginName() } = {}) {
 let name = String(host).split('.')[0].replace(/[\x00-\x1f\x7f/\\]/g, ' ').replace(/[-_]+/g, ' ');
 // The login name, and the possessive Apple host names add to a person's name ("jamess").
 if (user && user.length > 1) name = name.replace(new RegExp(`(?<![\\p{L}\\p{N}])${user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?(?![\\p{L}\\p{N}])`, 'giu'), ' ');
 return Array.from(name.replace(/\s+/g, ' ').trim()).slice(0, 64).join('').trim();
}
function loginName() { try { return userInfo().username; } catch { return ''; } }

/** The absolute folder connect runs in, as the platform accepts it: an
 * absolute path without control characters, at most 1000 characters. */
export function workingFolder(folder = process.cwd()) {
 return typeof folder === 'string' && folder.startsWith('/') && folder.length <= 1000 && !/[\x00-\x1f\x7f]/.test(folder) ? folder : '';
}

/** The agents whose own marker is on this command: Claude Code sets CLAUDECODE
 * in every command it runs, Codex sets CODEX_THREAD_ID (or CODEX_SANDBOX). One
 * marker names the agent running the command. Two mean one agent runs inside the
 * other, and the markers alone cannot say which. CODEX_HOME is a user setting a
 * shell profile passes to any agent, so it is no marker.
 */
export function agentMarkers(env = process.env) {
 return [env.CLAUDECODE && 'claude', (env.CODEX_THREAD_ID || env.CODEX_SANDBOX) && 'codex'].filter(Boolean);
}
