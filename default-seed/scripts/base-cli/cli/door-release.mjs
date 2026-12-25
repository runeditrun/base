import { rerInvocation } from './shared.mjs';
import { runningVersion } from './version.mjs';
import { holdsDoor, readCopyRecord } from '../edition-authoring/base-copies.mjs';
import { RER_PACKAGE, rerPin } from '../edition-authoring/rer-pin.mjs';

const parts = version => version.split('-', 1)[0].split('.').map(Number);
const order = (a, b) => { const [x, y] = [parts(a), parts(b)]; return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };

/** What a failed agent door check says about the rer the door needs. Door and check change together, so a door taken
 * from another rer fails points that name neither. Empty where the door is this rer's own, or no copy is recorded. */
export function doorRelease(root, running = runningVersion()) {
 if (!running) return '';
 let copy;
 try { copy = readCopyRecord(root).copies.find(holdsDoor); } catch { return ''; }
 if (!copy) return '';
 const { version, revision } = copy.rerRelease ?? {};
 const check = `A door passes the check of the rer released with it, and rer ${running} made this one.`;
 if (revision !== copy.revision || !/^\d+\.\d+\.\d+$/.test(version ?? '')) {
  return ` ${check} The agent door in ${copy.path} is Base's at commit ${copy.revision}. If that is not the commit of rer ${running}, this tool needs the first rer that has it, the first line of this in a Base checkout: git tag --contains ${copy.revision} --sort=v:refname 'rer-v*'`;
 }
 const difference = order(version, running);
 if (!difference) return '';
 let pin; try { pin = rerPin(root); } catch { /* A tool that carries its own rer has no pin to move. */ }
 const move = pin ? `: ${rerInvocation()} pnpm add ${pin.section === 'devDependencies' ? '--save-dev' : '--save-prod'} --save-exact ${RER_PACKAGE}@${version}` : '.';
 return ` ${check} The agent door in ${copy.path} is the one of rer ${version}, so this tool needs rer ${version}${difference < 0 ? `, or the door of rer ${running}` : ''}${move}`;
}
