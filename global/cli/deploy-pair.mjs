import { deployPairEffects } from '../../cli/contract.mjs';
import { exactVersion } from '../../cli/package-mode.mjs';
import { pinnedPackage } from '../checkout.mjs';
import { compareVersions } from '../update/registry.mjs';

// Pairing was added in 0.2.226. A first-party package pin older than that
// can pair through the installed launcher using the deployment it recorded.
export function launcherProvidesPair(target) {
 if (target.profile !== 'first-party') return false;
 const pin = pinnedPackage(target.root);
 return pin?.ready && exactVersion.test(pin.installed) && compareVersions(pin.installed.split('-')[0], '0.2.226') < 0;
}

export function withDeployPair(command) {
 if (!command || command.flags.includes('--pair')) return command;
 return { ...command, flags: [...command.flags, '--pair', '--end-business'], effects: `${command.effects}\n${deployPairEffects}` };
}
