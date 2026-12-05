import { refuse } from './errors.mjs';

export const legacyConsentRefusal = () => refuse('Legacy v1 recovery requires --acknowledge-unverified-metadata: source identity, erasure metadata and other manifest metadata cannot be authenticated. See modules/portability/README.md#backup-only-v1-recovery.');

export const needsLegacyConsent = argv => argv[0] === 'import' && argv.includes('--legacy-v1') &&
 !argv.includes('--acknowledge-unverified-metadata') && !argv.includes('--help');

// Refuse before home creation, pin installation, operation custody or capture.
// Leave malformed invocations and independent command arguments to their dispatcher.
export async function preflightLegacyConsent(argv, cwd) {
 const { parse } = await import('./parse.mjs');
 let options;
 try { options = parse(argv, cwd); } catch { return; }
 const { parsingProfile } = await import('./project.mjs');
 if (!options.legacyV1 || options.forwarded.length || await parsingProfile(options.cwd) === 'independent') return;
 const failure = legacyConsentRefusal();
 const { output } = await import('./output.mjs');
 const out = output(options);
 out.error(failure);
 out.result(false, failure.exitCode);
 return failure.exitCode;
}
