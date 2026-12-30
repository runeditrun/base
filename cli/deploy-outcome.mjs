import { pairCommand } from './pairing-report.mjs';

// A lost terminal event says nothing about whether the provider committed the change.
export const mutatingDeploy = options => options.verb === 'deploy' && !options.dryRun && !options.site && !options.demo;

// Every text below holds this line: removing or rolling back could undo a deployment that did land.
export const keepRecord = 'Keep the deployment record. Do not remove this environment or roll the Worker back while the outcome is unknown.';
const compare = 'To look without changing anything, use the same account and environment. Compare the live Worker version, its RER_DEPLOY_FINGERPRINT and its schedules with the deployment record and deploy.json, and compare /health with the intended commit.';
const same = again => `Run the same deploy again, from the same commit with the same settings: ${again}`;

/** The owner kit's record holds an upload it has not confirmed (or may: a killed run). The next run
 * authenticates the live Worker before it writes, so repeating the same deploy is the way to finish. */
export const finishUpload = again => [keepRecord, compare,
 'If rebuilding can change the uploaded files, stop here. Repeating an unconfirmed upload with a different build can lose the previous version for --put-back.',
 'Only if the build will be identical and the live version is accounted for, finish the interrupted deploy with the original settings and commit. A lost upload answer can still prevent rer from proving that the settings carried over.',
 again,
 'It reads the live Worker before it changes anything:',
 '- If this exact build is live, rer uploads nothing, finishes the routes, schedules and checks, and completes the record.',
 '- If the version from before this upload is still live, rer uploads this build. An app that sends through Cloudflare Email needs its complete mail settings again for this, and rer says so before it uploads.',
 '- If another version is live, or rer cannot tell, it leaves the Worker as it is and says why.',
 'Finish this commit before you deploy a newer one. Otherwise the record keeps the version from before this upload as its previous version, not this one, and an app that sends through Cloudflare Email refuses the newer commit.'].join('\n');

/** The activation is recorded; a schedule, a check or a later step did not finish. */
export const finishChecks = again => [keepRecord, same(again),
 'While the recorded version is live, rer puts missing schedules back and repeats the remaining steps and checks. A different build uploads again. With the same release and verified settings inheritance, rer keeps the previous release for --put-back. If another version is live, it stops and says why.',
 'If the same check fails again, fix its cause in the app or its settings, then deploy that.'].join('\n');

/** A check after the recorded activation got no answer in any of its tries: nothing was found wrong, and nothing passed. */
export const unansweredCheck = origin => `This version is live${origin ? ` at ${origin}` : ''}. Cloudflare did not answer one of rer's checks, so that check neither passed nor failed, and any after it did not run.`;
export const finishUnanswered = again => [keepRecord, `To settle it, run the same deploy again, from the same commit with the same settings: ${again}`,
 'It repeats the remaining steps and checks and says whether they pass. A different build uploads again. With the same release and verified settings inheritance, rer keeps the previous release for --put-back. If Cloudflare still does not answer, wait a few minutes and run it again.'].join('\n');

/** A companion public Worker is unconfirmed: both Workers are checked, and only what is not live goes up. */
export const finishPublicWorker = again => [keepRecord, same(again),
 'It checks both Workers against the record before it changes them, uploads what it cannot confirm as finished and completes the record. If a live Worker is neither its upload nor the version before it, rer leaves it as it is and says why.'].join('\n');

/** The rerun itself found a version it cannot authenticate: another run gives the same answer. */
export const foreignVersion = again => [keepRecord,
 'rer changed nothing. The live version is neither the upload this record is waiting for nor the version before it, so running the deploy again stops here too while that version is live.',
 `Find out who published it. To keep it, deploy from the checkout that published it. To run this checkout beside it, use another --environment name. If it is only left over from an interrupted first deploy and its data is disposable, delete that Worker in Cloudflare, then run ${again}`,
 compare].join('\n');

/** The pending upload's email grant matches neither the live Worker nor this plan (pending-domain-mail.mjs). */
export const confirmMail = again => [keepRecord,
 'rer uploaded nothing, and the same command stops here again until one of these is done:',
 `- If this checkout is not at the commit of the interrupted deploy, check that commit out and run ${again}`,
 '- Otherwise add the complete mail.domain answer (MAIL_PROVIDER, MAIL_FROM and MAIL_SEND_EMAIL) to an owned 0600 --env-file and run the deploy with it. That states the mail choice again, so rer need not read it from the interrupted upload.'].join('\n');

/** Only the lost answer could tell which version holds this run's one-time setup token (first-owner-claim.mjs). */
export const unidentifiedFirstUpload = again => [keepRecord,
 'This was the first upload of an app whose mail may reach only named recipients. Only its lost answer could prove which version holds this run\'s setup token, so rer will not claim an owner on it, and running the deploy again stops without changing anything. rer has claimed no owner here.',
 'The safe way on is a new environment: run the deploy with another --environment name.',
 `To reuse this name, first check in Cloudflare that the Worker came from this run and that its data is disposable, and delete that Worker if it exists. Then ${again} --remove deletes what else this run created, and ${again} starts over.`].join('\n');

/** The record cannot be read, so rer cannot tell what is pending. */
export const unreadableRecord = again => [keepRecord,
 `rer cannot deploy without a readable record, and a new one would not prove which Worker and data are its own. Restore this environment's deployment record from its backup, then run ${again}`,
 compare].join('\n');

/** A secret change or owner claim is live and recorded; only the hosted check failed. */
export const finishRecordedChange = again => [keepRecord,
 `The change is recorded, so do not make it again. To repeat the checks, run ${again} only if you can reproduce the deployed build from the same commit and settings. A different build can upload again.`].join('\n');

/** A custom deploy hook owns its upload: rer has no knowledge of what a second run sends. */
export const ownHook = [keepRecord,
 'This app deploys through its own hook, so rer cannot say what running it again would upload. Read what is live first, then finish it the way the hook documents.',
 compare].join('\n');

const unknownRepeat = [keepRecord, 'rer cannot say what repeating this command would change. Read what is live first.', compare].join('\n');

export const usesOwnerKit = adapter => adapter?.deploy?.usesOwnerDeployKit === true || adapter?.deploy?.managesHostedOwner === true;

/** A stopped or lost command. `again`: this environment's deploy command (deployAgain). */
export function interruptedCommand(options, message, again, adapter) {
 if (!mutatingDeploy(options)) return message;
 const change = options.remove ? ` --remove${options.yes ? ' --yes' : ''}` : options.pair ? pairCommand('', options.endBusiness?.split(',')) : options.setSecret ? ` --set-secret ${options.setSecret}` : options.unsetSecret ? ` --unset-secret ${options.unsetSecret}` : options.business ? ` --business ${options.business}` : options.unpair || options.putBack && usesOwnerKit(adapter) ? '' : undefined;
 const next = change !== undefined
  ? `${options.remove ? 'Keep the deployment record.' : keepRecord}\nRun the same command again${options.setSecret ? ' with the same values' : ''}: ${again}${change}\nIt reads the record and the live Worker first and finishes this change. Do not run a plain deploy in its place.`
  : options.rotateSecret || options.reopenInstallationKey || options.putBack || options.versionOnly ? unknownRepeat
  : usesOwnerKit(adapter) ? finishUpload(again) : ownHook;
 return `${message}\nThe deployment outcome is unknown. ${next}`;
}
