import { rerInvocation } from '../../onboarding/rer-invocation.mjs';
import { layout } from './layout.mjs';
// rer cli status|install|uninstall
const usage = `Usage: ${rerInvocation()} cli status [--json] | ${rerInvocation()} cli install | ${rerInvocation()} cli uninstall | ${rerInvocation()} cli path\n`;

export async function cliCommand(args) {
 const [action, ...flags] = args;
 if (!action || ['--help', '-h'].includes(action)) { process.stdout.write(usage); return 0; }
 const allowed = action === 'status' ? ['--json'] : [];
 const unknown = flags.find(flag => !allowed.includes(flag));
 if (!['status', 'install', 'uninstall', 'path'].includes(action) || unknown !== undefined) { process.stderr.write(`Unsupported: ${rerInvocation()} cli ${args.join(' ')}\n${usage}`); return 2; }
 if (action === 'status') return (await import('./status.mjs')).status({ json: flags.includes('--json') });
 if (action === 'path') {
  const { shellStartup } = await import('./path-link.mjs');
  process.stdout.write(shellStartup(layout()).line + '\n');
  return 0;
 }
 if (action === 'install') return (await import('./install.mjs')).install();
 return (await import('./uninstall.mjs')).uninstall();
}
