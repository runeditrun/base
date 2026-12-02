import { resolve } from 'node:path';
import { invalid } from './errors.mjs';
import { rerInvocation } from './shared.mjs';
import { releaseVerb } from './contract.mjs';
import { parseTimeoutSeconds, timeoutBounds } from '../scripts/publish-check/timeout.mjs';

// Preserve release's accepted parser, producer, receipt and validation exits.
const releaseHelp = `Usage: ${rerInvocation()} release --repo DIR --project OWNER/NAME --repository GITHUB_URL --output NEW_DIR [FLAGS]

Produce local artifacts using the exact source commit's green GitHub Verify,
frozen installation, local build and publication checks.
Without --tag, write a preview. This command never pushes, uploads or deploys.

  --cwd DIR              Resolve file and directory arguments from DIR.
  --repo DIR             Source Git repository.
  --project OWNER/NAME   Project identity recorded by the edition.
  --repository GITHUB_URL
                         Credential-free https://github.com/<owner>/<repository> destination.
  --output NEW_DIR       New output directory outside the source repository.
  --ref REF              Selected committed source (default: HEAD).
  --public-base REF      Public history as GIT_URL#BRANCH for exact-source scans;
                         defaults to this public repository's default branch.
  --tag [vVERSION]       Prepare source artifacts and create or adopt an annotated tag;
                         an explicit tag must match the committed release version.
  --dry-run              Run the real gates and suppress local tag creation.
  --local-verify         Run the seed's full verification locally instead of
                         requiring its exact commit's green GitHub Verify.
  --verify-workflow NAME_OR_FILE
                         Override the seed's declared GitHub verification workflow
                         by name or file (case-insensitive).
  --scan-timeout-seconds N
                         Publication scan deadline in integer seconds (1..${timeoutBounds.max}).
                         Omit to use the scanner default.
  --clean-history        Prepare a parentless public export.
  --onto GITHUB_URL#BRANCH
                         Prepare a public child of the destination's current branch;
                         cannot be combined with --clean-history.
  --env-file FILE        Credential file for publication inspection.
  --allow-placeholder-mark
                         Release while the seed still carries Base's placeholder
                         mark; the receipt records the files.
  --no-queue             Bypass the job queue only in the original CI environment.
  --help                 Print this help without performing release work.

Stage-only metadata preparation:
  ${rerInvocation()} release candidate --tag vVERSION-PRERELEASE [--cwd DIR] [--json]

Signing and receipt commands:
  ${rerInvocation()} release sign --artifact DIR (--key-file FILE | --key-stdin) [--scope test|rer] [--publisher NAMESPACE]
  ${rerInvocation()} release receipt --artifact DIR --anchors FILE [--environment test] [--after VERSION:SHA256]
  ${rerInvocation()} release keygen --scope test|rer --publisher NAMESPACE --github-owner LOGIN --github-owner-id ID --anchor-out FILE
    [--not-before YYYY-MM-DDTHH:MM:SSZ] [--not-after YYYY-MM-DDTHH:MM:SSZ]
    [--unsigned-through PROJECT:VERSION ...]

Signing scope defaults to rer; receipt environment defaults to production.
Signing publisher defaults to the project prefix; use --publisher for a different publisher.
Key generation requires non-terminal stdout; --key-stdin requires non-terminal stdin.
`;

// Release has its own compatibility parser, including signing subcommands.
// Pass the resolved paths to older producers too, which do not parse --cwd.
export function releasePaths(args) {
 const index = args.indexOf('--cwd');
 if (index < 0 || args[0] === 'candidate') return args;
 if (args.lastIndexOf('--cwd') !== index) throw invalid('Use --cwd only once.');
 const cwd = args[index + 1];
 if (!cwd?.trim() || cwd.startsWith('--')) throw invalid('A directory is required for --cwd.');
 const before = args[index - 1];
 if (before?.startsWith('--') && !['--help', '--dry-run', '--clean-history', '--no-queue', '--local-verify', '--allow-placeholder-mark', '--key-stdin', '--tag'].includes(before)) throw invalid(`A value is required for ${before}.`);
 const rest = [...args.slice(0, index), ...args.slice(index + 2)];
 const paths = new Set(['--repo', '--output', '--env-file', '--artifact', '--key-file', '--anchors', '--anchor-out']);
 return rest.map((arg, i) => arg && !arg.startsWith('--') && paths.has(rest[i - 1]) ? resolve(cwd, arg) : arg);
}

export async function dispatchRelease(args) {
 try { args = releasePaths(args); }
 catch (error) { console.error(error.message); return error.exitCode; }
 if (args.length === 1 && args[0] === '--help') { console.log(releaseHelp); return 0; }
 if (args[0] === 'candidate') return (await import('./release-candidate.mjs')).candidateCommand(args.slice(1));
 if (Object.hasOwn(releaseVerb.subcommands, args[0])) return (await import('../modules/release/signing-cli.mjs')).dispatchSigning(args[0], args.slice(1));
 try {
  const options = {};
  for (let index = 0; index < args.length; index++) {
   if(args[index]==='--no-queue'){}
   else if (args[index] === '--tag') options.tag = args[index + 1]?.startsWith('v') ? args[++index] : true;
   else if (args[index] === '--scan-timeout-seconds') {
    try { options.scanTimeoutSeconds = parseTimeoutSeconds(args[++index], { integer: true }); }
    catch (error) { throw Error(`--scan-timeout-seconds: ${error.message}`); }
   }
   else if (args[index] === '--clean-history') options.cleanHistory = true;
   else if (args[index] === '--dry-run') options.dryRun = true;
   else if (args[index] === '--allow-placeholder-mark') options.allowPlaceholderMark = true;
   else if (args[index] === '--local-verify') options.localVerify = true;
   else if (['--repo', '--project', '--repository', '--output', '--ref', '--env-file', '--onto', '--public-base', '--verify-workflow'].includes(args[index]) && args[index + 1] && !args[index + 1].startsWith('--'))
    options[args[index] === '--env-file' ? 'envFile' : args[index] === '--public-base' ? 'publicBase' : args[index] === '--verify-workflow' ? 'verifyWorkflow' : args[index].slice(2)] = args[++index];
   else throw Error('Invalid release arguments');
  }
  if(args.includes('--no-queue')){const {shared}=await import('./shared.mjs');const {commandPolicy}=await shared('queue.mjs');const policy=await commandPolicy();try{if(!policy.ci)throw Error('Original CI required');}finally{await policy.close();}}
  if (!options.repo || !options.output) throw Error('Release requires --repo and --output');
  const { release } = await import('../modules/release/produce.mjs');
  const receipt = await release(options);
  console.log(JSON.stringify(receipt, null, 2));
  return receipt.status === 'BLOCKED' ? 1 : 0;
 } catch (error) {
  console.error(error?.message || 'Release failed during argument, source or artifact validation. No release completed.');
  return 2;
 }
}
