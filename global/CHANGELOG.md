# Changelog

## 0.2.292

On Ubuntu, Connect could report the helper as installed while Codex was unable to run a single command there, so setup failed and nothing said why.

**Connect now tries Codex's sandbox first on Linux.** Before it installs or updates a helper for Codex, it has Codex run one harmless command in its own sandbox. If Linux blocks that, Connect pauses, names the fault, says what to check on Ubuntu 24.04 and 26.04 Server, and links the instructions. Nothing is installed, and a helper you already have stays as it was. Once the command works, run the same Connect command again. Your pairing is saved. Connect changes no system setting itself. If Codex is set to run without a sandbox, it goes on. If the check fails for a reason it does not recognize, it says so and goes on, so read that line.

**Keep awake is no longer offered on Linux**, where rer cannot do it. An answer you already gave is kept.

The manager that comes with the helper has also changed, for a company's first hour:

- A customer who writes just after setup ends now gets a session. Until now, somebody who wrote before the helper's first look at the tool counted as old work and was left. Somebody who writes in the last moments of setup, or to a tool added later, can still be missed that way.
- A setup that ends without reporting anything is closed as stopped instead of staying on "started". Where Codex is set to only read files and was refused for it, the closing words say so. The Business has to support this. Otherwise the old wording stays.
- An answer that a session has dealt with no longer starts another session after the helper restarts.
- The setup guide takes a tool's address from the deploy's own result, and stops if there is none. Before, it looked for a line that is not always printed.
- The guides say how to write a price such as $5 in a command, where the shell could drop the figure.

**Are you connected already?** Updating the command alone leaves the background helper as it was. Between sessions, run the Business Connect command again with this version in your own window, and check that it reports the helper on 0.2.292. Cover any appointment that falls due meanwhile.

**What was tried.** New installs, both Ubuntu faults, the repeat after a repair, and updates from 0.2.291 ran from this package with stand-ins for the Business, the agent and the service manager. The sandbox check by itself was also run with Codex CLI 0.180.0 on Ubuntu 24.04, before and after the repair. None of this shows how well a model does the job.

**Return the CLI alone** with `npx -y @runeditrun/rer@0.2.291 cli install`. Check `rer --version` and `rer cli status --json`. This leaves the desktop helper, Business connection and bookings in place. Returning a helper separately needs approval, an idle desk, reconciled work, appointment cover and its matching package, settings and Pack. 0.2.291 has the faults above again, so prefer a forward correction.

## 0.2.291

On its ordinary settings, a Codex connected to run your company from your own computer could not save a file or reach the web, so setup did nothing and still ended without an error.

**Codex can now do the work.** In a desktop install made with this version, Codex works inside its own sandbox. It may write in the company folder and the temporary folders, and use the web. Its visits also run behind the manager's guard, which refuses things like reading your SSH keys or changing the manager's own files. Codex had been skipping that guard. Claude Code starts as before.

**Your own limits stay.** A sandbox, network or approval setting that you, the folder or an administrator made in Codex is kept. If you keep Codex read-only or off the web, its sessions still get nothing done and still end without an error. If Codex does not say clearly which settings apply, it gets no extra access.

**Did you connect Codex earlier?** Updating the command alone leaves the background helper as it was. Between sessions, run the Business Connect command again with this version in your own window, and check that it reports the helper on 0.2.291. Cover any appointment that falls due meanwhile.

The manager that comes with the helper has also changed since 0.2.290:

- It says what it expects each piece of work to improve, sets a day to check, and then looks at what customers did. It hands separate jobs to helpers, with one writer for each change.
- When late refunds or a counting mistake change a scored forecast, it adds a dated correction and keeps the first score. A forecast, score or correction is saved whole or not at all. The company record needs a disk that allows hard links. On exFAT and some network drives the save is refused. A forecast from another decision's folder is refused too.
- Its guide says that a new HappyToHelp key is a new agent. Rules made for the old key do not pass to it, so check them before the switch and stop the old key last. The guide also keeps keys out of command lines, where other programs can read them.

**What was tried.** A whole setup, a visit, a new customer message and Stop ran on a Mac with Codex CLI 0.180.0, against stand-ins for Cloudflare, Freshdesk and the model. That shows the access works. It does not show how well a model does the job. Linux and administrator rules were not tried. A page in a browser probably cannot be opened inside Codex's sandbox.

**Return the CLI alone** with `npx -y @runeditrun/rer@0.2.290 cli install`. Check `rer --version` and `rer cli status --json`. This leaves the desktop helper, Business connection and bookings in place. Returning a helper separately needs approval, an idle desk, reconciled work, appointment cover and its matching package, settings and Pack. On 0.2.290 Codex has the same fault again, so prefer a forward correction.

## 0.2.290

On a Mac, an open agent subscription could keep the dev server busy until `rer dev --stop` timed out with exit 4.

**Already running an older server?** Finish saving, quit Claude Code and close any other subscribers. Keep them closed for a little over two minutes, then run `rer dev --stop` in the same checkout. If cleanup is unconfirmed, preserve the installation, local state and recovery files. Get help before trying again, restarting or removing anything.

**For the next start**, update the global launcher and check `rer --version` before running `rer dev`. Version 0.2.290 lets the dev Worker close subscriptions before storage shuts down. This worked with HappyToHelp 0.4.160 pinned to rer 0.2.282 on macOS. Updating only the command that sends the stop request cannot change a running server.

**Return the CLI alone** after a confirmed stop with `npx -y @runeditrun/rer@0.2.289 cli install`. Check `rer --version` and `rer cli status --json`. The earlier subscription timeout can recur. This leaves the desktop helper, connection and bookings in place.

## 0.2.289

A deploy went live but reported failure when a check answered late, and following the advice to repeat it could lose the way back.

**Checking a deploy.** Cloudflare reads get a third try and leave the application its full readiness window. If a check still gets no answer after activation, rer exits without confirming the deploy. Keep the deployment record and check what is live. A missing queue, a different live version or a failed health check still needs attention.

**Keeping the previous version.** Rebuilding the same commit can change the upload. After a recorded activation, rer keeps the previous release for `--put-back` across those repeats when the plan and settings match and it can verify that the settings carried over. If the upload is pending or its answer was lost, stop and reconcile it before deploying again. A read alone cannot prove that private settings carried over.

**Starting and stopping on a Mac.** rer now accepts a process listing with user ID `-2` and keeps that identity separate from the user starting rer. The launcher also supplies this fix to tools pinned to the same older parser, including during `rer dev --stop`.

**Return the CLI alone** with `npx -y @runeditrun/rer@0.2.288 cli install`. Check `rer --version` and `rer cli status --json`. That version can report a late check as a failed deploy. A CLI return leaves deployed versions, the desktop helper, Business connection and bookings in place. Returning a helper separately needs approval, an idle desk, reconciled work, appointment cover and its matching package, settings and Pack.

## 0.2.288

**Return to the same local copy.** After Ctrl+C, paste the restart command from the ready message into the same terminal, in the folder where you started. For example, after `rer dev just-every/run-uptime` the command names the checkout with `--cwd 'run-uptime'`. With npx it also names the original launcher version and locates the npm cache from that folder. Inside the checkout the command stays short. This works for `dev` and `preview`, including earlier package and vendored versions that print this message. The tool keeps its own pin and data.

**For tool maintainers.** This package includes the updated publication checker. The separate agent door changes in Base source keep rules when replacing a key and respect closed requests in tools that adopt them. Updating the CLI alone leaves a tool’s agent door unchanged. A refusal can still follow a saved change. Check the original operation, decision and delivery before taking further action. A later permission cannot settle an uncertain outcome. Never repeat a change whose outcome is unknown.

**Return the CLI alone** with `npx -y @runeditrun/rer@0.2.287 cli install`. Check `rer --version` and `rer cli status --json`. With that version, run the original launch command again from the original folder. A CLI update or return leaves the desktop helper, Business connection and bookings in place. Returning a helper separately needs approval, an idle desk, reconciled work, appointment cover and its matching package, settings and Pack.

## 0.2.287

**When a report comes back.** Before writing or returning after an interruption, run `rer business call read_handover --json`. Check the current request, instructions and limits, including Stop, Pause and Look only. Only correct a report once the Business explicitly says it saved nothing and you have the complete list of fields to fix. Correct it once, keeping the owner's choices. Hold a partial list, a withdrawal, changed instructions or lost access. If the receipt is missing, check the report, decision and delivery separately. An empty read proves nothing. Never submit an uncertain report again.

**When the owner wants no mail.** The updated desktop helper keeps that choice through a refused report and a held reply. In a report put `"no_mail": true` inside `need` every time. In a batch of tool calls put it beside `name`. Leave out `runs_out_at` and put the hour in the words. If the tool gives a deadline of its own, the quiet reply can stay held in the tool and be absent from Today. Record the hour in the report and next brief and cover the deadline separately. A refused quiet alert belongs in those notes too. Never remove the quiet choice to get an ask through. An ordinary ask can still mail the owner. Direct Business calls skip the helper’s checks.

**In tools that adopt this Base.** A call that may already have sent, paid or saved something warns the agent and the owner. Check the original record and the service involved. Keep the key and arguments and do not repeat the action with any key. A request may warn about an earlier uncertain one from the same agent. A new key can still start new work.

- An agent can take back its own waiting request with `<seed>.approvals.withdraw`. It cannot undo an answer or stop a running action.
- The policy editor identifies a mistaken rule or field and leaves the saved policy alone. The events list skips erased requests and reviews.
- The Claude Code setup command asks for the key separately at a hidden prompt. Keep the response and client files private. A client backup can survive removal. Stop the key in the tool to end access.

**For maintainers.** Refresh the agent door together with its conformance files and review the adoption guide. No migration is needed. A `ToolRefusal` with `uncertain: true` in its details keeps the same call from running again during the replay window. Reserve the separate option of that name for a tool that checks the earlier result before it can act. Review custom refusal messages and tool listings.

**Desktop and return.** Updating only the CLI leaves the helper in place. After an approved desktop update between visits, verify the helper, folder, agent and next booking. Cover any slipped appointment. A booking does not prove the visit happened. To return just the CLI, use `npx -y @runeditrun/rer@0.2.286 cli install`. Check `rer --version` and `rer cli status --json`. Earlier Connect can refuse newer settings. A separate helper return needs approval, an idle desk, reconciled work and the original matching package, settings and Pack. The earlier helper can lose a quiet choice. Prefer a forward correction. Deployed tools and earlier effects are unchanged by a CLI return.

## 0.2.286

**Short visits can bring the desk rules on their own.** A rule or workflow can now reach your manager even when there is no general direction. If the short visit runs out of room, it keeps whole entries and lists omissions under `left_out`. Before writing, read the missing instructions with `rer business call read_handover --json`. Read again after an interruption or delay. Missing instructions, silence and a saved report give no permission to send. Respect Stop, Pause, Look only and any held replies.

**A refused Business call can name the fields to check.** Look for `fields` in the JSON for `invalid_arguments`. The updated desktop helper uses these names for a refused report and warns when the list may be incomplete. Check the current form before correcting it. If the reply was lost or the receipt is uncertain, do not repeat the report. Check the session, request, decision and actual delivery separately. An alert cannot take a Yes.

**Check what you allow.** In tools using the updated agent pages, saving the first policy preserves answers you left alone. If an action can go outside without asking first, the form names it and waits for an explicit choice. Until you save, the existing defaults still apply. Review any policy you saved earlier, especially commitments. This update leaves saved answers in place.

- If you leave while saving several approvals, the browser warns you. On return, check which answers were recorded and which requests still wait. After an interrupted Yes, a tool can check the outcome after a minute. A request where nothing happened can come back for a fresh choice. An uncertain action stays closed to another Yes. In an ask-only tool the check may wait for a visit to that tool.
- Taking back a lasting Yes prevents an earlier approval from putting it back. A send already under way can still leave. Check the tool and the sending service before acting. A Stop or Pause that arrives without its policy document keeps the previous limits when it names a revision.
- Owners and editors can see who decides another person's request without seeing its contents. Similar requests show distinguishing details. An amount appears before the figure the policy compares.

**Imports and recovery.** An undo can explain what blocked it. A stopped rollback can be reviewed and finished while keeping records still in use. A tool can erase someone from stored imports and keep undo available. Archive comparisons now protect more namesakes and refuse an older file rewritten under the same name after a redaction. A single shared lowercase word can still look like a status. Ordinary deletions may also be excluded.

Keep both ends stopped and the original intact. Restore only the latest verified backup made after all erasures, corrections and restrictions, by itself in an empty, isolated destination for human review. A journal can miss messages, restrictions and audit history even on success. Keep combined copies out of operation. Check the data before first use, after isolated startup and after restart.

**Other changes.** If the company name cannot be read, sign-in mail through the tool's own provider can still use its configured sender. A new owner deployment can omit an explicitly optional bucket when the account has no R2. Existing buckets stay required. Business installations still need R2. A run site with a declared domain can now get a generated XML sitemap from `rer build --site`. A site's own sitemap takes precedence.

**For tool maintainers.** Refresh the agent door, Business access, import, portability, erasure, mail, operator auth, D1 transport and deploy modules together. No new migration is required. Give writes a `reconcile` check, report possible effects as uncertain, call `expireReplayCalls` during cleanup and say whether each outside event still waits. Event times use UTC. Review `companyPolicy.unnamed`, the optional `recordPage` and `undoRefused` hooks, and your own `mail.server.mjs`. Use `retireD1ImportCustody` with `related.rewrite` for imported records. Direct edits can prevent a later undo.

**Desktop and return.** Keep existing access. An approved desktop update uses the Business Connect command in the owner's window between sessions. Verify the helper, folder, agent and next appointment. Cover the original deadline and explicitly rebook any slipped visit. A booking cannot guarantee that a visit took place.

Returning the CLI with `npx -y @runeditrun/rer@0.2.285 cli install` leaves the desktop helper, deployed tools and prior access in place. Check `rer --version` and `rer cli status --json`. The earlier helper can omit desk instructions and its installer cannot adopt newer settings. A helper return needs separate approval. Preserve the folder and records, reconcile pending work and cover appointments first. Prefer a forward correction. Older tools lose these protections. An older rer refuses the optional bucket declaration, and an earlier import kit cannot reverse a rollback finished under the new policy.

## 0.2.285

**A restored tool keeps your changes on first start.** Previously a tool could apply the original company answers again. For example, a deleted booking service could return and a draft could become public. In tools that use the updated first-run module, a completed import now prevents that setup from running again, even for an empty backup. New installations still get their starting content.

- Keep the source stopped and intact. Stop writers, timers, queues and delivery on the destination too. Verify the source, date and digest of the latest intact backup taken after all erasures, restrictions and corrections. Import that file alone into a separate empty installation for human review. If in doubt, export again from the stopped source and verify the new file. Never use an older backup.
- Wait for the command to finish. Check the actual code the tool will run before its first request, even a health check. Updating the launcher alone cannot change an older Worker. Keep the completed import record until the updated module has recorded the restore. Setup for excluded local credentials is separate from restoring your data.
- Compare the data before startup, after an isolated start and after a restart. Check deletions, drafts, public availability, the inbox, access, contact restrictions, Pause, AI settings and the choice that would return on Resume. Keep the original messages, corrections and audit history. A journal can carry a stop without its later audit entries, even on success. Keep combined copies out of operation. This update cannot undo changes made by an earlier start or recover missing history.

**A refused local import can now tell you why.** The updated dispatcher recognizes a damaged archive, a later erasure and specific conflicts with contact and AI restrictions reported by compatible tools. It gives the next step without printing private paths from those checks. Other failures can still be generic. Keep logs private. A tool can run its pinned dispatcher even when the launcher reports a newer version. Older copies can give different advice and print local paths.

**Keep the connection that works.** The CLI includes support for a local Cloudflare login, choosing a public workers.dev name on a new account, and verifying a linked tool. This does not make a new Business setup or hosting move available. Stay with your current instructions and access. These flows have been exercised offline.

- Check the actual launcher, `rer --version` and `rer cli status --json` in the tool’s folder. Help, `describe` and a successful pair can all be misleading with an older pin. A grant or explicit credentials take precedence over a local login. Confirm the account, address and existing deployment before any authorized change. Only the owner approves a provider login, public name, plan or billing.
- A local Wrangler login can reach several accounts. Software running as you can read it. A folder with its own rer home has a separate login. Stop does not revoke it. To end access, use the original method on that computer and in that home, then verify at Cloudflare.
- Keep the whole private trust file from `app.pair` out of chat, logs and Git. Its sixth line, when supplied, is a Worker secret that can impersonate the tool. An older command can accept the file and omit that line. Require fresh `app.verify_owner` proof. After an interruption, check what is serving, the last result and the current instructions before resuming in the same folder.
- Test the owner’s own sign-in in a fresh session and the main job of each tool without Business Open, temporary links or Business mail. In HappyToHelp, establish and test a password before linking or relying on a relay. Never combine temporary sign-in and unpairing. Ending trust needs separate owner confirmation. An error can follow removal. Keep access, mail and the deployment record while anything is uncertain.

**What the Business may do in a supporting tool.** A linked tool can allow entry, accept questions only (`ask`), or include the words of requests (`ask-with-words`). The two ask choices still allow counts, activity, Stop and tighter limits. Cloudflare access can still allow reads and changes. Check it separately.

- Skip pairing-only for **both** ask choices. A trust update there requires a backup and prior authorization for a full deploy of the same link in the same account, preserving the exact choice and when it took effect. Otherwise stop. Never widen access to get past a refusal.
- The first switch away from entry signs everyone out and ends previous passes, agent keys, connected apps, waiting requests, lasting approvals and agent rules. HappyToHelp can also end paired computer access, take back scheduled replies and change the chat widget secret. Check the final result before updating a signed widget. Returning to entry cannot restore canceled work. An older deployment can allow entry again.
- Including words can send customer text to Today. It requires an explicit choice, a compatible helper and a private tool key with permission to ask. Answer in the tool if the helper is offline. This choice gives no permission to send. Tools adopting the updated Agents page can show individual calls and let an owner resume the tool’s own AI separately after Stop.

**Desktop and return.** The appointment fix from 0.2.284 stays. Cover existing commitments and rebook any check already pushed back. A CLI install alone leaves the running helper in place. For an approved update, use the exact Business desktop Connect command between sessions in the owner’s own window. Verify the reported helper, folder, agent and appointments.

To return the CLI, use `npx -y @runeditrun/rer@0.2.284 cli install`, then check `rer --version` and `rer cli status --json`. That version lacks the new restore protection, owner login, proof and ask controls. It cannot adopt a newer helper’s saved settings. A helper return needs separate approval and a fresh connection. Preserve the company folder and records, reconcile pending work and record intended times first. Disconnecting can remove local wake and event state. Reconfirm appointments afterwards. A CLI return leaves the deployed tool, local login and existing trust in place.

## 0.2.284

**Your manager keeps a booked return when you interrupt it.** A question just before a check could push it back by 15 minutes. If the check falls due while the manager is busy, it still gets a turn when the manager is free. A short message session can bring the check forward. Only a successful full session choosing a different time between 15 minutes and a week from its end can postpone it.

On the computer that runs your manager, run the Business Connect command again with this version in your own window, between sessions. Check that it reports the helper on 0.2.284. Updating the command alone leaves the helper as it was.

**Check earlier commitments with your team.** An appointment already pushed back stays that way, even if the manager's notes still show the original time. Have staff cover the original deadline and ask the manager to book the next check afresh. Allow time for polling, other work and a sleeping or unavailable computer.

This update also changes how the desktop manager works.

- Pause lets work in progress finish and holds new visits until Resume. Stop ends work in progress.
- The helper can check for changed rules, a colleague's answer in a desk you keep, or changes the manager asked it to watch. A persistent read failure can start a visit. A tool that has already acted on your approval may need no follow-up. Visit counts, costs and response times can vary.
- Messages alone can start a short session in HappyToHelp's own inbox as well as a desk you keep. The manager is asked to check today's capacity with staff and distinguish a general rule from a one-off exception. With permission to send, it can send a short note about a deadline today while the decision waits for you. If staff alone should reply, keep sending off in the tool. For observation only, allow reads alone. Drafts and private notes change the desk too.
- The helper uses an agent key you keep locally for a tool when one is present. New session transcripts and their work folders normally expire after 30 days. Older files, unfinished work and files still needed by the record can remain.

Some setup instructions in this manager version mention `rer cloudflare` and choosing a new workers.dev name. This CLI does not yet provide those steps. Keep your current setup.

To return the command to 0.2.283, run `npx -y @runeditrun/rer@0.2.283 cli install`. This leaves a newer desktop helper in place. Returning the helper requires disconnecting and pairing again with your approval. The earlier version can move a booking again.

## 0.2.283

What is new for you:

- **A tool stays with its Business.** A plain `rer deploy` keeps the pairing that the running tool holds, also from another checkout, and says "Kept the Business pairing". Before, it could drop the pairing without a word. When rer cannot read the pairing for certain, it stops before anything is sent.
- **Leaving a Business on purpose.** `rer deploy --unpair` ends the access of the Business without a build. It installs nothing from the folder. Only the five trust settings and the installer key they brought go. It first makes sure that you can sign in without the Business; if not, it changes nothing and says how to get a way in. It then ends the rules for agents that the Business left in the tool, so the tool's own rules apply at once and your own agents keep working. Data, the import setting, the tool's own policy, its Pause and its agent keys stay. Check the rules at `/agents`. Run it once too for a tool that left its Business earlier and now refuses your agents, and after you deleted the trust settings in Cloudflare yourself.
- **Moving to another Business.** `rer deploy --pair` with another Business's lines first changes nothing. It says what ends and what stays, and names the command that agrees: the same one with `--end-business INSTALLATION_ID`. The old Business's keys, sign-ins, agent policy, lasting yeses and waiting requests end in the tool. Records, people, opt-outs and your own agent keys stay. An interrupted move is finished by the same command. `--pair` also follows a tool to its own new address.
- **Going back.** `rer deploy --put-back` now also goes back across a release that added database steps or first bound the Business grant. The database and its rows stay as they are. An added step must only add tables, columns or plain indexes, or be listed as reviewed by that release; anything else is refused before a change. You can go back, forward and back again when this version made each of those steps. When somebody activated the earlier version in Cloudflare itself, the same command records it without deploying again. Do not edit the deployment record or put an older copy back.
- **Updating.** A paired tool with an installer job updates on the company's own Cloudflare login again, on workers.dev and on its own domain, without a grant. When Cloudflare is busy, a deploy reads again and never sends a change twice. When Cloudflare did not confirm an upload, the same deploy run again finishes it. A refusal says why and what to do next.
- **Removing a tool.** `rer deploy --remove --dry-run` lists what would go. `--remove` first saves a checked copy of every database that holds rows, in `exports/`, and keeps the generated secrets that such a copy needs. When a database cannot be copied, or a bucket holds files, it deletes nothing and says how to save it. `--yes` deletes all the same.
- **Answering a request.** Open on a waiting request in the Business stands you, signed in, at that request in the tool. Where the Business offers it, you can also read the whole request on Today and answer there; each answer counts once, and only for exactly what you saw. The pages show every word of a request, name the kind of record a read is for, and put the yes to one request before the lasting yes.
- **A yes holds for what you saw.** It is no longer lost because a number moved a little while the request waited. It still ends when an amount of money, the words, the recipient or the kind of action changes. An approved read ends when something added later could change what it means. A tool can say until when a request is of use. A yes that came too late says so, and that nothing was done.
- **Requests that can no longer run close with their reason**: when an agent was stopped, when no editor is left to answer, or when the answer is too large to keep. After one yes to several requests you read which ones ran and why one did not.
- **A lasting yes ends with its giver's ownership.** Every owner sees who gave it. After you take one back, the pages and the agent's answers now say that company policy or a newer lasting yes can still decide the next one. Before, they promised that the next one always asks.
- **Recent activity** shows when a request was asked, who answered it, and which lasting yes or rule let a send go without asking. Stopping a key or an agent, Pause and Resume are there too.
- **The policy form and the page for keys.** The plain choices stay after a save, a save changes only what you changed, and it keeps the first ask before a new kind of letter. "Allow all without asking" is an answer of its own. Each key says what it can and cannot do now. The key page can mail its link again, and offers your owner key where no mail comes.
- **Stops travel between your tools.** A tool that writes letters can take the new `modules/company-stops`. When a person says stop to one tool, an agent carries it to the others and the mail relay hears it. Bills, receipts, codes and appointments still go. A letter waits when the relay's answer cannot be read.
- **Restoring an older backup** with `rer import --journal LATER` no longer brings an erased person back, and keeps the stops and withdrawals heard since. What looks like a stop and did not come over is named, so check it before you write to anyone. An interrupted restore changes no record.
- **Imports.** A record that somebody changed in the tool stays as it is and is listed as kept. An earlier file brought in after a newer one keeps the newer values. A large import can be undone; one whose undo could never fit is refused before its first record.
- **People.** A removed team member can be invited again and keeps their history. Only an owner can take the display name of an owner. Erasing somebody also clears reviews that name them, and a very large saved answer cannot stop it.
- **On your computer.** `rer setup` keeps the mail provider you saved, and the page of a local copy says that it sends no email. `rer doctor` names a database without tables and a missing or unclaimed owner. `rer export` and `rer import` take `--environment NAME` for a hosted tool and `--session-file` from outside the checkout. Connect ends with which rer the background helper runs and what changed.
- **Outgoing connections.** The egress service verifies TLS with rustls 0.23.46, and refuses a destination whose certificate depends on a distrusted emSign key.

The manager harness:

- It wakes only for what is new, starts fewer sessions, and goes on by itself after a plan's limit or a signed-out account. A "Not now" or "it is done" that you press while a session runs is not lost.
- It aims for two or three decisions a day from you, words each so that yes and no mean the buttons, puts an ordinary recommendation on Today with the reason, and never takes silence for a yes.
- It brings its daily brief to your Today and reports a company's own numbers where the Business takes them. After a lost reply it reads what was saved before it writes again, and a later session of the same day can correct the brief.
- It keeps the same action when it asks again. After a long wait it reads its direction, the open requests, their answers and Stop again before it acts.
- It starts one more session when you connect a tool in the same moment as you answer a question. Before, the connection could wait for the next planned session.
- A customer who waits is not forgotten when a tool was away for a moment.
- Before every reply to a customer, drafts included, it reads the conversation and your current rules again.
- Before it changes a hosted tool, it checks the signed update and the way back. It tells you unasked, on Today and in the next brief, about a fault that could have let something go out without your yes, and it leaves customers' details out of its reports.
- It stays out of other Claude sessions on your computer, and turns the help desk's away message off itself during setup.
- It starts no session for our releases: they come at the end of one session a week. A published fault wakes it only when it hits every company on that version.
- It starts within about a minute when a customer writes to the help desk.
- When messages in a Zendesk or Freshdesk that you keep are all that woke it, it answers them in a small session of its own, for far less of your plan. Each answer is still a draft for a person. Where a message needs more, the same session goes on as the full manager.

What it asks of you:

- Run `rer update` on the computer that deploys, and deploy with `rer`, not with the version a tool pins (`pnpm exec rer`). That is enough for the deploy commands above and for a restore on that computer. For `rer export` and `rer import` with `--environment`, a tool also takes the new pin. So does a tool with a deploy hook of its own, and a tool that carries `scripts/base-cli` refreshes that copy.
- On a computer that runs your manager, run Connect again in a window of your own. It updates the background helper and its harness; your files stay as they are.
- For the pages and the agent's side, a tool takes the modules in its own next release: `modules/agent-door`, `modules/operator-auth`, `modules/owner-claim`, `modules/deploy-kit`, `modules/import-kit`, `modules/business-settings`, `modules/mail`, `modules/demo`, and `modules/portability` with `modules/erasure`, each whole and all together. What a tool may add is in `modules/agent-door/ADOPTING.md`. Only `modules/company-stops` brings a migration; a tool that already keeps stops stays with its own for now.
- Update rer before a tool's archive policy names `contactStops`: an older rer refuses that policy.
- A tool that turns on `checkpoint` cannot load archives made before an access was ended. Make a new one afterwards. The reference app has it on.
- The egress service has to be deployed again, and a tool that pins it in a `grant` takes the new deployment receipt and is deployed again too.

What does not work, or is not known:

- `--put-back` was proven against a stand-in for Cloudflare. Cloudflare itself may refuse with error 10220 when the older version lacks a secret. Then the newer version keeps serving and nothing is changed; put the earlier code back in a new commit that keeps the migration files, and deploy that.
- When 0.2.282 took a tool back, or made the deploy after that, a second `--put-back` is still refused (`put-back-settings-unverified`) and changes nothing, because 0.2.282 kept no proof of the settings. Update rer before you go back the first time. The next release you deploy with this version can be taken back again.
- `--put-back` still refuses the update that first bound the Business's signing key, a second added secret, and a database step that does more than add and is not listed as reviewed.
- For a tool with a page Worker of its own (`publicWorker`), `--unpair` takes three commands. The first takes the Business off the app and ends with exit 4. A plain `rer deploy` then takes it off the page Worker, which trusts the Business until then, and installs what stands in the folder. `--unpair` once more ends the rules.
- `--unpair` refuses a tool whose deploy hook keeps a record of its own, and changes nothing. Delete the five trust settings in Cloudflare on every Worker of the tool; its hook then has to clear the rules (`modules/deploy-kit/README.md`).
- After a move, revoke the Cloudflare token the old Business held: with it, it can still write to the tool's database. People it added keep their accounts.
- Cloudflare does not export a database that has full-text search tables, so `--remove` cannot save it. The tool answers no visits while Cloudflare copies a database.
- `--journal` works only on your computer, not for a hosted import. An erasure that was recorded nowhere cannot be told from an ordinary edit; the result counts such rows by table.

To undo this release:

- Use rer 0.2.282 and, in a tool, put the earlier module files back. No record changes. Finish an interrupted `--put-back`, `--unpair` or move with this version first.
- A plain deploy with 0.2.282 needs the pairing file again (`--env-file`), or the tool leaves its Business. 0.2.282 cannot go back across added database steps.
- A tool that took `modules/company-stops` keeps that migration file and its table: a deploy refuses a database that holds a migration the checkout lacks. Take `contactStops` out of the archive policy.
- What `--unpair` or a move ended stays ended. A tool that moved goes back by pairing with the first Business again.
- An earlier door answers a repeat of a call made under this one with `idempotency_conflict` and does nothing again. Today has no answers for it; you answer in the tool as before.
- A background helper that this version updated keeps running, but Connect of 0.2.282 cannot start it again once it is stopped.

## 0.2.282

- A backup made before somebody was erased still loads. The erased person stays out, and the import says how many records and files it left out. The rows of every table keep their order.
- `rer export --target remote` and `rer import --target remote` move a hosted tool to an archive and into another empty installation, or down to your computer. They need a signed-in owner session. A hosted import does not take `--journal` yet: import both locally, export, and import that.
- `rer setup` and `rer dev` stop when the local database of a tool is gone, unreadable, half migrated or short of a table, and say what is missing and how to get it back. Before, they built an empty tool over the loss. Setup also stops when the installation key is gone but the data was sealed with it. `rer reset` names the keys it removes before it asks, and `rer doctor` reports all of this. A first setup is never stopped by it.
- A sign-in stays with its person. Replacing an owner key, starting a backup of a hosted tool and making a key for your own agent need a sign-in by mailed link, or for the last two an Open from your Business, within the last ten minutes. Where no mail reaches the owner nothing more is asked. A new sign-in address counts once its link is opened. A first owner key is mailed to the owner and recorded, and it proves nothing more than a sign-in.
- Requests for a sign-in link by somebody else no longer keep the owner out, and the answer is the same for every address.
- A waiting request now stands while other work goes on. A tool names the records a request rests on with `reads(args, ctx)`; only a change to those ends it, and you and the agent read which one. A tool without `reads` keeps its present rule. When a daily limit fills after an agent asked, the request waits and says from when it can run.
- A request that ran out of time is closed and says so. When the agent asks again, only the new request waits.
- One agent can leave at most 200 requests, or 36 MB of arguments, waiting for a person. The next one is told so before anything is saved.
- Reads by an agent touch far fewer database rows: 128 instead of 2,400 in our measured store, and 23 instead of 823 for the list of tools.
- A tool that moves to its own domain keeps its agent. The next signed policy for the new address is taken; before, it was refused as stale and the agent was locked out. A tool that is already stuck comes free with this update.
- In a tool linked to a Business, imports are open from the moment the signed link holds. The owner turns them off, and on again, on Agents under "Records coming in". Pause, Stop and a withdrawn link close them at once. A tool takes this with `imports` in `createAgentDoor` and on each call that brings records in.
- Imports: a later file that still holds an erased person comes in without them, and the preview says how many were left out. One record with a credential no longer refuses the whole file. A person can be erased however much was imported.
- The approval page shows numbers in brackets as they were written, and marks characters that nothing on the page would show. Words written by somebody outside the company are marked for the agent in refusals and events too. The record of an agent's search leaves out the search words.
- Invitation mail names the company and the person who invites.
- `rer logs` shows the log of the running app, with `--lines` and `--json`. The app keeps running.
- An export or import no longer ends now and then with `ERR_ASSERTION`. `rer deploy --version-only` refuses before any migration when it cannot go on. A demo setting is ignored by a tool that has an owner or a Business, and a demo no longer replaces the saved link to your own tool.
- The manager harness takes updates about once a week, wakes for a published fault that concerns a version you run, and tells Run Edit Run after three failed sessions in a row.
- To take the new parts in a tool, refresh the whole `modules/agent-door`, `modules/operator-auth`, `modules/owner-claim`, `modules/portability`, `modules/import-kit`, `modules/demo` and `modules/business-settings` together. There is no new migration. `modules/agent-door/ADOPTING.md`, `modules/import-kit/src/door/ADOPTING.md` and `modules/portability/README.md` have the lines.
- On a computer that is already set up, install this rer and run Connect again: the background helper and its manager harness are updated, and your files stay as they are.
- Updating rer alone changes no Worker and no helper. To undo this release, use rer 0.2.281; a helper that this version set up or updated keeps running, but Connect of 0.2.281 cannot start it again once it is stopped. In a tool, put the earlier module files back; nothing in the data changes.

## 0.2.281

- You can let your own agent, such as Claude Code or Codex, into a tool without a Business account, also into a copy on your own computer. Open `/agents/keys` in the tool, choose "Look only" or "Look and work" and an end date, and give the agent the lines shown there. The key is shown once. You see when it was last used and what it did last, and you stop it there at once. Your policy, approvals and Pause hold for it as for any other agent.
- When you open a tool from your Business, the tool knows it is you, so you can give a first yes at once. A tool without mail no longer has to send you a link first. An owner session that came from the installation claim or from `rer signin` reads, pauses agents and takes access back, but it does not decide. Open the tool from your Business once, or sign in again, and it does. The same holds for a session that is older than the tool's update.
- When you or your Business removed somebody from a tool, only an owner or your Business can let that person in again. An admin still undoes an admin's removal. For a person removed before the update, only an owner can.
- Approvals count the smaller of a person's role in your Business and in the tool.
- When you approved an agent's read, asking again shows the records you approved with their present values. Records added later are left out and the answer says so.
- While agents are paused, a call that Pause refuses runs none of the tool's own code.
- Every tool can offer one small read, `<seed>.outside.list`, that says a person outside the company wrote, signed up, booked, paid or asked to stop: ids and times only. The background helper finds it by itself, asks the tool every few minutes and starts a session for what waits.
- The background helper notices within about a minute that you signed in to Claude Code or Codex again. It ends its notice and goes on with what waited. Where the agent's provider gives no answer without a session, the notice ends with the next session that works, as before.
- Setup is mended in these places. A saved port that is in use is replaced by a free one, and rer says which. A Node or pnpm download that was cut off is replaced in the same command. A lost session secret is made anew only with a word about it, because everyone then signs in again. `rer dev` checks its page with the Chrome you have instead of downloading a browser. `rer setup` takes the owner from the answers file, and `rer deploy --answers` takes the mail settings from the same file. Restored data starts with the owner it already has.
- A local copy with scheduled work runs until you stop it or the computer restarts, unless you choose an idle time. Setup and the start say how long a copy runs and that it sends no email. When a copy ended by itself, the next `rer` command for it and a page left open on it say so, with the way back and the same data. If your sign-in ended before you saved, the page says that and how to go on.
- A first `rer deploy` waits up to five minutes for the new workers.dev address to answer, and says what it waits for. The check of the owner's page accepts a finished page that shows a progress bar.
- When `rer signin --as` is refused, it gives the true reason: the app did not answer, the person changed, the kept session secret is not the live one, or the app's own sign-in rules leave the address out.
- Imports: a later file plans from the records it changes and not from every earlier one, and it still works after an older file was undone. An adapter turns on the first with `indexedLineage` (`modules/import-kit/src/door/README.md`).
- To take the new parts in a tool, refresh the whole `modules/agent-door`, `modules/operator-auth`, `modules/owner-claim` and `modules/portability` together. There is no new migration for a tool that has the table `agent_door_installer_grants`. Own keys need `ownKeys`, the first yes without mail needs `businessOpenProof` and `provesPerson`, and the outside read needs its query (`modules/agent-door/ADOPTING.md`: "Let the owner's own agent in", "Let the owner answer without mail", "People outside"). A tool that turns on none of them still gets the rules above for removals, roles, approved reads and Pause.
- On a computer that is already set up, install this rer and run Connect again: the background helper and its manager harness are updated, and your files, the manager's memory and its own skills stay as they are.
- Updating rer alone changes no Worker and no helper. To undo this release, use rer 0.2.280; a helper that this version set up or updated keeps running, but Connect of 0.2.280 cannot start it again once it is stopped. In a tool, put the earlier module files back: own keys are refused at once, their rows can stay, and nothing else in the data changes.

## 0.2.280

- Your yes is no longer lost when a tool cannot act yet, for example outside sending hours. The request goes back to waiting, on the tool's page and on Today in your Business. The tool's page says why and, where the tool knows it, when a yes can work; the agent is told the same. Nothing goes out by itself: you say yes again, and it runs once. A Stop, a revoked agent, changed facts, the deadline or an erasure in between ends it.
- When a tool refuses for good after your yes, you and the agent read the tool's own reason. Before, it could read "effect unknown".
- A lasting yes is offered only where the send would take it. Where your policy blocks the act until a daily limit starts again, the page offers no yes and says from when one works.
- A tool can say in one sentence what an approved call did, for example that a message leaves tomorrow at 08:00. You read it after your yes and in the activity list, and the agent reads it too.
- The Agents page names what differs from the general rule and for whom, instead of "with exceptions". After a yes it shows whom the request named and when it ran.
- To take these, refresh the whole `modules/agent-door`. There is no new migration. Add `again_from` to a refusal that ends by itself, and return `did` from `run` for the sentence (`modules/agent-door/ADOPTING.md`). A tool that adds neither still gets its own reasons shown.
- `rer deploy` leaves a tool's schedules alone when Cloudflare already lists the declared ones. Writing them again could stop scheduled runs for up to 15 minutes. This holds where the schedule was left in place: if something took it away before the update, it is written again and the wait can come back. For a schedule that is listed but does not fire, run `RER_REAPPLY_SCHEDULES=1 rer deploy` and wait 15 minutes. A tool that deploys with its own `wrangler deploy` is not changed.
- Run Connect again on a computer that is already set up, and the background helper and its manager harness are updated to this version. Before, a running helper stayed on the version it was first set up with. Your files, the manager's memory and its own skills stay as they are. A session that is running is stopped, and a new one goes on with the same work. If the update cannot be fetched or checked, the running helper is left alone and rer says why.
- The new manager harness goes on by itself after a power cut in the middle of a session. When your computer opens again it looks at what broke up to seven days ago and is still open. It tells you once when Claude Code is signed out, or when your AI plan is at its limit and until when.
- "Keep this computer awake while it works" now works on a Mac while the background helper runs a session. A closed lid or an empty battery still puts it to sleep. On Linux rer says that it does not do this yet.
- Connect says when an API key, and not your subscription, pays for the helper's sessions.
- After you disconnect a computer in your Business, `rer business status` there no longer says that the background service is still installed when it is gone.
- When rer runs as root, for example in a container, it no longer refuses the Node and pnpm it fetched itself. If a cached copy is refused, rer names the path and a step that cures it. A Linux computer without Chromium's system libraries is told so at once, with the command that installs them.
- Updating rer alone changes no Worker and no helper. To undo this release, use rer 0.2.279; a helper that this version set up or updated keeps running, but Connect of 0.2.279 cannot start it again once it is stopped. In a tool, put the earlier `modules/agent-door` back: a request that waits again stays and is answered as before.

## 0.2.279

- Connect and `rer join` now work on a Mac where Claude Code is signed in with your subscription. macOS keeps that sign-in under your login name, which rer left out when it checked, so it said you were signed out. The background helper's sessions get the name too.
- If 0.2.278 stopped you there, run the same Connect command with this version. The computer stays paired and the helper is installed.
- When Connect cannot use your agent it says which it was: not installed, not signed in, no answer, or could not start. It names the command to run, and never your account.
- When the background service cannot be started or stopped you now read what launchd or systemd said, its code, and what to do next.
- Run Connect again from another window, such as the Terminal app after your agent's own chat, and it goes on. Before, a different PATH there ended in "The saved desktop installation could not be verified." The helper takes the settings of the window you ran it in last, where your agent was just found signed in.
- A desktop company set up by an earlier version can run Connect again with this one, which adds the login name to its saved settings. A helper that is running keeps running and uses the name from its next start.
- A new desktop company gets a manager harness that walks its buying path early.
- Updating rer alone changes no Worker. To undo this release, use rer 0.2.278; it cannot run Connect again on a desktop that this version set up or updated.

## 0.2.278

- What a tool holds for your first yes can now show on Today in your Business: the act, whom it is for, the exact words, what your yes does, and a link to the tool's own page. You still answer on that page. The lasting yeses you gave can be listed there too, with the way to take each back.
- This needs both sides. The tool takes this version's `agent-door`, and your Business must be one that shows any tool's requests. An older Business refuses the agent's report and the request waits on the tool's Agents page as before.
- It covers every request that only you, the Business owner, can answer in a paired tool, not only customer sends. A tool that is not paired behaves as with 0.2.277.
- An agent's held answer now carries `business_request`: ids, digests and classes, never the words. The agent passes it to `native_approval.reference` at the Business and the answer to `session.report`. The Business reads the words, the state and the lasting yeses from the tool with signed reads that change nothing.
- To take this, refresh the whole `modules/agent-door` and route on `isAgentDoorPath` (`modules/agent-door/ADOPTING.md`, "Show waiting requests in the Business"). A tool that keeps its own list of paths adds `/api/rer/native-approval-read` and `/api/rer/standing-approvals-read`. There is no new migration and nothing new to declare beyond what 0.2.277 asks.
- Requests that already wait when a tool updates are answered on the tool's Agents page; they do not appear on Today.
- A desktop company set up by 0.2.277 can run Connect again with this version. A new one gets the same manager harness.
- Updating rer alone does not change a Worker. To undo this release, use rer 0.2.277; it cannot run Connect again on a desktop that this version set up. In a tool, put the earlier door files back: waiting requests keep their deadline and are answered on the Agents page.

## 0.2.277

- A tool can now ask you before an agent writes to your customers in a new way. The first such send waits for you with its exact words, also where your policy lets agents act. You can say yes to this and later ones of its kind, or to this one only. `/agents` lists what goes out without asking, and you can take any of it back. A take-back or a Stop that lands before a send starts stops it.
- Your own policy rule that names customer sends (`external`) and lets them go is your yes, for every tool and every kind: nothing asks again. A `*` rule, or none, keeps the first ask. A rule saved by the policy form or by per-class Business settings names customer sends.
- The approval page of every tool changes. It shows the words first, takes a reason when you decline, offers the other requests that wait, and says what stands afterwards. `/agents` folds an agent's reading into one line.
- An agent is told more: a held action says `status: "pending"`, a refusal for a missing scope names it, and a declined request carries your reason.
- A tool that declares no kinds is never held by the new question. Apart from the pages and those answers, it behaves as with 0.2.276.
- Updating rer alone does not change a Worker, and no tool asks until it declares its kinds. To take this, refresh the whole `modules/agent-door`, add `default-seed/migrations/core/0053_agent_standing_approvals.sql` as a new numbered migration **before** the new files run, add `agent_door_standing_approvals` to the erasure map, and declare `standing` on the tools that write to customers (`modules/agent-door/ADOPTING.md`, "Ask before the first customer send"). Without the table, a tool that declares kinds sends nothing and its `tools/list` and `/agents` fail.
- A tool that declares kinds pins this version or later: the `rer verify` of an earlier one fails at the first ask.
- A request that already waits when a tool updates is approved as before, unless the update changes what its summary says. That one is closed without running and the agent asks again. Decide waiting requests before you update.
- A new desktop company gets a newer manager harness: a customer who writes now wakes the manager. A desktop company set up by 0.2.276 can run Connect again with this version.
- To undo this release, use rer 0.2.276; it cannot run Connect again on a desktop that this version set up. In a tool, put the earlier door files back and keep the new migration: a first send that waits is closed without running, new sends go out with no first ask, and saved lasting yeses count again after the next update. The audit then counts the calls that were held as differing from policy.

## 0.2.276

- `rer deploy` no longer refuses a tool over mail settings the tool saved at an earlier deploy and the owner has changed since with `rer deploy --set-secret`. When the Worker holds every mail setting you give, the tool's saved copy takes your values, the deploy goes on, and one line says the Worker keeps its own. When the Worker holds only some of them, rer stops before anything is built or uploaded and names the one `--set-secret` command that sets them together. Install this version and repeat the same deploy; nobody edits the saved file. Only mail settings follow: if another saved setting differs, rer names it and the tool can still refuse.
- A deploy no longer fails with `cron-readback-mismatch` when Cloudflare still lists the earlier schedules for a moment after accepting the new ones, for example when they were paused before the deploy. rer reads again for up to 30 seconds. A set that is still wrong stops the deploy and the message says what is live and what is declared.
- When your Business refuses a deploy, rer now prints the Business's own reason and code. Before, it asked you to check your Cloudflare token.
- A deploy that has just set the form bot check keys or a mail sender no longer lists them under "Optional secrets not set".
- A desktop company set up by 0.2.275 can run Connect again with this version.
- The mail change needs only this version, also for a tool that pins an older rer. Some tools run part of their deploy with the rer they pin: those get the schedule and reason changes with their own release that pins this version. There is no migration, and updating rer does not change a Worker by itself.
- To undo this release, use rer 0.2.275; it cannot run Connect again on a desktop that this version set up. A deploy already made stays live and unchanged. A tool's saved mail settings that this version updated keep the new values.

## 0.2.275

- When an agent asks a person for a yes, the person now has 30 days to answer, or as long as the company's own policy says. Before, the request died with the agent's key. In an app that did not ask for longer keys, that was about five minutes.
- A request still ends at once by a No, by Stop or Pause, or when access is withdrawn: the key, consent or agent is revoked, the person it acts for is gone, or the app is unpaired. Revoking a key that has already expired now closes the requests it left waiting.
- If the company changes its policy while a request waits, the policy at the time of the yes decides. What is now forbidden does not run (`policy_blocked`). If someone else must now approve, the agent has to ask again. A routine renewal of the policy changes nothing. If the app's copy of the policy is out of date, the yes answers `policy_unavailable` and the request keeps waiting.
- An agent that asks again with the same idempotency key, with any later key of its own, gets the same request back, and after the yes its one receipt. The action never runs twice.
- The Agent Door accepts Business keys of up to 24 hours and says so in its metadata (`bearer_max_lifetime_seconds: 86400`). It ends such a key itself on Stop, on unpairing and when a newer policy is adopted. `rer verify` now fails an Agent Door that does not advertise this (`BASE-AGENT-004.3.day.advertised`).
- The Agent Door's own default policy lets a person wait 30 days instead of one. A policy that is already saved keeps the wait it has.
- A desktop company set up by 0.2.274 can run Connect again with this version.
- These changes reach an app only when it refreshes `modules/agent-door` and `modules/agent-access-revocation` together from Base `rer-v0.2.275`; updating rer alone does not change a Worker. There is no migration, with one exception: an app whose door is older than rer 0.2.262 adds one (`modules/agent-door/ADOPTING.md`, "Saved Business approvals"). An app with its own edits to the door finds the list of files to merge in `modules/agent-door/ADOPTING.md`, "Let a request wait for 30 days".
- Requests that already wait when an app is updated keep the short deadline they were given. One that has expired stays expired, and the agent asks again.
- To undo this release, use rer 0.2.274 for the command line; it cannot run Connect again on a desktop that this version set up. In an app, put the earlier copies back. A yes given there to a request whose key has expired closes the request without running it, and the agent must ask again. No stored data changes shape.

## 0.2.274

- Erasing a person needs far less of the database in an app built from Base, so an app with many tables or a long agent history can finish it. A step used to make about ten database calls per table, so in a large app it passed the 1,000 calls a hosted Worker may make, died and was retried for ever. A step of an app with 120 tables now makes about 15 calls. Each step also searched the whole agent audit again for every table and copied the key of every row it keeps: with 51,000 audit rows the reference app took 50 seconds on a local database, and now takes 3, with 1.4 in the longest batch. A kept table is counted before and after a step; only one that a trigger of the app deletes from is still compared key by key. All of this was measured locally, with the hosted call limit enforced; a hosted database with a history of that size has not been timed. "Complete" is still said only after the rows and files are gone and that was checked.
- An erasure that cannot finish says why instead of retrying silently: `erasure_invocation_limit` when a request ran out of calls (what it did stays done, run it again) and `erasure_scope_unstable` when the person's rows keep changing. The reference app's scheduled run now gives the other erasures their turn when one fails.
- A person who uses an app regularly signs in about once every 30 days instead of every 7. The session carries on while it is used, up to 30 days from the sign-in; left unused it still ends after seven days. Signing out, revoking, a changed role and deactivating a person still end it at once, and carrying on is never a fresh proof for a step that asks for one. An app that sets only `sessionSeconds` keeps that fixed end until it also sets `sessionMaxSeconds`.
- The agent guides now say that an agent's regular work uses a Business token or its own grant from `rer agent-grant issue`, not a person's sign-in. `rer signin --as operator` is for checking a deploy.
- A desktop company set up by 0.2.273 can run Connect again with this version.
- These changes reach an app only when it refreshes its copies from Base `rer-v0.2.274`; updating rer alone does not change a Worker. There is no migration.
  - Erasure: refresh `modules/erasure`, `modules/portability` and `modules/agent-door` together, and `scripts/base-cli` if the app has it. A wrapper around portability must pass on `sourceIdentity()` and the third argument of `erasureStatements`. A custom database adapter needs `batch`. An app with its own scheduled run should take the failure handling of `src/core/features/people/routes.ts`. An app with its own agent artifact map must move its search to `decisions`, or a long history can still overload its database: see "A long agent history" in `modules/agent-door/ADOPTING.md`, and `src/agent-door/erasure.ts` in the reference.
  - Sign-in: refresh `modules/operator-auth` together with `modules/mail`. An app with its own edits merges `service.mjs`, `config.mjs`, `accounts/oa.mjs`, `accounts/store.mjs` and `index.d.mts`. Each person signs in once more after the update, because their browser drops the old cookie at its seven days.
  - **Before you take the sign-in change:** an app that keeps its own second-factor proof per session must first give that proof an age limit of its own, or set `sessionMaxSeconds: 604800`. Otherwise the longer session prolongs the proof.
- After the update, an erasure that is already stuck is taken up again by itself where a scheduled run resumes unfinished ones, as in the reference app. Elsewhere someone must resume it or ask for it again.
- To undo this release, use rer 0.2.273 for the command line; it cannot run Connect again on a desktop that this version set up. In an app, put the earlier copies back, or set `sessionMaxSeconds: 604800` to undo only the longer sign-ins. In Base, revert the commits. No stored data changes shape.

## 0.2.273

- A desktop company you connect now starts with the present agent harness: one general manager with a short set of skills. A desktop company that is already connected keeps the harness it has, also when it runs Connect again. That includes one set up by 0.2.272.
- The public publisher list in this package (`@runeditrun/rer/modules/release/publisher-keys`) now names `just-every/run-doorplate`, so its signed release receipts verify against this list. Nothing else in the list changed.
- A tool's mail can say what it is. Give a message `kind: 'auth'` for a code or link the person just asked for, `'transactional'` for a confirmation of their own order, payment or agreement, and `'bulk'` or nothing for everything else. The rer mail relay delivers the first two even to someone who opted out of the company's mail. Other providers ignore `kind` and send as before. Sign-in and confirmation links now carry `auth`; an invitation carries no kind.
- An app that takes its sign-in code from this package and keeps its own copy of the mail module should refresh `modules/mail` when it moves to this version. Until then its sign-in links go without the kind, as before, and its log says so.
- The Agent Door source has these changes. They reach an app only when it refreshes its Agent Door copy from Base `rer-v0.2.273`; updating rer alone does not change a Worker. There is no migration.
  - One call may be 8 MiB instead of 1 MiB, about 6 MB of a file sent as base64. A call that waits for a person's approval may carry 1.8 MB. An app that sets its own `maxBodyBytes` or text limits keeps them until you raise them.
  - A call that is too large is told its size, the limit, that nothing ran and how to send the content in parts.
  - A held call lets go of its contents once it has run or been refused, rejected or left to expire. The record keeps who, when, which tool, the hashes and the outcome. Call `expireReplayCalls` from your scheduled job, and add `heldCallErasure` when you erase a person. See `modules/agent-door/ADOPTING.md`.
- To undo this release, use rer 0.2.272. It cannot run Connect again on a desktop that this version set up. If your mail relay goes back to a version that refuses `kind`, first release every app that sends it without it.

## 0.2.272

- A desktop company on rer 0.2.261 to 0.2.271 can run Connect again with this version. Newer versions refused it with "The saved desktop installation could not be verified", because the list of released versions they check ended at 0.2.260. The company keeps the agent files it was set up with. Building this package now stops if the last released version is missing from that list.
- When a Cloudflare account already holds as many Workers as its plan allows, `rer deploy` now shows Cloudflare's own refusal (code 10037) instead of saying the token lacks a permission. The token is fine: remove a Worker you no longer need or raise the account's limit, then run the same command again. Other 401 and 403 answers still name the permission to check.
- To undo this release, use rer 0.2.271. It has neither fix, so do not run Connect again from it on a desktop set up by 0.2.261 to 0.2.270 or by this version.

## 0.2.271

- `rer deploy` can finish a deploy whose upload answer was lost. When Cloudflare answers the main Worker upload with a server error, a timeout or a lost connection, rer reads the live Worker for up to 30 seconds. If that upload is live, the same run finishes the deploy and completes the record. rer never sends an upload twice in one run, and a definite refusal still fails at once.
- If rer cannot settle the upload, it prints the exact command to run again from the same commit, and what each outcome means. If the upload is live, the rerun uploads nothing and finishes. If the earlier version is still live, it uploads the build. If another version is live, or rer cannot tell, it changes nothing and says why. Finish that commit before you deploy a newer one. Keep the deployment record, and do not remove the environment or roll back while the outcome is unknown.
- Some cases still need a person. When a first install may send mail only to named recipients and its upload answer is lost, rer cannot prove which version is its own. It stops without claiming an owner; use another `--environment` name, or check and delete that Worker yourself. rer also stops and explains when another version is live, a Cloudflare Email grant is unconfirmed, the record cannot be read, or the app deploys through its own hook. A lost upload of a companion public Worker is finished by the rerun, not in the same run.
- `--put-back` may refuse a version that was finished by reading it back when the app has opaque secrets, because that read does not prove which secrets the version inherited.
- To undo this release, use rer 0.2.270. The deployment record has no new fields, so 0.2.270 reads records written by this version.
- The Agent Door source in this package has three changes. They reach an app only when it refreshes its Agent Door copy from Base `rer-v0.2.271`; updating rer alone does not change a Worker. See `modules/agent-door/ADOPTING.md`.
  - A refused call names up to six arguments to correct and says what fits each one. A new write with an undeclared argument is refused before any effect or approval request, and the corrected call keeps its idempotency key. A read still answers, with a notice that names what was left out. Tests that send invented fields on a new write must now expect `undeclared_arguments`.
  - A read tool can opt in to collecting a fixed approved report against its own approved execution, so later pages do not count the original usage again. Before moving an app back to an older door, withdraw outstanding fixed approvals.
  - When the outcome of an approved action is unknown, the owner's page says not to repeat it and to check the app's records and audit log.

## 0.2.270

- Agent door verification now checks the unbound challenge, delivers the first signed head with no policy and then reads owner audit. Seeds that require paired membership can verify the initial refusals and sponsor. The relay check excludes earlier audit history while counting calls made during adoption.

## 0.2.269

- Business commands and the stdio bridge distinguish an explicit refusal from a lost, incomplete or unusable reply. A partial 401 no longer triggers another tool call. A complete credential refusal still allows the usual bearer refresh.
- An unknown operation may have taken effect. Do not repeat it. Check the intended change against authoritative Business records. An empty first read can miss a delayed change. Check lease cleanup separately with `business cleanup LEASE --status`, adding `--github` for GitHub.

## 0.2.268

- `rer business call session.report` and `rer business mcp` check the original JSON before sending a policy proposal. Use each field name once and supply an exact nonnegative safe integer for each object limit's `max.amount` or `max_per_day.amount`. Exact exponent notation works. A local refusal identifies the limit or a repeated name without printing the input.
- Check the original source if a proposal fails. Rer cannot recover digits lost before it received the JSON. It leaves the supplied digest and the receiver's unit and policy checks unchanged.

## 0.2.267

- `rer business run --grant` prints the requested lease ID before exchange. It reports whether the command started and how it ended, then reports credential cleanup separately. Even if the command succeeds or the exchange is interrupted, cleanup remains unknown without a matching confirmation from Business.
- If cleanup is unconfirmed, use the printed `rer business cleanup LEASE` command with the same ID. Keep `--github` for GitHub grants. Add `--status` to read the status without retrying cleanup. Exit codes, signal handling and the single automatic cleanup attempt are unchanged.

## 0.2.266

- An authorized agent can collect a completed mutation's receipt when that mutation filled the daily allowance. Retry with the original key and arguments. The door checks current access and policy and counts the matching execution once. New work and fresh reads still face the full daily total.
- Update the seed's exact rer pin and lockfile together with the Agent Door copies of `audit.ts` and `pipeline.ts`. The launcher alone cannot update a Worker. See `modules/agent-door/ADOPTING.md` for the evidence requirements and rollback.

## 0.2.265

- Local import can restore a retained backup through a migration that fills a newly added column before a later trigger exists. The planner checks triggers at each write and keeps foreign key and competing writer checks across the migration history.
- Update the seed’s exact rer pin, lockfile and any copied portability planner together. Existing backup files and migrations need no changes.

## 0.2.264

- Agent Door verification now accepts exact major currency amounts with up to six decimal places for editions that already use those units. Declare `"policyMeasures": {"money": "major-millionths"}` in `agent-surface.json` and supply the exact measure and currency in each matching journey expectation. Opt in to `commitment` separately. Other measures still require nonnegative safe integers.
- Update the seed’s exact rer pin and lockfile together. The Worker runtime is unchanged. Check historical units and policy arithmetic before opting in. The verifier cannot recover precision lost before serialization. See `modules/agent-door/ADOPTING.md` for the range and adoption checks.

## 0.2.263

- Agent Door verification can follow a job across several signed sponsors. Declare each participant’s expected roles in `verification.journeyRoles` and label each step. The verifier checks the tools each person sees and follows their own approvals, retries and audit records.
- Existing MCP endpoints can declare exact unprefixed wire names in `legacyToolNames`. Native registration rules still apply.
- Update the seed’s rer pin and lockfile together. This release keeps the 0.2.262 Worker runtime. For earlier copies, follow `modules/agent-door/ADOPTING.md` for the matching Agent Door, access revocation code and migrations. Keep synthetic enrollment and service adapters in disposable tests.

## 0.2.262

- The Agent Door verifier now checks pending and refused calls for withheld report values. It compares successful results and receipts with evidence from authorized approvals and audit records.
- Update the seed’s exact rer pin and lockfile together with its Agent Door and access revocation copies from Base `rer-v0.2.262`. Follow `modules/agent-door/ADOPTING.md` for review versions and saved approval authority. Updating the launcher alone leaves the seed’s runtime in place. Mixing the old and new verifier and runtime fails conformance in either direction.
- Older doors can reveal values even under Stop. Isolate affected reads, retries and event delivery before using an older pair. If you must return to 0.2.261, restore its matching code and locks only on a compatible schema, preserve audit and revocation records, and keep access closed until the fixed pair passes verification.
- Local development reloads Workers when exports change and lets active requests finish before replacement. Delivery checks reserve the installer verification ring for managed deployers.

## 0.2.261

- `rer deploy` now checks the settings on the serving Worker before reporting success. A healthy response can still come from a Worker with the wrong database, a different public setting or a secret you removed.
- If a deployment may have changed, keep its local record. Check the serving version, settings and health before deciding what to do next. A failed check can follow a successful upload.

## 0.2.260

- When you set `RER_BUSINESS_CREDENTIAL_DIR`, each `rer business call` gets its own short-lived token and keeps it in memory. Renewing the token leaves the pairing folder unchanged, so it no longer interrupts a manager update. Other Business commands and calls without this setting still use the disk cache.

## 0.2.259

- You can read the public publisher keys and project grants offline from a verified installation at `@runeditrun/rer/modules/release/publisher-keys`. Receipt verification still requires an explicit `--anchors` file.

## 0.2.258

- A manager can resume or replace a held step after checking its effects and correcting the handoff. It must name the latest attempt, even when Business inputs stay the same.
- Scheduled managers can sign in to their own tools without sending mail. The guard distinguishes text in a record from a command to send a message and checks search filters in the folders being searched.
- If RELEASE.json declares a rer version, the release check requires it to match the exact development dependency in package.json.

## 0.2.257

- The Agent Door verifier now keeps the audit entries and linked reviews it needs in memory before test setup can erase them. It still checks that erased records hide their original contents.
- Scheduled managers can filter out excluded IDs, read local records and use `rer --json` without triggering unrelated restrictions. The guard records refused inputs locally and masks common credential formats.
- Managers recommend one switch at a time on Today and explain how to return to the old tool, including any gaps in bringing back new edits. Only the owner can switch or restore a tool.

## 0.2.256

- On each pass, desktop managers look for tools you chose that still have no work saved. They use facts from your business to draft a first item, save it privately when allowed and tell you where to open it.
- Managers propose one switch at a time on Today. They flag gaps and hold the proposal if data could be lost or there is no way back. Only you can switch or restore a tool.

## 0.2.255

- Desktop managers and helpers can now read local records from the business folder using `${PWD}` or `$(pwd)` and inspect JSON with `jq '..'` or `jq '.. | objects'`. A command that also tries to read a forbidden path is still blocked.

## 0.2.254

- Desktop managers now revisit old waits and check that you can open useful private work in each tool you added. They ask only for missing access and respect existing holds.
- When a replacement handles everyday work, the manager brings you a switch proposal on Today with what it compared, what it could not check and what would change. You decide and make each switch.
- If the reply to an approved signing request is lost, a later pass can retry signing alone under the same approval. It stops on a conflict or when signing is ready. Signing does not authorize sending mail.

## 0.2.253

- New desktop managers can pick up the next step for a tool without repeating completed work. After a restart, the manager reviews unfinished work before assigning it again. If two plans were saved in the same second, the later write takes precedence, even when it clears the plan.
- Reconnecting keeps your verified helper and its settings.

## 0.2.252

- Owner deployments now check every resolved D1 database against the ID recorded at creation before reading or applying migrations. If a different database takes the same name, deployment stops before SQL or Worker upload.

## 0.2.251

- When a requested tool returns an HTTP error, `rer business call TOOL --json` now reports the numeric `http_status` on exit 1. Only a complete HTTP error response from that call supplies this field.
- Tool refusals keep their structured codes. On success, treat all fields as tool data. A missing response leaves the outcome uncertain.

## 0.2.250

- Compatible seeds pinned to older owner deploy tools can now record which settings an ordinary update inherited. Keep the released launcher first on PATH for both the update and recovery.
- A return to the previous version still requires a verified link and unchanged settings. Older uploads without that record remain ineligible.

## 0.2.249

- New Base exports use updated Hono, Seroval, Vite, Zod, Undici and ws releases.
- For existing seeds, merge the manifest updates, preserve local overrides and regenerate both the root and nested mail lockfiles. Review the full module diff when refreshing a tracked copy with `rer refresh-base --copy PATH`.
- Vite may now allow an imported file outside its usual serving directories. Keep private inputs in explicitly denied locations such as `.seed`.

## 0.2.248

- New desktop managers can work on several tools in parallel. They pick up new results and owner answers, then wait when there’s nothing more to do.
- If a required read fails, the manager leaves the work pending for another attempt. Scheduled checks block shell history, personal session indexes and excluded sources.
- Routine launcher checks wait for the daily review. Reconnecting keeps the verified helper already paired with your Business.

## 0.2.247

- New desktop managers are instructed to use only your Business record for memory and to give every helper the same access limits.
- Before recommending a switch, managers must document ongoing access to both tools, how to catch up on changes and how to bring later changes back to the old tool. Reconnecting keeps your verified helper.

## 0.2.246

- New desktop helpers verify local Setup results against your current choices and check what the Business accepted. Only verified HTTPS tools get an Open link.
- Managers and specialists keep routine checks and waits private. The daily account is for changed results and new decisions. Reconnecting keeps your existing verified helper.

## 0.2.245

- In preview and demo, the local owner link opens the page the app selects after sign-in, including setup or a second verification step when required.
- The local readiness check keeps browser requests on the app’s loopback origin and refuses redirects to other origins.

## 0.2.244

- New desktop helpers pick up queued requests after setup. For bookings with several matches, the helper asks you to choose and rejects options that would change in transit.
- On daily passes, new desktop helpers check for signed releases of the tools your Business runs. They send only the current Business’s new account items. Reconnecting keeps the verified helper already paired with the folder.

## 0.2.243

- New desktop helpers pick up edits to a saved workflow or confirmation of its source without another Connect. If a pass is busy, queued answers wait for it to finish. Reconnecting keeps the verified helper already paired with the folder.

## 0.2.242

- After you approve desktop work again, Connect restores the verified helper and its original harness even if the launcher has updated. It keeps your pairing, agent settings and pending work. Stop stays in effect.

## 0.2.241

- New desktop helpers attribute setup replies to the agent that handled them. Scheduled passes can close locked sessions without changing the tool list. Reconnecting keeps the installed helper and its harness.

## 0.2.240

- The desktop helper keeps active work running when it temporarily loses contact with Business. It waits for current approval before starting work and leaves completed folder scans alone, even after restart.

## 0.2.239

- The desktop agent keeps handling private Business requests after Connect closes, using its existing pairing and Stop control.

## 0.2.238

- Install rer 0.2.238 or later and check `rer --version` on the job PATH before upgrading and before every later change, retry or restore. Older launchers and direct checkout pins can bypass the settings check.
- This withdraws earlier put-back guidance for opaque secrets. Never restore from a pre-fix receipt, even if you believe nothing changed. Before detaching Queue consumers or activating a version, rer compares public settings and requires proof that the upgrade inherited those secrets. Keep the serving Worker, records, pending intent, queue data and private backups if proof is missing.
- Lamp’s native uploader pinned to rer 0.2.230 returns only a version ID. Forward updates remain available, but that ID cannot authorize recovery with opaque secrets.

## 0.2.237

- A first managed deploy waits for Cloudflare to make the exact uploaded Worker version readable when the version read returns a temporary HTTP 404. If the version stays unavailable, rer reports the Worker and version without recording a successful deploy.

## 0.2.236

- First deploys recognize an owner mailbox that the deploy hook has already saved for the selected environment. A missing required answer still stops the command before queue admission.

## 0.2.235

- A hosted upgrade keeps its previous Worker eligible for `rer deploy --put-back` when owner finalization finds the setup token already absent. Changing a Worker secret still invalidates the previous receipt.

## 0.2.234

- `rer deploy --put-back <version>` supports receipt-aware restore for first-party owner hooks that opt in. It checks the prior Worker, removes only the newly attached queue consumers, preserves queues and backlog, and reconciles an interrupted activation on retry.
- Base admits independent autonomous continuation items without a shared decision lease when policy has no usage caps. It preserves complete daily usage in admission evidence and keeps the capped policy path serialized. Earlier admission queries also combine database reads.

## 0.2.233

- `rer verify` reads a seed's whole review history. Audit, pre-erasure and Business relay conformance follow the review list's `Link: rel="next"` cursor (signed reads, at most 100 pages, empty windows traversed, each continuation replayed and refused without a session). Base's agent door review list takes `?after=` and scans at most 200 stored reviews per call; a seed with a vendored `reviews.ts` takes the same list to keep its earliest review links once a journey opens more than 200 reviews.

## 0.2.232

- After removing the setup token, rer waits up to 30 seconds for Cloudflare to make the newly serving Worker version readable if its exact GET returns HTTP 404 with code 100146. rer checks the version history, deployment identity and remaining secrets before recording retirement. If the window expires, the pending change stays on disk for the next run.

## 0.2.231

- A deploy through an older pinned controller keeps its missing-input refusal. rer names the missing hosting inputs and exits 3. JSON output reports `missing_input`.

## 0.2.230

- A version-only deploy waits for Cloudflare to make a fresh Worker version readable when the exact version GET returns the temporary 404 (100146). rer verifies the version and its bindings before activation. Other refusals still stop the update.
- `rer deploy --help` and `rer describe` advertise `--pair` on supported first-party checkouts with older pins. Pairing an existing deployment uses its recorded identity and skips local first-deploy defaults checks. rer refuses a trust file that disagrees with its own identity fields or the installation's readable Business identity before changing the Worker.
- A first Workers deploy reports missing required company inputs before admission to the job queue, including via the launcher on older pins. A recorded installation can still redeploy with its existing settings.
- Disposable hosted verification honors `MAIL_PROVIDER=none` without generating mail credentials. This lets Mango's hosted health and native owner checks finish with mail disabled.

## 0.2.229

- A `rer deploy --remove` whose deletes all went through but whose final read-back Cloudflare refused (its rate limit) now finishes when run again. rer had emptied the record by then, so every later run said "There are no recorded resources to remove", exited 1 and left the record file. It now checks the Worker and its Durable Objects are gone, drops the record and exits 0.

## 0.2.228

- `rer deploy --remove --yes` leaves nothing of a Lamp running. It removed the app Worker and its database and left the public status-page Worker (`lamp-page-<env>`), so Cloudflare refused to delete the jobs queue that Worker still binds, and every re-run said "Removed nothing". rer now removes every Worker the environment's records hold: a seed's own uploader keeps each further Worker in `.rer/deploy/<env>.<label>.json` (Lamp: `<env>.page.json`), and those go first, before the queue and bucket they bind. Each is read back, and a run that stops part-way names what remains and finishes when run again, including a removal an older rer left stuck.
- Removal empties an R2 bucket under Run Edit Run's managed hosting. The grant refuses the bucket's bulk purge (403) and admits listing and deleting its objects, so rer deletes them one at a time there.
- The `rer` launcher runs `--remove` itself for a seed pinned older than 0.2.228 (every released Lamp), so no seed needs a repin.

## 0.2.227

- A tool that deploys through its own deploy hook (Lamp) finishes its full deploy with exit 0. Since 0.2.210, every such deploy run through the `rer` launcher (any deploy with `--answers`) ended with exit 1, `owner-token-retirement-failed (TypeError: Cannot read properties of undefined (reading 'vars'))`, after the app was live and its owner claimed: the setup token was already removed from the Worker, but rer then tried to update the deploy record's saved settings, and a hook's record has none (the hook sets every setting from its inputs on each deploy). rer now leaves those settings alone and still checks everything a hook's record can prove: the new Worker version, the import setting on that version, and `/health` answering with the recorded commit, fingerprint and version. A manager no longer needs to run `--unset-secret SETUP_TOKEN` after a Lamp deploy. A deploy that already stopped this way finishes when you run the same `rer deploy` command again, `--answers` included: rer now settles the token removal the earlier run left in the hook's record before the hook runs (before, the hook refused its own Worker). Seeds pinned to an older rer get the fix through the `rer` launcher.

## 0.2.226

- Pairing a tool with its Business no longer rebuilds and redeploys it. `rer deploy --pair` takes the five trust settings `app.pair` gives (its `trust_env_file`, from the environment or `--env-file`) and binds them on one new version of the code the Worker already runs, as a copy of the live version with every other setting kept, then checks hosted readiness: about 10 seconds, where the full redeploy `app.pair` asked for took 3 to 7 minutes in the owner's 12ui set-up (9 Dec, plus its wait for a job slot) and 82 to 96 seconds on an idle account. It builds nothing, runs no migrations, takes no job slot and keeps the import setting; all five settings are required. The deploy record notes them, so a later deploy, `rer signin` and an installer update recognise the paired version. A seed pinned to an older rer (every released seed today) gets it through the `rer` launcher. Keep the same lines in the tool's env file so later full deploys keep the pairing.
- `rer setup` no longer ends by telling you to check a deploy with `rer deploy --dry-run`: a deploy names anything still missing before it changes anything, so a set-up deploys once.

## 0.2.225

- A company's tools set up and deploy at once instead of two at a time. rer's job queue sized its slots by CPUs, min(3, CPUs/4, RAM/8 GiB): 2 on a 10-core, 32 GiB Mac, so five tools set up in parallel waited about 50 job-minutes to start (12ui, 9 Dec). A slot now stands for 3 GiB of memory, the measured peak of one setup, dry-run or deploy (HappyToHelp's dry-run peaked at 2.9 GiB of process-tree memory and 34 CPU-seconds; a deploy's remaining time is network): 10 slots on that Mac, 5 on 16 GiB. CPUs set no limit. The free-memory floor (2 GiB) still holds every job back, and `slots` in the queue's `config.json` or `RER_JOBS_SLOTS` still decide. A seed pinned to an older rer, or vendoring its CLI, gets the same count through the `rer` launcher; the queue shares the largest request among live jobs, so one such job is enough to lift a company's limit.

## 0.2.223

- `rer clone SEED [DIR]` clones into a folder below an ordinary dot folder, such as a company's `~/.orchestrator/companies/<id>/`. In 0.2.221 and 0.2.222 it refused any destination whose path had a dot-prefixed folder anywhere in it, so a manager working in a fleet company folder had to clone elsewhere and move the checkout. It now refuses only rer's own private folders, `.rer` and `.seed` (any case, any depth), which a seed's dev server denies by name and which a seed pinning rer older than 0.2.167 cannot serve from; the message says which folder and to clone outside it. The catalogue commit check, the empty-folder check and the removal of a mismatched clone are unchanged. `rer setup`, `dev` and `demo` still stop up front under those private folders for a seed pinning an older rer.

## 0.2.222

- `rer business` offers only verbs the Business server has. `change request|follow|publish`, `update list|prepare|build|follow`, `domain attach|records|check|remove`, `import follow`, `app owner-signed-in` and `app send-sign-in-link` named tools the server no longer declares, so every call was refused `Invalid parameters`; they are gone, with their `--wait`, `--publish`, `--timeout` and `--interval` flags. A tool takes a new version by deploying its signed release (`rer business call read_handover` names it). `domain set` and `domain prove` call `business.domain.set` and `business.domain.prove`, and `import start APP --source TOOL` sends the arguments the server takes.
- A HappyToHelp tool set up by a company's manager gets the conversation mailbox `mail.mailbox` gave it, so customer mail routes. `rer deploy` bound only the mail settings `mail.sender` hands out, so `MAIL_MODE`, `H2H_RER_MAIL_VERSION`, `RER_MAILBOX_ID`, `RER_MAIL_ADDRESS` and `RER_MAIL_CONTROL_URL` in the env file never reached the Worker (HappyToHelp 0.4.75 declares none of them): its mail stayed owner-only and its mailbox stayed `reserved`. A seed that has mail now takes every name `mail.mailbox` hands out (those five, `MAIL_RECIPIENTS` and the private `RER_MAIL_INGRESS_KEY`) as an optional deploy setting, as it already did `mail.sender`'s, with no edit to its `deploy.json`. A seed pinned to rer 0.2.194-0.2.221 gets the same through the `rer` launcher. On a Worker that already holds `mail.sender`'s settings, deploy the mailbox's with the one `--set-secret` change `rer deploy` names.
- `rer deploy` names each `--env-file` setting it leaves out of the Worker: "This deploy leaves out NAME: deploy.json does not declare it, so the Worker gets no such setting", names only. Before, the line said such settings "stay out of rer's output", and a mail step's answer or a credential-named setting drew no line at all, so a manager who did every step had nothing to act on. A seed pinned to rer 0.2.194-0.2.221 gets the same line through the `rer` launcher.

## 0.2.221

- A `rer setup` that fails after it saved the company's details no longer leaves them uncommitted. Setup writes the company's name, time zone and website into tracked files (`src/branding.json`) and commits them when it succeeds, so `rer deploy` publishes them. When setup stopped part-way (Spool's refused a hosted `MAIL_PROVIDER=rer` answer), the files stayed changed; the retry then counted them as already changed before setup, did not commit them, and the first deploy stopped on "tracked files have changes that are not committed". Setup now puts back the tracked files it wrote itself when it fails, and the retry commits them. A file that was already changed before setup is never touched.

## 0.2.220

- `rer setup --answers FILE` (and `rer deploy --answers FILE`) reads a relative FILE from the folder you ran `rer` in, wherever that is: the checkout, a folder inside it, or the folder beside it with `--cwd`. Before, rer moved into the checkout first, so `--answers ../answers.json` was refused as leaving the checkout, `--cwd site --answers answers.json` looked inside `site`, and the resume command a failed setup printed repeated the same path and failed the same way. A file outside the checkout is read when it is your own private regular file (mode 0600, not a symlink), whether the path is relative or absolute; the resume command now carries the full path.
- `rer signin --mail` prints its repeat command the way `rer deploy` does: its `--env-file` paths are quoted (a path with spaces works as printed) and `--cwd` is kept.

## 0.2.219

- `rer deploy` run through the package's own dispatcher (`node <rer>/bin/rer.mjs deploy --cwd <seed>`) now gives a seed pinned to an older rer package the same deploy-kit fixes the `rer` launcher gives it: D1 batching for a compatible kit and, for pins 0.2.199-0.2.217, the Business-bound installer key. In 0.2.218 only the launcher (`rer`, `global/rer.mjs`) did, so a manager who ran the dispatcher deployed through the pin's own kit and was still refused `installer-manager-mismatch` after a re-Connect, with nothing written. A seed's own pinned entry (`node <seed>/node_modules/@runeditrun/rer/bin/rer.mjs`) is that older package and gets no fixes: deploy such a seed with `rer deploy`.

## 0.2.218

- A company's manager updates the tools its Business deployed after its computer re-Connects or its starter changes. The installer key (`installerKey` in `.rer/deploy/<environment>.json`) was named by a hash that included the executor id, so a new executor of the same Business was refused `installer-manager-mismatch` and nothing was deployed. The key now belongs to the Business: its name binds the issuer, Business, installation, origin, account, Worker, environment and job, and the executor must still hold that Business's approved grant. A manager refused today does nothing but deploy again with this rer: its existing record is accepted and renamed once, when the Business confirms the installation and the Worker already serves that exact key. A different Business, a changed key, or a key the Worker does not serve is still refused, and nothing is written.

## 0.2.217

- The owner key pages (`/auth/owner-key`, `/auth/owner-key/signin`) keep the Origin header on their form posts. In 0.2.216 a browser posted `Origin: null` from them and every press of "Make an owner key" or "Sign in" was refused `invalid_origin`; only JSON callers worked.

## 0.2.216

- An app's owner can sign in without mail and without anyone running `rer signin`: signed in once, the owner makes an owner key at `/auth/owner-key` (shown once, kept in a password manager), and later pastes it under "Sign in with your owner key" on the sign-in page. The key mints the same one-time grant `rer signin` writes, so it needs no new table in any seed that takes `rer signin` links; a new key ends the old one, and it works only while its operator is an active owner. Base's own auth serves it; a seed with its own auth mounts `createOwnerKeyHandler` from `@runeditrun/rer/modules/operator-auth`.

## 0.2.215

- `rer deploy` now says, when it starts deploying, that a deploy with many migrations or a long build can run longer than a tool's time limit: run it in the background and read its log. If it is cut, the same command run again resumes from what is recorded.
- `rer smoke` no longer fails the owner-mail check for a company whose owner has not yet signed in with a verified email (or has changed the address since). It reports NOT RUN, "expected until the owner's first verified sign-in; not a fault, nothing to fix", sends no mail, and smoke exits 0 for that check. A Worker with no mail proof or a sender the proof cannot verify still fails.

## 0.2.214

- A name-collision refusal (`resource-name-collision`, `unrecorded-resource`) no longer tells anyone to remove or delete the resource. When the environment's standard deploy record (`.rer/deploy/<environment>.json`) shows rer creating it, rer says it is yours, that the tool's deploy hook did not find that record, and not to remove it: point the hook at the record or update the tool. When no record shows it, rer says it may belong to another checkout, person or tool, changes nothing and stops. A replaced-resource refusal and a demo refusal also stop advising removal.
- The refusals for a companion page Worker named `<name>:undefined` as the resource. They now name `worker:<name>`.

## 0.2.212

- `rer deploy` has one route, the trusted one, under a Business grant (`rer business run`, managed hosting) or not. The isolated route is removed: its Docker build, control folder (`RER_DEPLOY_CONTROL`), expected deploy (`--expect-release`, `--anchors`, `--anchors-environment`, `RER_DEPLOY_EXPECTED`) and its refusals and printed next steps. `RER_DEPLOY_TRUST=operator-trusted` is still accepted and ignored, so today's command lines keep working, and `RER_DEPLOY_CONTROL` and `RER_DEPLOY_EXPECTED` are ignored. The launcher sets `RER_DEPLOY_TRUST=operator-trusted` and clears the other two before handing a deploy to a checkout pinned to an older rer, so that pin takes the trusted route too. Owner migration ledgers, the companion public Worker and page Worker removal are unchanged on this route.
- `rer business call` prints top-level values whole in its plain output. An `access_token` was cut to 300 characters.
- `rer deploy` takes `--env-file` more than once and reads the files as one; a name set in two of them is refused. A container deploy still reads one.
- Base's R2 object delete and its owner-migrations runner (`deployment/owner-migrations.mjs`) reach Cloudflare at `CLOUDFLARE_API_BASE_URL` when it is set, and on managed hosting (a `bz_cf_` lease with `RER_MANAGED_CLOUDFLARE_ORIGIN`) at the platform's proxy, as the run's other Cloudflare requests do.
- Base's and seeds' agent guides (`AGENTS.md`, `export/AGENTS.md`, `export/AGENTS.consumer.md`, `foundation/template/AGENTS.md`) are cut to the goal, access, what is the owner's alone and command names.

## 0.2.211

- A deploy under `rer business run` keeps one Cloudflare key for the whole run: the day-long key rer asks for since 0.2.209, or a shorter one if that is what the Business gives, and rer keeps the lease's own expiry. A deploy whose key ends mid-run stops at that expiry; run the same deploy again to continue from the confirmed migrations.
- Under the company seal (`STARTER_SEALED=1`), rer places its Unix sockets in the seal's private socket directory from `CLAUDE_CODE_TMPDIR`. Before listening it checks the path against the socket byte limit, and it names a missing, unusable or overlong directory. The launcher applies this to checkouts pinned through 0.2.210.
- Hosted deploy groups pending D1 migrations into whole-file SQL imports. Each group commits its changes and migration hashes together. A rerun reads the ledger and skips committed files. Individual imports preserve outstanding claims and SQL that needs its own transaction. The external launcher also supplies batching to compatible pinned deploy kits, including those used by Uptime and HappyToHelp.
- Workers rer deploys reach sibling Workers' workers.dev addresses on the same Cloudflare account (global_fetch_strictly_public by default).
- A product that serves two hostnames from one build deploys isolated: `deploy.json` `publicWorker` (`suffix`, `hostSetting`, `appHostSetting`, `serviceBinding`) adds a companion public Worker `<project>-<suffix>-<env>` beside the app Worker, approved by name in `target.json`. It runs the app's build and storage with the app's Durable Objects and no schedules, queue consumers, migrations or setup token; the app binds it as a service, both get both hostnames, and removal deletes it first. Lamp's status page is the first user.
- A declared `publicOriginSetting` (Base's `PUBLIC_ORIGIN`) no longer stops an isolated deploy while it is unset or empty: the Worker keeps its workers.dev origin, which isolated owner sign-in needs. A value still refuses. An empty value now means unset in every deploy.
- The isolated route accepts a deploy hook that wraps `ownerDeploy`, in the adapter or in the checkout module the adapter imports its hook from, and an owner hook without a `path` (`/auth/bootstrap`), as the isolated build already did, so a seed can keep its own trusted pipeline. Pencil 0.7.5 and Mango 0.5.7 now get the isolated route.
- A seed can keep SQL beyond its Wrangler `migrations_dir` under a permanent ledger of its own and still deploy isolated: `deploy.json` `d1[].ownerMigrations` (`[{"directory", "ledger"}]`). rer packages those files, applies them after the core migrations into the ledger table Base's owner-migrations runner already writes, and never runs a recorded file again, whichever route applied it. An older rer refuses the key, so a seed declares it only on a pin of this release or later.

## 0.2.210

- A seed whose deploy went out with mail off (`MAIL_PROVIDER=none`) can turn mail on with one grouped secret change (`rer deploy --set-secret MAIL_PROVIDER,MAIL_FROM,SENDGRID_API_KEY --env-file FILE`) and still verify. rer 0.2.209 kept expecting the plain `MAIL_PROVIDER=none` the mail-off deploy recorded, so health, and the next deploy whose settings still said `MAIL_PROVIDER=none`, stopped with `binding-readback-mismatch` (Uptime's `owner-deploy-lifecycle`). The deployment record now follows a secret change of a switchable public setting: it expects the owner's secret once set and the public default once removed. A deploy with mail off binds the plain `none` only when the Worker holds no `MAIL_PROVIDER` secret. A provider the Worker holds is kept, as a plain deploy keeps every mail secret a Worker holds, and rer names the `--set-secret` change that replaces it.
- `rer import` no longer adds the first-run tables (`rer_first_run`, `rer_first_run_rows`) to an installation that has none. rer 0.2.209 created them on every completed restore, so a seed that names every table of its database refused the next `rer export` with an unclassified-table error (Uptime: `transfer_failed`). Where a seed keeps first-run tables, the restore still marks them, and the completed import still keeps a starter from applying over restored rows.
- Every seed whose Worker passes through `withDemo` answers Run Edit Run’s owner-claim-status read once its deploy carries the Business trust (`RER_OWNER_CLAIM_*`). It does this without seed code and without an import door, and answers 404 without the trust. A seed’s own door, from `foundation/runtime/owner-claim-status.ts`, keeps the path. A seed that answers 503 on the path answers for itself.
- A newer rer launcher shows the pinned rer adapter’s own approved failure message, including the cause and the command to resume setup.
- Setup accepts an offered hosted mail provider and uses `development` locally. The hosted choice goes in the private settings file supplied to `rer deploy --env-file`.

## 0.2.209

- `rer business run` takes a Cloudflare key of up to 24 hours from a Business that offers one, and a scoped tool bearer of up to 24 hours. rer asks for the day-long Cloudflare lease with one request header on its Cloudflare key exchange. An older rer, or a Business that has not taken up the longer lease, still gets a short lease (15 minutes).

- `rer business call mail.sender --tool NAME --address URL --env-file FILE` saves the sender settings and key directly to a private deploy env file. Plain and JSON output report the installed binding names. A call without a destination stops before issuing a key.

- When Docker leaves its local socket behind after the engine stops, isolated deploy tells you to start Docker Engine and rerun the command. It offers the operator-trusted command wherever the existing deploy rules allow it.

## 0.2.208

- A repository's own GitHub Actions workflow deploys its own commit in operator-trusted mode again, without a control folder: a `push`, `workflow_dispatch`, `schedule` or `release` run of a workflow file in that repository, in the repository checkout at `GITHUB_WORKSPACE` at `GITHUB_SHA`, for a project whose `OPERATIONS.json`, `package.json` and adapter that commit holds unchanged. Since 0.2.200 every seed's Run site and Run demo step (`pnpm exec rer deploy --site`, `--demo`) refused with exit 4. rer says on stderr that it took the trusted route. A Business grant, a caller-set `RER_DEPLOY_CONTROL`, an expected deploy, any caller-set `RER_DEPLOY_TRUST`, pull-request and comment events, and checkouts of another commit still decide as before.
- Releases that keep Base's default owner hook (`operatorInstaller`'s, whose display name is a function the isolated controller never calls) deploy isolated. The build check tolerates a function-valued `displayName` only; `path` and `returnTo` must still be literal and every other function is refused. The plain-deploy message prints the isolated route for them when their other checks pass, and now also checks, as data, what the isolated build would refuse later: a lockfile package from outside the public npm registry, a committed folder the build leaves out because it is named like a secret file, and an adapter `deployPolicy`.
- The plain-deploy message writes `none` under every name a release reads its mail provider from when mail is off (Pencil's `PENCIL_MAIL_PROVIDER`), fills a release's deploy-environment input with the targeted environment (Mango's `MANGO_DEPLOY_ENV=production`), describes made-up secrets as a long random value (Slate), and lists a release's second Cloudflare account for its own controller job as optional (Vector's `CF_THROWAWAY_*`).
- Under a Business grant, Turnstile is refused before any network request, with the reason managed hosting cannot promise a widget for exactly the deployed host.
- Deploy output masks the value of an undeclared `--env-file` setting even when the caller also exported it, and public pairing settings stay readable.
- `rer dev`, setup and demo keep `src/first-run.json`, the company content setup writes, out of every browser response, for every seed, while the Worker still imports it. The launcher applies this to checkouts pinned to 0.2.159 and later.
- Checkouts pinned to 0.2.156 through 0.2.158 no longer fail under a long `TMPDIR`: the launcher places their job policy socket in the jobs folder or rer's short private folder, within the 104-byte macOS socket path limit.

## 0.2.207

- A plain `rer deploy` in a checkout without a deploy mode chosen now prints the route that checkout can take, with exact commands. The isolated route comes first only when the checkout meets everything the isolated controller and build require. The controller's declaration checks share the route choice's code; the build needs pnpm 10.12.4, source within 96 MiB, and rer's `ownerDeploy` with a literal owner bootstrap. Any other checkout gets the operator-trusted route first, with one clause saying why isolation is not offered. Either route gives one line that makes a private 0600 settings file (and, for isolation, the control folder from the checkout's own `deploy.json` and `rer-setup.json` with a `target.json`), names every value that route asks for, then gives the plan and deploy lines. With `--json`, the error event carries them as `nextSteps`. Nothing is built, uploaded or approved until the operator runs them.
- Isolated refusals that only operator-trusted mode can get past now print the exact trusted command for the checkout. These cover source over the size limit, hooks that cannot prepare in isolation, a missing owner claim, secret changes and Docker not running. An owner-route or Worker-limits mismatch names the values the build declared and the `target.json` edit that approves them.
- Under a Business grant, a caller-chosen `RER_DEPLOY_CONTROL` or an expected deploy, rer prints no operator-trusted command anywhere. It prints the isolated route, or says to start Docker and rerun, or names why the release cannot deploy isolated yet and says to report it to whoever runs the deploy.
- `rer dev --as ROLE` on a checkout pinned to rer 0.2.123 through 0.2.168 provisions the checkout's own headless browser before it proves the persona sign-in link, as a fresh start does. Before, an agent container with an older global Playwright refused with exit 3 ("Owner entry verification needs the checkout's headless browser"), which hit Mallet and Slate.

## 0.2.206

- The README's command for a changed clone names `@latest`: inside a checkout whose dependencies are installed, `npx` without a version runs the checkout's own pinned rer. The `cli install` line names `@latest` for the same reason, so run inside a checkout it installs the current launcher, not the pin.

## 0.2.205

- `rer dev` and setup no longer refuse a checkout because a browser or another program that only started there has a listening port. A listener in the checkout still blocks when its command line runs something in the checkout, as does any process holding the checkout's local state or its saved port. The launcher applies this to checkouts that pin rer 0.2.150 through 0.2.204.
- On Linux, every checkout verb run through the launcher, not only `dev`, uses zombie-aware cleanup for checkouts that pin rer below 0.2.178. That includes `setup`, `demo`, `build` and `verify`. The README explains how to run a clone you have changed with the current launcher.

## 0.2.204

- Linux launches of older checkouts also use zombie-aware cleanup when pnpm starts rer through a symlink or a project build script imports its command store.

## 0.2.203

- On Linux, `rer dev` can start checkouts that pin rer below 0.2.178 even when PID 1 leaves exited build processes in the process table. The checkout keeps its pinned CLI and adapter.
- Failed launches report the delegated error and the private launch log in terminal and JSON output. Repository restart commands reuse the npm cache after changing into the checkout.

## 0.2.202

- An operator can bind an isolated Worker deploy to a signed build. `rer deploy --expect-release DIR --anchors FILE` verifies the signed release and its deployment-build attestation, reproduces the attested build and records this installation's expected deploy in the control directory. The approval also requires the rebuilt deployment payload to match the signed payload digest and size, which covers each migration's reviewed rewrites. The deploy then refuses any other source, inputs, prepared bytes or migration history rules before its first provider write. `RER_DEPLOY_EXPECTED=required` refuses a deploy without a valid record. Deploys without either are unchanged.

## 0.2.201

- An operator-installed launcher can build a signed static Site in isolation, verify the frozen lock and approved asset manifest, and deploy the Site to the designated Worker and hostnames.
- Workers permission errors distinguish a refused secret-list read from a refused asset upload session and identify the deployment phase.

## 0.2.200

- First health checks occupancy in smaller SQL statements. Editions can declare a complete set of bootstrap rows for a table while preserving existing installation data.
- Editions can pair a Specialist event signer with Business and retry signed deliveries across a signing key rotation.
- Legacy v1 archive recovery requires explicit acknowledgement of unverified metadata before the launcher writes to disk.
- Agent Door resources can declare `localDiscoveryScope` to limit which local credentials list a template.

## 0.2.199

- Editions can initialize an empty installation with declared starter rows on first health. The installation records the decision and preserves existing product data on subsequent opens.
- When an installation key needs rotation or a restored value needs a retired key, the CLI names the trust setting required for that command.

## 0.2.198

- A seed can declare an `eventWitness` on a native write step. The verifier checks that the writer is denied event history and that a separately scoped observer sees a new event of the declared type attributed to that writer and sponsor.
- First-run company input stays available to the server during setup. The reference build and managed preview keep that input out of public responses.
- Editions can declare sealed columns for installation-key rotation. Restore reports which columns need an older key to reopen, and guarded archive operations detect edition schema drift. A retry checks the serving deployment before publishing pending secrets or retiring the previous key.

## 0.2.197

- An operator-installed launcher isolates application Worker deploys before loading checkout code. The frozen pnpm install, custom preparation hook and build run in a network-disabled Docker container. The launcher validates the resulting artifact, uploads it to the operator-selected destination, and completes the declarative owner claim. The legacy hook contract requires explicit operator trust for the checkout.

## 0.2.196

- Managed dev and preview wait for their local Workers runtime to close its storage. A failed or timed-out drain reports a failed stop and preserves the installation for recovery.

## 0.2.195

- An existing Lamp installation with a compatible deploy hook can run `rer deploy --version-only` from its deploying checkout. The update keeps its routes, custom domains and installed pairing settings. Save the returned `previousVersionId` and use `rer deploy --put-back VERSION_ID` with the same environment and deployment inputs to restore that serving version. Use the same ID when retrying recovery. The database and applied migrations stay in place.
- A seed wrapper can pass its own prepared declaration to `ownerDeploy`. If the seed pins rer 0.2.192–0.2.194, update the seed’s own dependency and lockfile to 0.2.195 or later. Updating only the outer CLI leaves the hook on its old pin.
- A mixed Claude Code and Codex starter can pair with `rer business connect --agent pool`. On that computer, the owner can opt in to Claude Code’s secret-file rules. When Business accepts reply attribution, rer sends the selected agent for each attempt and keeps that attribution on transport retry. Existing pairings and earlier replies retain their history.
- The setup guide shows how to keep mail local with `MAIL_PROVIDER=development` in the command environment and keep the provider setting out of the answers file.

## 0.2.194

- Deploys keep the installed import switch. A retry or credentials-only redeploy reads it from the serving version and its settings, keeps an explicit off, and refuses before any provider write when neither read confirms the switch and none is declared. Health checks the serving version's switch before and after.
- An interrupted owner deploy keeps the installed import and mail decisions, and the first owner's sign-in proof survives mail-setting changes.
- `rer signin --mail` uses the deployed app's dedicated owner-only sign-in mail endpoint, including for checkouts pinned to 0.2.190.
- Cloudflare Email Sending deploys take `MAIL_SEND_EMAIL` from a ready `mail.domain` answer and compare sender and recipient allowlists with the live Worker before writing. An explicit `MAIL_PROVIDER=none` removes a committed `EMAIL` binding.

## 0.2.193

- After an archive restore or the upgrade to installation-local mail authority, the owner confirms their email once to re-enable owner mail for both managed relay and Cloudflare. An owner email or version change also requires fresh confirmation.
- Agent door conformance inspects the current revision before retrying a blocked action.
- Deploy dry runs accept the stock macOS temporary directory while retaining symlink checks inside the checkout.

## 0.2.192

- `rer join` connects a computer to a Business and installs the paired service. Reconnect and deploy use the joined computer's credential. Disconnect stops the service and removes that credential.
- Deployment validates the selected app declaration before dispatch. Pairing preserves a closed import door unless the owner explicitly opens it.
- Offline Worker deploy dry runs support custom hooks that validate their own inputs and return without a deploy-kit state record. Owner deployments still require the full declaration.

## 0.2.191

- Editions with an older auth dispatcher can mount the shared owner-mail proof route while keeping their existing sign-in routes.
- `rer smoke` reports explicit mail-off separately from a configured sender whose owner-mail proof is unavailable.

## 0.2.190

- Owner deploys carry supplied Business pairing and import-door settings from
  `--env-file` or the deployment's saved settings. Dry runs list their names
  and withhold their values.

## 0.2.189

Signed: Run Edit Run fleet, 2026-12-03.

- Local preview waits for a brief SQLite write lock during its owner sign-in
  check, and reports when the ledger stays busy.

## 0.2.188

Signed: Run Edit Run fleet, 2026-12-03.

### Deploy reads company fields from the selected env file

- Deploy reads `--env-file` before warning that a company field still uses the seed default.

### Managed relay proof in `rer smoke`

- Smoke reports whether the deployment's managed relay accepted or refused the owner mail test.

### Email proof for moved Spool members

- A pending roster member can use the normal email sign-in flow. The hook admits the member and creates the session together after the member confirms the link.

### Lamp catch-ups under standing approval

- An opted-in source can apply larger batches of additions and replacements up to the signed grant's quotas. Conflicts and missing source records still require review.

### Native demo builds resolve deploy-kit mail imports

- The demo host includes the mail module that deploy-kit imports. `rer deploy --demo --dry-run` bundles the host with Wrangler without uploading it, so it catches missing imports before deploy.

### Local startup over restored state

- Setup and dev ignore delayed file events when private settings still match what the server loaded. Real settings edits still restart the local runtime.

## 0.2.187

Signed: Run Edit Run fleet, 2026-12-03.

### The rer mail relay names what it refuses

- The `rer` mail adapter and the owner relay sender fail with `unsupported_provider_setting` naming the refused field (`cc`, `bcc`, `replyTo`, `attachments`) or header, never its value, instead of a bare failure; the owner relay logs the same detail.

### `rer deploy --dry-run` names the secrets rer supplies

- The dry-run plan counts only the required secrets you still give and lists, under "Supplied by rer, so do not put these in --env-file", each one rer supplies with its source: your setup answers, generated once and kept in `.rer/deploy/<environment>.secrets.env`, or the one-time setup token retired after the owner claims the app. `--json` marks each such secret with `suppliedByRer` and adds a `secretsNote`.

### Local setup checks inputs before replacing the trial owner

- Setup adopts the real owner after validating inputs and preparing the build and migrations. The JSON result reports the app's setup destination when it supplies one.

## 0.2.186

Signed: Run Edit Run fleet, 2026-12-03.

### Default company locale from time zone and currency

- Setup and deploy derive a default company locale from the declared time zone and currency when no explicit locale is supplied, keeping any explicit locale and falling back to `en-US`.

### Detached dev readiness probing and smoke reporting

- `rer dev --detach` keeps probing owner-entry readiness up to its full budget and names any conflicting local setup or checkout process holding a busy port.
- `rer smoke` runs through the current launcher on older pinned checkouts, always reports which checks ran, and fails when a seed declares no smoke operation and no generic checks apply.

### Provision pinned Playwright browsers with `rer browser-install`

- Adds `rer browser-install [--cwd DIR] [--json]` to install Playwright `chromium` and `chromium-headless-shell` matching the checkout's pinned Playwright lockfile into `PLAYWRIGHT_BROWSERS_PATH` with browser garbage collection disabled.

### Worker-origin owner-mail proof in `rer smoke`

- `rer smoke` verifies outbound owner mail through an HMAC-signed `operator-auth` proof route targeting only the deployment's `OWNER_EMAIL` (Cloudflare mode requires a verified owner claim; walk recorder mode accepts only loopback). Deployments without a proof route, with an unverifiable sender, or without a verified owner fail naming the Worker and version, and smoke never prints "Smoke passed" when any check was not run.

### Resilient local setup over restored `.wrangler` state and concurrent port claims

- Local `rer setup` claims its chosen free port across concurrent checkouts, skips already-current migrations, retries startup up to twice while keeping `.wrangler/state` and the checkout lock, and refuses a corrupt restored database with the stage, file and resume command.

## 0.2.185

Signed: Run Edit Run fleet, 2026-12-03.

### Deploy dry runs show the release version

- `rer deploy --dry-run` shows the Worker’s `RER_DEPLOY_VERSION` binding when the build has a release version. JSON output includes the same name, type and value that the upload sends.

### Setup names a failed local D1 migration

- `rer setup --answers` keeps the local D1 runtime alive during a batch. If a migration fails, the error names the stage and file, includes Wrangler’s diagnostic, and gives a command to continue with the saved answers and migration ledger.

## 0.2.184

Signed: Run Edit Run fleet, 2026-12-03.

### Company names in seed branding

- Setup and deploy use the supplied company name in branding when the seed has no dedicated name field and no explicit branding name. A seed can keep its own `APP_NAME` when another declared field supplies the company name.

### Restore over installer-created first-run rows

- Hosted and CLI restore can replace first-run rows certified by the installer. Restore refuses when a row was edited after setup or other data exists in the target.

### Cloudflare Worker email without an API key

- Seeds can send mail through a declared Cloudflare `EMAIL` binding with `MAIL_PROVIDER=cloudflare`. Deploy preflights the sender and recipient lists and can replace relay-era `MAIL_FROM` and `MAIL_PROVIDER` secrets in the same Worker upload.

## 0.2.183

Signed: Run Edit Run fleet, 2026-12-03.

### `rer signin --as` on older pins and on seeds with their own accounts

- `rer signin --as operator|EMAIL` now works in a checkout whose pinned rer predates the flag: when the launcher is newer than an exact installed pin and the pin's contract lacks the verb or a flag given, the launcher's own dispatcher runs `signin`, `size` or `refresh-base`. Before, the pin refused with "Unsupported flag --as for signin". Every other verb, `dev --as` included, still runs the pin's code as before.
- A seed with its own accounts can offer a member door: an `oa_member_signins` table and `/auth/member-signin`. rer writes a single-use grant naming the email (only its digest), checks that the door confirms it, and prints the link. A seed with no door is still refused with one line, and nothing is written. `rer smoke` still signs in only through operator-auth's own links.

### A verb the owner has not granted prints Business's own reason first

- `rer business` printed every `action_not_granted` refusal as "The owner grants it in Business, under Computers: <page>" and put Business's own reason after it, so a move-in refusal sent the owner to Computers when the platform's message named Setup's Move data in tick and the seed's importer. Business's message is now the whole line; the Computers line is printed only when Business gave no reason.

### Production redeploys can keep seed defaults

- If supplied first-run content misses a required answer, an existing production Worker redeploys with one warning. A first deploy and its offline dry run still name the missing inputs and stop.
- A company can keep the seed's own `APP_NAME` when another setup field supplies its name. Empty or default public company name and time-zone fields still use the preflight notice.

## 0.2.182

Signed: Run Edit Run fleet, 2026-12-02.

### An existing installation keeps deploying after its seed adds first-run content

- rer's production preflight required every `src/first-run.json` take without `optional` or a default, so an installation that already existed (with no first-run content) was refused on its next production `rer deploy` once its seed added first-run takes (Mallet: `company.about`, `offers`, `hours`). A take is now required only when the installer supplied first-run content.

### Deploy env files and setup answers resolve against the checkout

- Relative file options (`--env-file`, `--answers` and the like) resolve against the checkout `--cwd` names, not the shell's folder, and an absolute private answers file is accepted by `rer setup` on pins older than 0.2.169 through this launcher's own reader. A pinned dispatcher that re-executes Node no longer lets Node read the deploy env file as its own `--env-file`.

## 0.2.181

Signed: Run Edit Run fleet, 2026-12-02.

### A targeted Base refresh records exactly what it delivered

- `rer refresh-base --copy` now records the Base bytes it delivered into the seed, with their file mode and the Base pin, so the seed's inventory matches its files. A seed whose inventory had gone stale was refused at publication (scratch Lodge); a refresh reconciles it and the scan passes. A seed's own Verify runs the offline inventory check in warning mode, because released seeds already carry drift.

## 0.2.180

Signed: Run Edit Run fleet, 2026-12-02.

### `rer smoke`: seconds of proof on a deployed copy

- `rer smoke [--environment NAME] [--company-name NAME] [--env-file FILE] [--json]` proves a copy this checkout deployed, without a local start. Every seed gets the generic checks: `/health` answers ok with the commit and fingerprint rer deployed; each signed-out entry answers without a server error (the deploy smoke's own check); with `--company-name`, the sign-in page shows that name.
- A seed declares its core job in `OPERATIONS.json` under `smoke` (`job`, `as`, `steps`, `cleanup`). Signed-in steps run as rer smoke's own account, `smoke@rer.invalid` (an admin, never the owner). rer adds or reopens it for the run with the Cloudflare credentials that deployed the environment, signs it out at the end, and sets it inactive again with its sessions and unused links revoked. Each change is a line in the owner's auth audit. An account that an owner deactivated or changed is never reopened.
- Before any request, rer checks a declaration's shape. A create (POST or PUT) must write the TEST mark (`TEST rer smoke RUN`) and save its id. Every later write and every cleanup write must name a saved id as a whole path segment under the path that created it. Each saved id needs a removal step of its own: its `removes` words name exactly that record, its request carries it, and it carries no other saved id but the records in the path that created it. Nothing may write under `/auth/` or retry a write, and reads retry for at most 480 s in all; and `{email}` (`smoke-RUN@rer.invalid`, which no one receives) is the only address a step can write. Writes carry an Idempotency-Key. Cleanup runs whatever failed or was interrupted (Ctrl-C). The result lists what was created, removed or left in place, including a create that may have acted without naming an id; every record a run created is either removed or listed as left.
- A seed with no declaration gets the generic checks and the result says so. The command exits 1 on any failure, or when the account could not be closed, and `--json` gives the result as data.
- The default seed declares its smoke (add a TEST person, read it back, erase it, read back that it is gone) and sends its "You were added" mail to no reserved example or test domain. Its `deploy.json` now declares the R2 `FILES` bucket its people routes need: every write on a deployed copy had answered 503 `missing_binding:FILES`, and this smoke found it on its first run.

### A held restored teammate gets no operator alerts, and seed guards cannot abort a restore

- A restored staff account held for a fresh invite is deactivated with the seed's own triggers on again, as in 0.2.176. 0.2.177 and 0.2.178 held it with them down, so Lamp never stamped the person deactivated and kept sending them default operator-alert email. A seed trigger that can refuse (Envelope's firm-work handover, Pegboard's goal-owner guard) stays down during the hold, so it cannot abort the restore. Restored rows are still copied with triggers down. A seed whose deactivation effects must not run on restore (Vector) declares `restoredStaffAdmission: 'seed'`.

### An agent the owner approved finishes setup and move-in

- With the Business's one approval, the owner's agent can finish a seed's first-run setup and its move-in (the owner-claim page and the import door's admission) without a second ask to the owner. A company name stays optional.

### rer deploy takes the set-up answers file

- For seeds on the standard owner deploy controller, `rer deploy --answers FILE --env-file deploy.env` takes an owned 0600 JSON file with the same installer field names and optional `company` object as `rer setup --answers`. A relative path starts at the checkout root; an absolute one may sit outside it. The production checks and build use the mapped branding and first-run content, and rer restores the checkout files after the build. Hosting settings stay in `--env-file`, and an answer that the environment also sets must agree.
- A declared postal address deploy input is prefilled from the company address, and a saved setup address for that binding must agree.

### rer verify checks the Vite development import graph

- Before the seed's verification target, `rer verify` resolves the Vite configuration in development mode and checks the reachable source imports. It names the importer and any path that Vite's serving rules block, before the production build runs.

### rer release finds the commit's Verify run while GitHub's run filter is empty

- `rer release` finds the commit's Verify run again while GitHub's `head_sha` run filter returns nothing for runs that exist (2 Dec 2026). It lists the Verify workflow's 500 most recent runs and matches the exact commit itself; every other check on the run is unchanged.

## 0.2.179

Signed: Run Edit Run fleet, 2026-12-02.

### A deploy takes the installation's brand from beside its env file

- `rer deploy --env-file deploy.env` reads an optional `deploy.env.brand.json` with the installation's name, colours and logo URL. The build uses that brand and /health reports the release tag's commit.

### A restore crosses a migration that copied a column only to add a CHECK

- An archive made before a migration that rebuilds a table only to add a CHECK constraint to a column (a direct, contiguous single-migration copy) now restores into the upgraded installation. Every other difference is still refused. Platter's first-release import restores 70 of 70 archived cells with no foreign-key failures, where pin 0.2.161 refuses at 0069.

### A connected deploy gives the Worker the rest of the relay's answer

- A connected `rer deploy` now forwards `TEXT_RELAY_URL` and `MAIL_SUBSCRIBE_SITE_KEY` from the Business's mail sender beside the four relay settings, when the platform gives them. Before, they were dropped, so a Business-tool Worker could mail only its owner and Mango could confirm no visitor. A seed that does not read them is unaffected.

## 0.2.178

Signed: Run Edit Run fleet, 2026-12-02.

### One rer home per folder for the whole session, sandbox or not

- `npx -y --cache .rer-home/npm @runeditrun/rer ...` run outside Codex's sandbox (Codex with Full access, a plain terminal) now keeps rer in the `.rer-home` that `--cache` names, from the first command on. npx passes that path on as `npm_config_cache`, and the folder holding it must be the current folder or one above it. Before, the first command, `business connect` included, used `~/.rer`. A later command with `RER_HOME` set then marked `.rer-home`, so every call after it read there, found no pairing, and the agent asked the owner to approve it again.
- A `.rer-home` this command's `--cache` did not name is never taken, and a home rer already made at or above the current folder still comes first. A named `.rer-home` holding anything besides `npm/` is refused in plain words, as inside the sandbox.
- A pairing 0.2.176 or earlier left in `~/.rer/business`, made in that folder or below it, is read where it is when the folder's `.rer-home` holds none, and rer says so on stderr. The credential is never copied into the folder, and no one approves the computer twice. A pairing made from another folder stays with that folder.

### An archive from an installation whose first run applied restores again

- `rer_first_run`, the first-run door's marker table (rer 0.2.174 on), is now installation bookkeeping beside `rer_demo`. Before, `rer export` carried it, and `rer import` into an empty installation refused with `schema_mismatch` (Pane 0.1.2's proof install). Old archives restore too.

### A checkout under a dot folder runs, and a stale pin there is refused up front

- A checkout in a private dot folder (such as `.rer/`) may import a file from elsewhere in the same container, so Base's own default seed under `.rer/base` sets up.
- `rer setup`, `rer dev` and `rer demo` stop at once (exit 4) with the exact `mv` to run when a seed under a dot folder pins rer older than 0.2.167, whose own runtime cannot serve it (Balm 0.2.1 on 0.2.140 failed with "Failed to load url /src/server.dev.ts").

### Exited processes count as exited in containers and CI without an init

- On Linux, a child that has exited but not been reaped (a zombie) now counts as gone throughout rer's job queue, cancellation and process custody, including restricted process-table reads and racing procfs snapshots. Before, a container or CI runner without an init kept rer waiting on processes that had already exited.

### Guarded set-up runs faster

- A guarded `npx` run starts the seed's pinned rer directly, with one job slot per checkout, and reuses a staged Chromium only after checking it. Three seeds' setup, dry run and preview took 269.5 s instead of 675.6 s.
- npx's chosen Node interpreter is respected, and grant preparation refuses blocked private metadata.

## 0.2.177

Signed: Run Edit Run fleet, 2026-12-02.

### A first deploy of an older seed gets day-one relay mail

- A seed pinned below 0.2.138 (Oncall v0.5.48 on 0.2.131; Cabin, Auth, Beam, Blotter, Coaster, Glove, Pier, Coffer, Crank, Gasket, Inkwell and Willow on 0.2.134) deployed from a computer connected to a Business was refused exit 4 ("Production sign-in is not configured") with nothing uploaded. The routed deploy now asks the Business for a relay sender on that pin's first deploy, before the Worker exists.
- A Worker such a pin already deployed keeps the mail it holds; a redeploy asks for nothing.
- When the first request returns no sender, rer says why in one line, and the usual production sign-in checks then run with the seed's own mail settings and any approved Auth SSO install.

### Relay mail comes from the company's name, not the seed's

- rer deploy now names the Business relay mail sender after the installation: the `name` in src/branding.json, or `<name> (<seed>)` when another Worker of the Business already holds that name, else the seed's name. Sign-in mail and every other relay mail then come From the company, not "Nectar".
- A Worker that already holds a working sender under the seed's name gets one under the installation name, and rer prints a revoke command for each earlier sender of this Worker. If the new sender cannot be had, the Worker keeps its held key and rer says why; mail is never turned off for it.

### Follow-up commands name the rer that is running

- Install hints and other follow-up commands print the running rer version (`@runeditrun/rer@0.2.177 run SCRIPT`), not `@latest`. A seed pinned to 0.2.161 printed `@latest`, and so did the dispatcher when it started without `RER_LAUNCHER_VERSION`.
- For first-party package pins older than 0.2.163, the launcher runs `install` with its own dispatcher.

### rer dev --as signs the person in on seeds pinned to 0.2.123-0.2.168

- On a seed pinned to rer 0.2.123-0.2.168 whose dev layer reads only `#rer-dev` links (Vane v0.1.3 on 0.2.158), `rer dev --detach --as NAME` waited out the owner-entry probe and signed nobody in. The pin always sent a `#rer-persona` link, which that page never redeems.
- The launcher now starts the pin's own dev server, then signs the person in with this rer's link, and proves the session the same way before it prints one RER_OPEN. A failed wait names the exchange it waited for and what it saw instead.
- rer dev's owner-entry, server-ready, health and persona waits take the allowance the launch prints ("Allow up to 10 minutes", longer on a busy computer) instead of a fixed 60 s or 180 s.

### A deploy to a custom domain waits out the edge roll after setup-token retirement

- After rer retires the setup token (a secret change, so a new Worker version), and after a custom deploy hook's upload, /health on a custom domain can name the previous version for 1 to 2 minutes. Lamp on lamp.chargedesk.com exited 1 on three good rolls. rer now waits up to 3 minutes for a custom-domain origin. workers.dev keeps its 90 seconds.
- A seed gets this when its rer pin moves to 0.2.177 or later.

### A restore keeps the seed's own data when it holds restored staff

- A restore put its staff hold (the `oa_invitation_cancellations` marker) in the same batch as the restored rows, after the restored tables' triggers were back on, so the seed's own member lifecycle triggers fired on it. On Vector the restore dropped every restored teammate's subscriptions (0 of 1 kept).
- The hold now lands before the restored tables' triggers are re-enabled. It advances the authority version of the operators it makes inactive without running member lifecycle effects. Vector now keeps 1 of 1.
- A seed that keeps its own destination-only staff approval can declare `restoredStaffAdmission: 'seed'` in its local portability policy to keep the archived operator rows intact. Its restore commit must then hold restored staff before they can get credentials.

### rer's sockets live in a private folder, and a path that cannot fit is said in plain words

- rer's policy, lifetime, supervisor and dev-server sockets now live in rer's own 0700 folder, `rer-<uid>`, in the temp folder or, when that path would pass the platform's socket path limit (104 bytes on macOS), in `/tmp`; never bare in a shared folder. The policy socket still prefers rer's jobs folder when that fits.
- Pins 0.2.156 to 0.2.159 put the policy socket in `TMPDIR` without checking its length, so a `TMPDIR` of 51 bytes or more (with a jobs folder path too long to use) failed every queued command, `rer install` on a cold checkout included, with `ENOENT: ... chmod '<TMPDIR>/rer-policy-<id>.sock'` (Node 22 binds the overlong path cut short). Pointing `TMPDIR` at a workspace folder made it worse. Seeds on those pins get the fix by moving the pin.
- When no candidate folder fits or is this user's own, rer stops before binding and names each path it tried, its length and the limit, and the next step.

### rer setup applies local migrations in one workerd, and says what it proved

- Wrangler starts a new Miniflare (a workerd process) for every local SQL run, so `wrangler d1 migrations apply --local` started one per migration: about a second each on a quiet computer and over ten seconds at load 150. Under this rer, a `wrangler d1` command keeps one workerd for all its migrations: the launcher hands the preload to the checkout's pinned rer, whatever its version, and the command runner to the commands it runs, so a seed's own migrate script gets it too. Wrangler still lists, splits and applies each migration in its own transaction and writes its ledger row as before, and the database comes out identical. HappyToHelp's 213 migrations took 456 s instead of 2,378 s back to back at load 200. Seeds get this from the rer they are launched with, with no pin change; nothing else Wrangler or any other tool does is touched.
- From a seed's rer pin that carries this release, a finished `rer setup` says what it proved on this computer (it built, its database is migrated, it started and answered its health check, its first owner was claimed) and that, if the code is unchanged, nothing more needs to run here before `rer deploy`, which builds again, applies the migrations there and checks health live. Before, its next line named only `rer dev`, and an agent setting up a tool started it a second time before deploying: 3.6 minutes for Uptime and 7.7 for HappyToHelp at load 60.

### rer setup fills a company-website field from the connected Business

- A url setup field that declares `prefill: "company-website"` (Uptime's UPTIME_START_URL) is filled by `rer setup` from the company answers' `website`, else from the connected Business's website address (a bare address gets `https://`), and one line says so. With neither, it is asked as before. A setup field's `prefill` now takes `account-email` or `company-website`.

### A restore drops a trigger whatever case its ON names the table in

- SQLite keeps a trigger's table name as written (`ON OA_Operators`) and matches it to the table regardless of case. Such a trigger was never dropped during a restore and could fire on the staff hold. It is now dropped and restored with the rest.

### A production deploy honours what a seed's first-run.json declares

- rer deploy's first-run preflight now refuses by name only what is truly required. Optional inputs (`optional: true`, `required: false`) and inputs with a declared default no longer block a deploy. A `requiresAny` group (Spool names its first project from the product, the website or the company name) is satisfied by any one member that setup wrote into the content. A default counts only once setup has written it.
- A company name the owner typed counts even when it matches the seed's title, and a declared name default is not shadowed by the setup placeholder. A refused dry run names the Worker first and leaves the build output untouched.
- `rer clone` with an invalid seed no longer leaves the destination folder occupied.

### Every seed's /health names its released version

- `rer deploy` gives the Worker `RER_DEPLOY_VERSION`, the checkout's root `package.json` version, beside its commit (`RER_DEPLOY_SOURCE`). Base's `deploymentHealth(env)` answers it as `version`, so a seed that refreshes `src/base/deployment-health.ts` and pins this rer reports `{ok, version, deployment}` with no code of its own. It is null under `rer dev` or when `package.json` has no version.

## 0.2.176

Signed: Run Edit Run fleet, 2026-12-02.

### Publication scans finish on a slow machine

- The publication scan no longer stops as `scan.worker-incomplete` at high load. At load about 390, `gitleaks version` took 22 to 28 s against a 10 s limit, and the worker exited 1 with no report.
- The 10 to 15 s limits on that probe, the lockfile parser, the project validator and the local git calls are gone. The scan's total deadline still applies.

## 0.2.175

Signed: Run Edit Run fleet, 2026-12-02.

### rer refresh-base --copy refreshes one Base copy, such as the agent door

- `rer refresh-base --ref <Base commit of the rer pin> --copy src/modules/agent-door` refreshes only that recorded Base copy in a seed.
- It names any other copy the refreshed one needs (for example `--copy src/modules/business-settings` for Blotter), and stops on any schema the seed owes, through edition-migrations consent.
- It never writes a frozen copy through the workflow helpers.
- The seed AGENTS.md describes the step beside the rer pin update. It reproduces Satchel's and Blotter's hand refreshes byte for byte. On Blotter it took agent-door conformance from 1266/1267 (BASE-AGENT-004.8.unbound failing) to 1267/1267.

## 0.2.174

Signed: Run Edit Run fleet, 2026-12-02.

### rer setup takes the company an agent knows, and a seed applies it on first start

- `rer setup --answers FILE` takes a `company` object: name, timeZone, locale, currency, email, phone, address, website, about, offers, people and hours.
- Shared keys fill the set-up fields a seed declares for them through Base's Business-field table (APP_NAME, WORKSPACE_TIMEZONE, WORKSPACE_CURRENCY and the like). They are also saved in `src/branding.json` (timeZone, locale, currency, contact) beside the name, colour and wording already there.
- A seed that commits `src/first-run.json` (what it takes, its defaults, and what it opens) gets the company's content written there. It applies that content once through the new export `@runeditrun/rer/modules/first-run` (`withFirstRun`), and the owner's later edits win.
- Setup prints "Company applied", "Company assumed (tell the owner in one line)" and "not taken" lines, and `--json` carries them on `setup-ready`.

### What setup writes reaches the deploy, committed

- `rer setup` commits the tracked files it changes (a seed's `src/branding.json`, and `src/first-run.json` when the seed takes company content) with a plain message. It commits on the checkout's own branch, or on a new `company` branch when the checkout is on a tag or an upstream branch, and prints the branch and commit. Nothing is pushed.
- A file that already had uncommitted changes is left alone, and CI (`CI=true`) gets no commit. This replaces 0.2.156's setup-writes record, which let deploy publish setup's uncommitted bytes under the last commit's name.
- `rer deploy --dry-run` builds the working tree, but a real deploy publishes the last commit only. The dry run now names, in one line, each tracked file with uncommitted changes that a real deploy would stop on, and how to include it (`uncommitted` in `--json`).

### rer deploy asks once for what only the owner can answer

- An owner answer is a public set-up field that deploy.json binds as required. rer deploy takes it from rer setup's saved settings, and lists it by label and help in dry runs and at the end of setup.
- A real deploy without it, where the Worker does not already hold it, stops before building with one request an agent passes to the owner.

### rer deploy makes a form's Turnstile widget

- A seed declares `"turnstile": {"siteKey", "secret"}` in deploy.json. After a healthy deploy, rer makes the Cloudflare Turnstile widget for the Worker's own address.
- Under `rer business run --grant`, the Business's `turnstile.widget` tool makes it. Otherwise the deploy's own token does, which needs Turnstile: Edit.
- A Worker that already holds both keys keeps them. When the widget cannot be made, the deploy still succeeds and one line names the one thing missing: the permission, or the Business's own words with its reconnect link.
- Dry runs and setup's summary name the need.

### rer release reads committed files in one batch

- rer release reads a seed's committed files through one `git cat-file --batch`, in chunks of at most 64 MiB, instead of one git process per file per read. On Mango, 2,363 files take 3.9 s; before, it was about 0.1 s per file, three times over.

## 0.2.173

Signed: Run Edit Run fleet, 2026-12-02.

### rer signin --as gives a member a one-time link on a deployed seed

- `rer signin --as operator|EMAIL --environment NAME` prints one `RER_OPEN` link that signs a member in, never the owner. The member lands on `/app` past the first run, and the owner's `/setup` stays unpressed.
- The link is the Worker's own single-use, 15-minute email-link token, keyed with the kept `SESSION_SECRET`, so already-released operator-auth seeds redeem it unchanged. rer reads `/auth/confirm` first and withdraws the link if it is refused.
- `--as operator` adds `operator@rer.invalid` as a member. It shows in the team list, and an audit line names rer.
- It refuses, with one line, an unclaimed deploy, an owner, an unknown, invited or inactive person, and seeds with their own accounts.

### rer clone, and production deploy refuses untouched seed defaults

- `rer clone <seed-id> [DIR]` reads the seed catalogue (runeditrun.com/data/seeds.json; `RER_CATALOGUE_URL` overrides) and clones the seed's released repository at its tag into `./<slug>`. It refuses, and removes the clone, unless the tag is the release's recorded revision. It refuses a target under a dot folder, naming the plain folder to use. It then prints the seed's set-up questions and marks the company answers.
- A production deploy refuses, before any build, while a company set-up answer still holds the seed's default. That is a name field (APP_NAME, BUSINESS_NAME and the like) left empty or equal to the seed's name, an empty time-zone field, or a `src/first-run.json` take left empty or at its default. It names each one with the `rer setup --answers` line that sets it. `--allow-seed-defaults` deploys them on purpose, and `--dry-run` reports them and goes on. Staging, `--demo`, `--site` and change commands are not refused.
- `rer dev` refuses `RER_DEMO` in `.dev.vars` or `.env`. `--demo` prints one line saying the owner fences are lifted.
- Each takes effect for a seed when its rer pin moves to this version.

## 0.2.172

Signed: Run Edit Run fleet, 2026-12-02.

### Owner-defined fields on a seed's records

- Base's `modules/custom-fields` is one door a seed adopts by declaring its record types. The owner adds a text, choice, date or number field on a Fields page. The field then appears on the create and edit forms, where it is saved in the record's own batch. It also appears on list rows, in search and per-field filters, in the CSV and JSON downloads that follow the list, and in the `rer export` / `rer import` archive.
- Archiving a field never deletes its values, and scope keeps customers apart.
- The default seed adopts it on People with **migration 0045** (`0045_custom_fields.sql`: two new tables, an index and a delete trigger; no existing row is touched). Erasing a person removes only that person's values.
- `modules/custom-fields/ADOPTING.md` is the recipe, and the consumer AGENTS.md "Make it fit" section points to it.

### An owner gets the invite link when the invite email cannot reach the invitee

- When an owner's invite cannot be mailed (no provider, a refusal, or the Business relay that mails only the owner), the owner alone is handed the same single-use, 7-day invite link, with a Copy button and a plain sentence. The link is never logged.
- Admins, the roster push and the agent door still revoke the invite and answer that mail is unavailable.
- An owner's Re-invite of a restored member on the relay also hands the link.

## 0.2.171

Signed: Run Edit Run fleet, 2026-12-02.

### One branding source reaches sign-in, mail and the Lobby

- `src/branding.json` (name, primaryColor and a new `wording` block with `lobby`, `signIn` and `mail`) is the one source that Base's shell, sign-in, mail and Lobby read.
- The Lobby's wordmark, title and lines show the installation's name, not the seed's. The seed's name stays only in "Powered by". `wording.lobby` replaces the Lobby's signed-out line.
- The installation's colour (setup's, `primaryColor`) sets `--rer-accent` and the buttons on sign-in, the frames and the Lobby, above a theme's own `--rer-accent`.
- `wording.signIn` sits under the sign-in heading, and `wording.mail` closes sign-in and invitation mail. Each is one line of at most 280 characters.
- `edition-authoring/brand-literals.mjs` lists, for each seed, the name and default-colour literals it still hard-codes, each theme that sets the accent or colours Base's buttons, and a missing wording block. Lock, refresh-base and `rer refresh-base` print it as a report, and it never fails seed CI.

### rer dev says why a dev start failed

- When the checkout's dev launcher exits, rer names the exit code or signal and prints the launcher's last 40 lines of stderr, with secrets redacted.
- A managed dev start reports the startup phase it reached and the last readiness probe status when it fails. Its calls get the same 60 s child timeout as the verify helper.

## 0.2.170

Signed: Run Edit Run fleet, 2026-12-02.

### Restored staff need a new invite

- After `rer import`, every restored operator except one owner (the active claim holder, else the first active owner) is held as needing a new invite. No sign-in link is mailed to them, Reactivate refuses, and the members page offers Re-invite. Re-invite sends the normal invite, and accepting it re-links the same operator id and role. Before, a member restored from another installation stayed active and could sign in without an invite.
- `rer import` says how many people need a new invite, or that the archive holds no sign-in identities.

### Seed guides tell an outside agent the true path

- The seed README template leads with install, setup and dev in a checkout. Every command is `npx -y --cache .rer-home/npm @runeditrun/rer@PIN VERB`, with PIN taken from package.json, and prose names no rer, Node or pnpm versions.
- `node foundation/seed-agents.mjs [--write] SEED` regenerates Base's sections of a seed's AGENTS.md under the seed's own name, repository and domain, and keeps the seed's own sections.
- The first run names the Playwright Chromium install, and rer takes Playwright only from the checkout's own node_modules (before, `NODE_PATH` or a folder above could win with another Chromium build).
- The `.gitignore` templates ignore `exports/`, `*.rer` and `.rer-home/`.

## 0.2.169

Signed: Run Edit Run fleet, 2026-12-01.

### rer dev --as signs an invited member in, and the sign-in link prints once

- `rer dev --as EMAIL` on a running checkout signs that invited member in and prints one `RER_OPEN` line, also on released seeds whose vendored dev layer predates links bound to one account: rer reads the entry page and gives those the key link with `as=`, and says so. Before, those seeds waited 60 s and failed.
- `--login` is gone from rer and every guide and template; `rer outbox`'s refusal and Base's guides name `rer dev --as`.
- The sign-in link prints only on the `RER_OPEN` line in dev, launcher, preview, demo and detached output, and the summary says to open the `RER_OPEN` link below.

### rer dev --stop always answers, and a waiting launch says what it waits for

- `rer dev --stop` no longer prints `Local lifecycle failed (SyntaxError)`. A zombie container process made the server's cleanup throw and skip the lock release, registry removal and stop reply; every step now runs, and the stop answers with one plain line and exits 0. A zombie lock holder counts as gone, and a command that takes over a dead holder's lock says so in one line.
- A launch waiting for a job slot prints one line naming the job it waits behind (seed and verb, checkout, age). RUN-LOCALLY and SEED-COMMAND-CONTRACT no longer say dev never queues or promise three slots.

### rer setup takes a private answers file anywhere and leaves branding alone when nothing changed

- `rer setup --answers` takes an absolute file you own with mode 0600 from anywhere. A wider mode is refused with the exact `chmod 600`, a symlink is still refused, and a relative path with `..` is told the absolute path to pass. `rer setup --help` states the rule. Headless setup names each missing key with a usable value, and says `--owner-email` sets `OWNER_EMAIL`.
- Setup leaves `src/branding.json` byte-identical when no value changed, keeps keys it does not own and the file's layout, and a rerun no longer brings back a cached name over a committed one.
- The run-site build's refusal names the `{deployment}` placeholder, the purpose field in `src/identity.ts`, an example and the purpose it read.

## 0.2.168

Signed: Run Edit Run fleet, 2026-12-01.

### One re-lock takes new files and refreshes every digest

- `node scripts/edition-authoring/cli.mjs lock` (a seed's `pnpm run source:lock`) now takes new files Git does not ignore without a `git add` first, rewrites every stale `path` + `sha256`/`digest` in `rer-project.json` (a setup-manifest edit included), writes `sources.lock.json`, and prints what it changed and what to commit. An agent that added a file or edited `rer-setup.json` used to pass locally and fail CI's source check (cloud walk row 13).
- `check` names the files that differ and the re-lock command. The seed AGENTS templates and the seed command contract name the one command.

## 0.2.167

Signed: Run Edit Run fleet, 2026-12-01.

### rer business run says it is waiting, and says when a signal stopped it

- While the grant exchange runs, `rer business run` prints `Waiting for Business to issue the Cloudflare key (up to 30 s)…` (or GitHub's), and gives up after 30 seconds. An agent saw nothing during the wait and killed the run (bz).
- When a signal stops the run before the credential arrives, it prints `Stopped by SIGTERM before the credential arrived; nothing ran; the lease was cleaned up.` instead of a refusal line. A real refusal keeps its own line, and the exit status is unchanged.

## 0.2.166

Signed: Run Edit Run fleet, 2026-12-01.

### rer deploy ends one way per outcome when the Keychain does not answer

- Under load, `rer deploy` printed a Keychain timeout, exited 1 and then printed an ok JSON, so an agent deployed again (bz walk). The device credential is read before anything is built or uploaded. If the Worker holds no relay sender, rer now refuses (exit 4), names the credential store, says nothing was built or uploaded and what to do, and prints no ok result. If the Worker already holds its sender, the deploy goes on with that sender, prints one Warning line and exits 0 once live.
- `security` and `secret-tool` get 90 seconds (was 30); `RER_KEYCHAIN_TIMEOUT_SECONDS` (1-3600) overrides.

### rer's commands run pnpm and node on the Node rer runs on

- A seed's test helper that drives `@runeditrun/rer/commands` from the workspace's own Node spawned `pnpm` and `node` by name from PATH: no pnpm on a fresh Mac (`spawn pnpm ENOENT`), or a system Node ahead of the workspace's one. rer now runs the checkout's verified pinned pnpm from rer's home on `RER_NODE_BINARY` or the Node rer runs on, even outside a rer command, and the killed package manager diagnosis names that same pnpm.

## 0.2.165

Signed: Run Edit Run fleet, 2026-12-01.

### Front door pages print the rer command this run has

- The front door's index, no-sites and unknown-site pages told everyone to run `~/.local/bin/rer door add PATH`, `door status --links`, `door start` and `dev`, a path an agent running rer through npx does not have; an outside agent copied the dead command (bz walk f). The pages now print the command rer was run with: the pinned `npx -y --cache .rer-home/npm @runeditrun/rer@<version>` form under npx, the installed launcher otherwise. The "command not found" help line shows only for the installed launcher.

## 0.2.164

Signed: Run Edit Run fleet, 2026-12-01.

### Set-up, deploy and verify no longer need `/bin/ps`

- In Codex's workspace-write sandbox `/bin/ps` is refused, and `rer verify` stopped with `command_failed` and `Operation not permitted: /bin/ps` before any check ran (bz 2610; an outside agent's set-up stopped the same way with "Could not read process identities"). rer now keeps custody of its own processes without `ps`: checkout and deploy locks and queue owners record their own start and prove liveness through the kernel and the queue's private socket, and a `ps` that cannot answer means "unknown", which keeps a lease or lock held rather than failing or freeing it. Under a profile that denies `/bin/ps`, `rer setup`, `rer deploy --dry-run` and `rer verify` now exit 0.

### The `.rer-home` refusal names what is in the way

- When `.rer-home` holds files rer did not put there, the refusal now names them (up to five, then "and N more") and says that moving just those out, or setting a new `RER_HOME`, fixes it.

## 0.2.163

Signed: Run Edit Run fleet, 2026-12-01.

### One rer version per session, never one npm cannot install yet

- For minutes after each publish, `npx @runeditrun/rer@latest` failed with `ETARGET No matching version found for @runeditrun/rer@<new>` while `npm view` already named it (0.2.160, an outside agent's walk). npx re-reads the short package document that resolves `latest` on every run, then installs from the full document, which npm keeps in its own cache for up to 300 s; a cache that had fetched it in the five minutes before a publish could not install the new version. The new tarball itself has also answered 404 for minutes (0.2.156, 0.2.157). One rule now names the version to use: the newest npm has listed for at least 10 minutes, no newer than `latest`. `rer update`, its notice and `install.sh` install that version (`--version X` and `RER_VERSION=X` still pin X).
- Every next command rer prints when run through npx names the running launcher pinned (`npx -y --cache .rer-home/npm @runeditrun/rer@<its version> …`), not `@latest`, so a session stays on the version it started with; a checkout's own pinned rer prints the launcher's version too.
- Base's AGENTS, README, RUN-LOCALLY, OPERATIONS and SEED-COMMAND-CONTRACT pages (Base, the default seed, the seed export and the foundation template) run rer as `npx -y --cache .rer-home/npm @runeditrun/rer@VERSION`, one `VERSION` per session, printed by `npm view @runeditrun/rer time dist-tags --json` piped into the one-line picker they give.

## 0.2.162

Signed: Run Edit Run fleet, 2026-12-01.

### One mail helper for seed deploy hooks

- `@runeditrun/rer/mail` exports `hostedMailSettings(env)`: a seed's hosted deploy hook takes its mail (rer managed mail, Resend, SendGrid, Cloudflare or none) from the environment through Base, instead of keeping its own provider list. Chest 0.2.3's hook refused `MAIL_PROVIDER=rer` before deploying though its sender sends through the relay. A sender that is no real address is refused naming the rule it broke; the key never appears in a message.

### MAIL_FROM refusals say which of three things is wrong

- `rer deploy` told every MAIL_FROM fault with one line ("invalid or a placeholder sender") and a dry-run command, even on a real deploy. It now tells three apart and ends each with the command to run next (your own `--env-file`, `--environment` and `--cwd` included). (a) No sender: `MAIL_FROM is not set or is empty`, with where to set it and the shape of a valid one. (b) The `--env-file` did not parse: the file and line (`deploy.env:3 is not a NAME=VALUE line`, or `sets MAIL_FROM again (first set on line 1)`); the line's text is never printed. (c) A value that parsed: where it came from, the rule it broke (not an address, a domain reserved for examples and tests, or a placeholder name) and a valid shape; a value that is no address is not echoed.
- An `--env-file` value in single quotes (`MAIL_FROM='apps@mail.example.org'`, as a shell file writes it) is now the value inside the quotes, as one in double quotes already was. Before, the quotes stayed part of the value and a valid sender was refused as invalid: an agent's own file failed its first deploy at +10 min in a stranger walk and the agent rewrote the file to get past it.

### Seed template title

- A new seed's browser title is the name `rer setup` writes to `src/branding.json`, not the literal "Foundation".

## 0.2.161

Signed: Run Edit Run fleet, 2026-12-01.

### One pnpm store, one way to run pnpm, and a named kill

- Every pnpm rer runs in a checkout links from one store: the store its `node_modules` is already linked from, whoever linked it; else the caller's `npm_config_store_dir` or rer's home; else pnpm's own store when it can be written; else the checkout's ignored `.seed/pnpm-store`. Before, `rer install` ran pnpm with `CI=true` and its own store, so pnpm silently emptied a `node_modules` an agent had linked from its workspace store and relinked it from `~/Library/pnpm/store`; the agent's next pin update (`pnpm add --store-dir …`) then stopped with `ERR_PNPM_UNEXPECTED_STORE` (Coffer 0.1.2 and Evidence 0.1.0 in an outside agent's walk).
- `rer pnpm ARGS` runs any pnpm command in a checkout with the pnpm and Node it pins and that same store, never Corepack's pnpm. A pin update is `rer pnpm add -D -E @runeditrun/rer@VERSION`; `rer install` says so when it finishes. pnpm's own `--dir DIR` (or `-C DIR`) names the checkout, so sibling checkouts can be driven from the folder above them. Before, a bare `pnpm --dir .rer/gauge add …` run there went through Corepack, which ignores `--dir`, fetched the latest pnpm (12.x) instead of the seed's 10.12.4 pin and could not launch it (`Cannot find module …/corepack/v1/pnpm/12.25.1/bin/pnpm.cjs`, Gauge 0.1.2 and Blotter 0.1.1). Two such commands at once now share one locked fetch of the pinned pnpm.
- Sibling checkouts whose first rer commands start at the same moment with a new rer home no longer refuse it: one could read the other's half-written `.gitignore` as files rer did not put there and stop with exit 2 (2 of 80 starts in a 4-way stampede; now 0 of 160).
- rer no longer tells anyone to fetch Node with `npm exec --yes --package=node@VERSION`: sibling checkouts running it at once share npm's transient `_npx` folder, and one failed with `ENOENT` on its `package.json` (Balm 0.2.1). With `RER_NODE_AUTO=0` or a failed fetch, the message now says to run the command again (one locked fetch that every checkout shares) or to put that Node on PATH.
- When a package manager rer runs is killed by a signal (an install, `rer pnpm`, the pnpm version check), rer names the package manager's path, the Node running it and whether that Node starts at all, the signal and how long it ran; says whether it looks like a sandbox or supervisor kill (exit 137 with no out-of-memory text while memory pressure is normal) or host memory pressure; and gives the one command to try next. Before, a `pnpm add` under a downloaded Node ended with only `Killed: 9` (exit 137).

## 0.2.160

Signed: Run Edit Run fleet, 2026-12-01.

### Magic links

- A sign-in link is created only for the exact address and operator version it was authorized for, so a link issued while the owner changes their email (which revokes earlier links) can never reach the former mailbox, and mail goes out only when the link was stored. The email-link limiter charges the caller's source before it counts the submitted address or token, so a refused source leaves no row behind, and `OperatorAuth.expireLimits()` lets a seed's scheduled job delete counters from finished windows. Found in Oncall 0.5.47's security review.

### A first deploy's readiness wait

- The 90-second readiness wait starts once a first deploy's route is on and its schedules are applied and read back, not when the upload ends: Coffer's workers.dev route took 26.5 s to turn on and the deploy then timed out while `/health` already answered 200. A readiness timeout says which of the route, the schedules or `/health` was not ready.

### Seed instructions

- A seed's AGENTS, README, RUN-LOCALLY and OPERATIONS pages run rer as `npx -y --cache .rer-home/npm @runeditrun/rer@latest`, never a global install plus a `PATH` export; a global install stays one optional line for a person.

### Scheduled jobs

- `rer deploy` runs its own deploy kit when a seed's adapter declares the built-in owner deploy, even with an older rer in the seed's lockfile. Lodge and Coaster had uploaded Workers with empty schedules because their adapters loaded the 0.2.134 kit. `deploy.json` crons take precedence, followed by the build's Wrangler config and then the source config. Redeploying restores missing triggers even when the Worker code is unchanged. Rer reads the schedules back and fails if they differ from the declaration. A seed’s own wrapper runs with its pin. The routed built-in keeps the mail behavior of the seed's own pin: it asks the connected Business for a day-one sender (or deploys with mail off) when the installed rer is 0.2.138 or later, and never below, where the pin had no such request.

## 0.2.159

Signed: Run Edit Run fleet, 2026-12-01.

### A long temp folder

- Every unix socket rer makes (the job-queue policy socket, job identity and supervisor sockets, a dev server's control socket) now fits the platform's path limit (104 bytes on macOS, 108 on Linux), falling back to `/tmp` when the temp folder's path is too long. Under a long `TMPDIR` (a Codex sandbox, a nested temp folder) `rer build` and `rer deploy --remove` had stopped with `ENOENT chmod <TMPDIR>/rer-policy-<id>.sock`.

## 0.2.158

Signed: Run Edit Run fleet, 2026-12-01.

### Node that is already on this computer

- Before downloading a checkout's pinned Node, rer reuses an exact copy it can trust: another rer home's verified copy (`~/.rer`, or a sibling or nearby seed's `.rer-home`, since Codex's sandbox gives each seed its own), held to the same checks as its own cache, or the `node@<pin>` npm exec left in npm's cache. The selection line names where the Node came from. In a Codex workspace Easel's `rer build` stopped after 13 minutes with "could not be acquired within 60 seconds" while that Node sat in npm's cache.
- A failed Node or pnpm download names its cause in one line: DNS (host or proxy), the proxy refusing the connection or tunnel, TLS, the HTTP status, a stall, or a full disk. A proxy is named by scheme, host and port only. A download that is still moving is no longer cut at 60 seconds: it stops after 60 seconds with nothing arriving, and 900 seconds bound the whole acquisition.

### A new seed shows where the Business relay goes

- The seed template's `deploy.json` (`foundation/template`, what a new seed starts from) declares `MAIL_RELAY_URL` beside `MAIL_PROVIDER`, `MAIL_FROM` and `MAIL_API_KEY`, and lists `MAIL_FROM` and `MAIL_RELAY_URL` as public settings. `MAIL_FROM` stays a provider default: the starter ships none, and a Business grant's relay sender binds it. Before, an agent reading the declaration found no relay URL and stopped to repair the configuration before its first deploy (Easel 0.2.2, Gauge 0.1.2 and Inkwell 0.1.1 in bz walks e and f), and rer before 0.2.153 never asked the Business for a sender for a seed declared this way.

## 0.2.157

Signed: Run Edit Run fleet, 2026-12-01.

### Owner claim page

- The owner-claim confirmation page, served before any claim is verified, no longer shows the configured owner's sign-in address to whoever opens it while the setup token lives: the field starts empty and is filled from the claim the opener hands the window. The public `/rer-business.css` reads only the settings revision and the brand colour, not the whole settings snapshot.

### Commands rer prints can be run as printed

- Every follow-up command rer prints (sign-in, deploy owner name, deploy and dry-run recovery, the mail relay refusal, `business next`, usage and help) names the launcher it was run with: `npx -y --cache <folder>/npm @runeditrun/rer@latest` with the npm cache relative to the working folder when rer came from npx, else the installed `rer`, instead of `~/.local/bin/rer`, which an agent working from npx does not have.

### Deploy checks the sign-in page

- After `/health`, `rer deploy` opens the deployed app's browser entry pages (the declared sign-in and app paths, `/signin` and `/app` by default, else `/`) on the deployment's own origin. A page that answers 5xx fails the deploy (exit 1) with its URL and status, instead of a deploy reported healthy whose sign-in page answers 500. Dry runs stay offline.

### Cloudflare route writes that lose their answer

- When enabling workers.dev, a custom domain or a Worker trigger times out, rer reads the route back and checks `/health` before deciding: a write that landed succeeds; a route that is still absent exits 1 naming the hostname, the request and the elapsed time.

### Job start on a busy machine

- A job supervisor that takes more than 10 seconds to become ready no longer fails the command (`Job supervisor did not become ready`, exit 64): each start phase gets 10 seconds to progress, 60 in all. A start that fails names its phase, elapsed time, exit code or signal, the supervisor's stderr tail and the socket error.
- Cancelling a command (Ctrl-C, SIGTERM) no longer leaves behind a process that ignores SIGTERM. The job supervisor killed its group, the nested rer included, one second after a stop, while that rer was still giving its own command group two seconds to stop; whatever in that group ignored SIGTERM kept running. The supervisor now kills its group only once its command has exited (at most 30 seconds).

### Setup

- `seed.json` may declare `regionalSetup`: the address countries, currencies and jurisdiction-specific tax support a seed has, shown by `rer describe` before install. The setup guide asks for country, address region, currency and tax separately where they apply.
- A setup manifest may declare the installer's owner name (`displayName`) as a text field; Nectar's and Platter's walk manifests stopped with exit 2 at that field and now pass.

### Sign-in failures say why

- `rer signin` that fails no longer stops at `signin-failed`: it names the Cloudflare call, its HTTP status and Cloudflare's error code and message, or says no Cloudflare answer came and gives the local error's code and first line (redacted, without links). An agent's proof sign-in with `rer signin` leaves the owner's mailed link valid.

### Deploy refusals name what they refused

- `rer deploy` (and `--dry-run`) no longer stops at "prepare deploy" with a bare `invalid-public-variable`. The line names the variable (`invalid-public-variable (var:MAIL_FROM)`) and the next line says which rule it broke and where it is declared: its name is not an identifier; it is declared twice, with the file and key of both (`deploy.json vars.OWNER_NOTE` and `deploy.json secrets (binding OWNER_NOTE)`) and the `publicSettings` edit that makes the var the default a supplied value replaces; rer binds that name itself; or its value is not text. A value is never printed. The plan's other entry refusals (`duplicate-or-invalid-binding`, `invalid-resource-name`, `duplicate-resource-name`, the secret, service, queue, Durable Object and cron checks) name the entry they refused the same way, with its `deploy.json` key when the file lists it.
- A seed that lists one of Base's public mail inputs (`MAIL_PROVIDER`, `MAIL_FROM`, `MAIL_RELAY_URL`, `TEXT_RELAY_URL`) as an optional `deploy.json` secret and keeps its shipped default in `vars` deploys it as the switchable public setting rer already makes of it when unlisted: a supplied value wins and the default binds otherwise. Before, the var and the secret of one name could not both bind and the deploy was refused: Easel 0.2.2's second dry run in a stranger walk failed at +28.85 min after the agent listed `MAIL_FROM` as an optional secret for the Business relay's sender without adding it to `publicSettings`.

### Business call arguments from a file

- `rer business call TOOL --args-file PATH` reads the tool's arguments (a JSON object) from a file, and `--args-file -` from stdin, so sign-in data and other secrets never sit on a command line or in shell history (it works on the agent verbs too). A file that group or others can read is refused with the `chmod 600 'PATH'` to run, and nothing from it is printed. A missing file, bad JSON, a non-object, `--args` given together with `--args-file`, and a key given both as a flag and in the file are each refused with a one-line usage error (exit 2).

### Business call flags

- `rer business call` and the agent verbs take `--grant_id X` and `--grant_id=X` as the same flag as `--grant-id`, so an agent that copies a field name from a tool's schema is no longer refused with `Unknown flag`. A name that is neither spelling (`--Grant_Id`) is still refused, and the refusal names the kebab-case flag to use.

## 0.2.156

Signed: Run Edit Run fleet, 2026-12-01.

### Local operation handoff

- If a checkout is finishing an install, build or other local operation, the next rer command names the operation, checkout and start time, then waits up to five minutes for the lock before proceeding. A running dev or preview server is reported immediately with its stop command. A lock left by a dead process is recovered automatically.

### Secret defaults

- A required `deploy.json` secret may declare `"default"`, a public neutral value such as `"[]"`. When the Worker holds none and the inputs supply none, `rer deploy` writes the default as the Worker secret and says so in one line (`Secret ALERT_DESTINATIONS: the Worker holds none and none was supplied, so rer set the deploy declaration's default "[]"`), instead of stopping with "Deploy needs ALERT_DESTINATIONS ... Nothing was uploaded". A supplied value still wins and is never printed, a later deploy keeps what the Worker holds, and `--set-secret NAME` replaces it. A secret without a default still stops; `default` cannot be combined with `optional`. `rer verify`'s hosted check binds the default when no `verifyStandIn` is given. A declaration using `default` needs rer 0.2.156 or later: earlier rer refuses it as `invalid-owner-declaration`.

### Process tracking in an agent sandbox

- `rer install`, `rer build`, `rer setup` and `rer dev` run inside an agent sandbox that refuses the computer's process table (Codex workspace-write on macOS, with or without network). Before, they stopped with `Could not read process identities.` before starting anything, and the agent asked the owner to run them outside the sandbox (Auth, Linen, Chest, Crank, Nook, Pantry, Platter, Easel, Nectar, Stall, Mango, Barrow, Lanyard, Willow, Lodge, Beam, Coaster, Uptime). rer no longer lists the computer's processes around its commands: each command runs as the leader of its own process group, rer stops it through that group (SIGTERM, a grace, then SIGKILL), and `rer dev` finds the application's listeners through the same group. Where rer checks another rer process (job slots, launch claims, the local operation lock) and the host refuses `ps`, it checks by PID and says so in one line: `rer: this computer does not let rer list processes ...`. A sandbox that refuses the ephemeral port range read gets the macOS default range, also with one line.

### A busy machine

- A slow process listing no longer fails the command around it. Every rer command lists the computer's processes before it starts anything and again after each step, to account for the processes it starts. On a busy Mac a listing that took over 30 seconds ended the command: Spool 0.7.44's `rer deploy` stopped right after `Heavy job admitted` with `Process inspection deadline expired.` and `Unexpected failure` (exit 1), nothing sent to Cloudflare, and the same command passed when run again. Now a listing that runs out of time is looked at again, each time with twice the time, with a `RER_PROCESS_INSPECTION_SLOW` warning, and the deploy, setup, dev or import goes on. A read that runs out of time is never taken as "no such process": it grants no ownership and signals nothing. Only a listing that answers nothing for 10 minutes ends the command, as a refusal (exit 4) that says to wait for the load to fall or end a stuck `ps`.
- `rer dev` keeps a running server's record when it cannot read that server's process (a `ps` that fails under load), instead of dropping the record as stale, so a healthy server is not forgotten or started a second time.
### All of rer in the working folder

- rer keeps everything it keeps on this computer in one folder, its home: `RER_HOME` when set; else the nearest `.rer-home` rer made at or above the current folder; else, inside Codex's sandbox (`CODEX_SANDBOX`), `.rer-home` in the current folder; else `~/.rer` as before. With a folder home, its Node and pnpm runtimes, Business state and device credential (an owner-only file, never the Keychain), server registry, job queue, front door, companion, npm cache and the XDG folders it hands wrangler, pnpm and Corepack all stay inside it; it is created 0700 with a `.gitignore` of `*`, and a folder rer did not make that already holds anything (a repository, its own `.gitignore`) is refused with exit 2 rather than left for git to commit the credential. So in Codex's default sandbox with network allowed, `npx -y --cache .rer-home/npm @runeditrun/rer …` runs connect through deploy with no setting in front and nothing written outside the folder. Each folder variable (`RER_BUSINESS_STATE_DIR`, `RER_SERVERS_DIR`, `XDG_*_HOME`, …) still overrides its own folder. `install.sh` honours `RER_HOME`.
- Sibling checkouts under one home share one download per Node or pnpm pin: the others wait on it (one line says so) instead of each racing the 60-second limit, which now starts only once a command holds the download. A timed-out download names its address, host and seconds; a freshly verified Node gets 15 s, not 1.5 s, to report its version on a busy machine.
- A second rer command on a checkout whose state another rer command holds now says which: `rer build (PID n, started …, 12 s ago, in <checkout>)`. One that ends by itself (build, setup, deploy, a dry run) is waited on for up to 20 minutes, with a line every 30 s saying what it waits on, instead of exiting 4; a running `rer dev` or `rer preview` is refused with its own stop command. A holder rer did not start is named as such.
- The job queue's per-command policy socket lives in rer's `jobs/` folder (inside the working folder with a folder home; the temp folder only where that path is too long for a socket) and is removed when its command exits, instead of `/tmp/rer-policy-<id>.sock` files that a killed command left behind.
- Each private folder rer makes in a checkout's `.rer/` (`local/`, `deploy/`, `demo/`) carries a `.gitignore` of `*`, so a seed's own ignore rules no longer decide whether deploy env files show as untracked. Base's template ignores `.rer-home/`.

### Relay sign-in mail on a seed's first deploy

- `rer deploy` (and `--dry-run`) takes the `MAIL_FROM` the environment, an `--env-file` or a Business's `mail.sender` gives over a sender the release ships in its Wrangler `vars`, the same way it already did over `deploy.json` and the packaging: rer's own deploy uploads from `deploy.json`, so the Wrangler value is a default there, and rer names what it replaced in one line. Before, Auth 0.1.3 and Easel 0.2.2 refused a Business relay's sender with `Conflicting MAIL_FROM senders` (exit 4) on their first deploy. A seed's native uploader (its own deploy hook) still binds its Wrangler `vars`, so a different given sender is still refused there, and a `MAIL_FROM` the deployed Worker already holds is still kept until `--set-secret MAIL_FROM`.
- The dry run judges production sign-in mail on the mail inputs the deploy binds (`MAIL_RELAY_URL` included), so a relay answer no longer lists `MAIL_RELAY_URL` as still needed on a seed whose `deploy.json` does not list it.
- Base's foundation template sends `MAIL_PROVIDER=rer` mail to `MAIL_RELAY_URL`; before, a seed built on it bound the relay and then failed every send with `rer_relay_url_required`.

### First start on a busy computer

- A first `rer dev` that runs past the time its progress lines allowed no longer repeats "Allow up to 10 minutes". From then on each line names the step, the time on it and in all, says the launch is still running (a failure or stop is printed), shows the launch log and how long since it changed, and says when to call it stuck and how to restart. No new deadline: the launch keeps going, and `RER_READY` is unchanged.

### Helper ports

- A seed's start hook gets `context.helperPort()` when the person gave rer the port (`rer dev --port N` or `RER_DEV_PORT_FROM`): the next free port above the app's, so a helper such as Uptime's practice target stays in that range (it took 57516 under `rer dev --port 8730`). With no port given it is undefined and the seed keeps its own default.

### Smaller fixes

- `rer business connect --timeout` (and Ctrl-C, SIGTERM) stops only between polls: a poll already sent runs to its answer, so an approval that lands after the deadline is stored and connect exits 0, instead of the server consuming it while rer dropped it and the owner had to approve twice.
- rer fetches a checkout's pinned pnpm into its own cache and runs it on the checkout's pinned Node through the configured npm registry and proxy, never the host's Corepack (which fetched pnpm/latest and died behind a proxy on Node 26).
- `rer dev` names the missing Wrangler entry path at startup, and resolves dev Workers in a checkout nested under a folder rer keeps state in.
- A seed adapter that fails to load is reported with its redacted error instead of a bare failure.

## 0.2.155

Signed: Run Edit Run fleet, 2026-12-01.

### Business connect in an agent sandbox

- `rer business connect`, `call`, `next`, `run`, `status` and `disconnect` no longer need the macOS Keychain. With `RER_BUSINESS_STATE_DIR` set (the Connect prompt sets it), the device credential is an atomic 0600 file in that folder's 0700 `credentials/` folder and the Keychain is never touched. Before, Codex's sandbox refused the Keychain and connect exited 1 before issuing a code. With no folder named and a Keychain or Secret Service that refuses or is unreachable, the credential goes to `~/.rer/business/credentials` with one line on stderr; a credential already in the Keychain still reads.
- When the Business server cannot be reached (no DNS, connection refused, a sandbox blocking the network), every `rer business` command exits 69 with one line naming the origin, the usual cause (an agent's sandbox blocking the network) and what to allow.
## 0.2.154

Signed: Run Edit Run fleet, 2026-12-01.

### A first deploy, whole, in one run

- A seed's own deploy hook that builds the kit's Cloudflare client itself (Cradle) now gets the same allowance for pending migrations as rer's own deploy. Before, a first deploy of Cradle's 118 migrations stopped at `provider-request-budget` (`PUT /workers/scripts/cradle-production`) and had to be run again.
- After a hook deploy, rer sets each optional secret its deploy declaration names and the environment or `--env-file` gives, which the hook did not send and rer has not retired, in one new Worker version, and says so by name. Before, a secret added to `deploy-owner.json` while Cradle's hook uploads from `deploy.json` was missing on the Worker after `deploy: complete` until `rer deploy --set-secret NAME`. Mail credentials (they follow the provider the hook chose) and installation keys stay the hook's.
- `rer deploy --dry-run` prints `Worker: <name>` first, before any input check or hook, so an agent can ask `mail.sender` for the Worker's address before the mail settings are in. The plan block that follows no longer repeats it.
- The names a Business's `mail.sender` hands every tool (`MAIL_PROVIDER`, `MAIL_FROM`, `MAIL_RELAY_URL`, `MAIL_API_KEY`, `TEXT_RELAY_URL`, `MAIL_SUBSCRIBE_SITE_KEY`) no longer draw the "Undeclared --env-file settings" notice when a seed does not declare them: an agent writes the answer as given. Their values stay redacted.
- Base's mail module ships `index.d.mts`: a seed types `createMailSender(...).send()` with every field it accepts, `messageKey` included, and needs no declaration of its own.

### Owner name on a first deploy

- When the installer needs a hosted owner name and none is given or saved, a connected `rer deploy` uses the owner name of the Business paired to this computer and says so once (`owner name from your Business: <name>`). Before, a first `rer deploy --non-interactive` from an agent stopped with exit 3, `Deploy needs your owner name`. The owner claim and the relay sender share one Business read; a Business name the hosted bootstrap cannot accept is refused before any upload, and a Business that does not answer names `--owner-name` and uploads nothing. Dry runs stay offline.
### Sign-in mail

- `rer signin --mail` asks a deployed tool, through its own sign-in door, for the owner's sign-in mail and prints the tool's status and its own words; it exits 1 when the tool refuses. It reads the tool's address from the checkout's deployment record and the owner's address as the deploy does, needs no Cloudflare credentials, and sends the JSON request with the `Origin` and `Sec-Fetch-Site` headers the tool's page sends. Seeds on Base's `/auth/magic-link` need nothing; a seed with another door names it with the adapter option `signInMailPath` (HappyToHelp: `/api/identity/magic-link`).
- When a tool cannot send a sign-in link, its answer to the person stays the same (`mail_unavailable`), but the Worker log now records why: a throw from the app's mail sender, a refused result or a missing sender, with the error class or status and code, never the address, the link or a provider's words. Before, Mango 0.5.1's relay sign-in failed with nothing in the log.

### Setup and deploy inputs

- An answers file (or any input file) given outside the seed checkout is refused with the path rer resolved, a line saying the file must sit inside the checkout and be given relative to it, and an example (`.rer/setup-answers.json`). An absolute path that resolves inside the checkout is now accepted. Before, an outside agent got `Missing input file` or `Path must be a contained checkout path without traversal` and nothing about where to put it.
- `rer check` reads a deploy template's whole-value `"__MAIL_FROM__"` as a slot, as `rer deploy` has since 0.2.153, so a seed whose template keeps it beside a literal sender passes both. A different literal sender still refuses everywhere.

### Business calls

- `rer business call TOOL --app lamp` sends `app` to a tool that declares `app` (such as `installation.status`). Before, `--app` always became `installation_id`, and the Business answered 403. A tool that declares `installation_id` and not `app` still gets `installation_id`.

### Seed templates

- A seed's `AGENTS.md` "Launch for review" block covers launching, running and reviewing the app as it is; setting a seed up for a company now points the agent to github.com/runeditrun/agent-harness, where asking the owner for the company's details is right. Before, "set up this seed for my company" read as a review launch and the agent left the company name to the owner.
- Shell lines in the release and agreement-signing module docs brace `${VAR}` before `:` so they also run in zsh, the default shell of Claude Code on a Mac.

## 0.2.153

Signed: Run Edit Run fleet, 2026-12-01.

### Mail settings as given

- A seed with mail (its `deploy.json` names `MAIL_PROVIDER`) takes `MAIL_PROVIDER`, `MAIL_FROM`, `MAIL_RELAY_URL`, `TEXT_RELAY_URL`, `MAIL_SUBSCRIBE_SITE_KEY` and `MAIL_API_KEY` from the environment or an owned 0600 `--env-file` as given, over the defaults the checkout ships, whether or not `deploy.json` lists them. An outside agent deploys a released seed with `mail.sender`'s answer in an env file and edits nothing. Before, Terrace 0.1.6, Bifocal 0.1.4/0.1.5, Nook 0.6.0 and about 17 other released seeds were refused for a missing `MAIL_RELAY_URL` (or went live without one on older pins, so sign-in answered `mail_unavailable`), `TEXT_RELAY_URL` was dropped as undeclared, and Dial's and Nook's `MAIL_API_KEY` was read only from `SENDGRID_API_KEY`. A name the owner does not give binds the shipped default as before, and unlisted names left unset are not reported.
- A connected `rer deploy` now gets Run Edit Run's relay sender for every seed with mail, not only seeds whose `deploy.json` lists all four relay settings.
- The `MAIL_FROM` the owner gives wins over `deploy.json`'s `vars.MAIL_FROM` and the packaging's default, a company's earlier edit included, and rer says so in one line. Before, Bifocal's 0.1.4 -> 0.1.5 merge was refused with `Conflicting MAIL_FROM senders`. A Wrangler sender, which a native uploader binds, still has to agree.
- A plain deploy keeps the mail secrets a Worker holds. Given mail settings beside held ones (an own provider or `MAIL_PROVIDER=none` held, the relay's answer given) are refused before the build with the one `--set-secret` change that sets them whole; given settings the Worker already holds are kept with one line naming that change. A `--set-secret` of a sending key without `MAIL_PROVIDER` on a Worker holding `MAIL_RELAY_URL` is refused, and leaving the relay removes a held `TEXT_RELAY_URL` with `MAIL_RELAY_URL`.
- The seed templates' `OPERATIONS.md` and `AGENTS.md` say in one place where mail settings go: an owned 0600 `--env-file`, never `deploy.json`. The sign-in refusal says the same.

### Setup and deploy inputs

- `rer setup` ignores answers its installer does not declare (such as `TEXT_RELAY_URL` and `MAIL_SUBSCRIBE_SITE_KEY` from a `mail.sender` answer) and names them once, pointing at `rer deploy --env-file` (JSON warning `undeclared_setup_answer`). Before, Mango 0.5.1's set-up refused them.
- `rer deploy` reads a deploy template's whole-value `"__MAIL_FROM__"` as the slot it is, not a conflicting sender (Slate 0.4.2 with the relay's `MAIL_FROM`).

### Owner claim

- A claim session's refused `POST /auth/signout` no longer stops `rer deploy` between the claim and the setup token's removal, or turns a finished deploy into `owner-claim-failed` with two recovery commands. The claim, its record, the token's removal, dependency linking and the hosted-setup check always finish, and rer reports once which session is left and that nothing needs running again.

### Scheduled jobs

- `rer deploy` gives the Worker the Cron Triggers the seed's `wrangler.jsonc` (or `wrangler.json`, `wrangler.toml`, a deploy template) declares when its `deploy.json` names no `crons`: the same ones `rer dev` runs, named in one line before the upload. Before, 27 of 58 released seeds (Platter, Beam, Nectar, Inkwell and others whose `deploy.json` lists no `crons`) went live with no schedule, so their reminders, digests and checks never ran hosted. A `deploy.json` that names `crons` still decides; nothing in a seed changes. A seed takes it by bumping its rer pin. Workers Free allows five Cron Triggers per account, so an account holding several such seeds may need Workers Paid. A live schedule the seed does not declare is still refused (`cron-drift`), never removed; going back to an older rer after this one set the schedules needs them cleared first.

### Migrations

- `rer deploy` clears its own stale migration claim. When a D1 import provably ran none of a migration (D1 asked for the file and the upload, or anything else, failed before ingest was sent, as with `D1 import upload: no HTTP status (UND_ERR_INVALID_ARG)`; or D1 answered `status: error`, rolling the whole file back), the failing deploy removes the `applying` claim it made and says `Migration <name> did not apply: … so rer removed its claim. Run <rer deploy command> again; do not edit d1_migrations.` The next deploy runs the migration as new, including a migration with no table or column rer can check and a migration whose SQL was fixed after D1 rejected it. Before, the claim stayed: an outside agent hand-deleted it with `wrangler d1 execute` (Oncall on 0.2.131, Spool on 0.2.135), and the next deploy of such a migration was refused with a `DELETE FROM d1_migrations` command. A claim the run did not make, or an import whose outcome D1 did not report, is still refused when rer cannot prove none of it applied, and says so. No message asks anyone to edit `d1_migrations`: a claim on changed bytes names the SHA-256 to record a reviewed rewrite from.

### Release

- A rer release is published to npm's `latest` again. The release workflow runs ChargeDesk's five seeds' mail-off deploy dry run on the built tarball before the tag's publish, so `latest` moves only on a passing canary.

## 0.2.152

Signed: Run Edit Run fleet, 2026-11-30.

### Mail turned on after a mail-off install

- A seed installed with `MAIL_PROVIDER=none` turns mail on later with one `rer deploy --set-secret` of its mail settings, and the mail-off notice names the exact commands for the seed: a connected `rer deploy` for Run Edit Run's relay, `--set-secret MAIL_PROVIDER,MAIL_FROM,MAIL_RELAY_URL,MAIL_API_KEY` with a `mail.sender` answer, or `--set-secret MAIL_PROVIDER,MAIL_FROM,MAIL_API_KEY` for the company's own provider.
- A secret change that touches mail is checked whole before any provider request. Before, `--set-secret MAIL_API_KEY` with the relay settings in the env file exited 0 while the Worker kept `MAIL_PROVIDER=none`, so mail stayed off. Now a mail setting the change does not name is refused with the full list; a provider switch needs that provider's sender and key; `none` with a sending setting, and `MAIL_RELAY_URL` without `MAIL_PROVIDER=rer`, are refused; a seed with no `MAIL_RELAY_URL` secret is told it cannot take the relay and given its own provider's command.
- Leaving the relay by a secret change removes a held `MAIL_RELAY_URL`, so a later connected deploy keeps the owner's own provider. A fresh relay sender binds every relay setting, and a switch that fails after the upload names the commands that finish it.

### Deploy from an outside computer

- The D1 import upload no longer sets `Content-Length` itself; under undici 7 (loaded by wrangler and the Cloudflare Vite plugin) the doubled header failed every import with `UND_ERR_INVALID_ARG`.
- With `CLOUDFLARE_API_TOKEN` or `CLOUDFLARE_ACCOUNT_ID` in the caller's environment, `CLOUDFLARE_*` and `CF_*` entries in `--env-file` and in `.rer/deploy/<environment>.secrets.env` are refused before any Cloudflare request, naming the file and line; `rer signin` applies the same rule to `--env-file`.

### Restore

- `rer import` restores a verified archive whose name-only migration history has gaps the destination filled with later additive migrations (Cradle's retained v0.3.0 backup on its candidate: 204 tables, 43 omitted files). The recorded files are replayed in destination order against the archived schema; an unknown or duplicated name, a missing schema-defining file or a schema-invisible interior omission still refuses before staging.

### Release

- A rer release is published to npm's `next` dist-tag; `latest` moves to it after ChargeDesk's five seeds pass a mail-off deploy dry run on it.

## 0.2.151

Signed: Run Edit Run fleet, 2026-11-30.

### Local dev port

- Every port recovery rer prints names `~/.local/bin/rer dev --port N`, never `rer setup --port N`. On a seed with required setup fields the old line failed (HappyToHelp 0.4.54: `Missing or invalid active setup fields: WIDGET_ORIGIN (url), OWNER_EMAIL (email)`, exit 3). This covers the busy-port refusal, the no-free-port and bind-error messages, and the moved-port line.
- `~/.local/bin/rer dev --port N` on a set-up checkout moves it to N before it starts, as `rer setup --port N` does, keeping owner and data: `rer dev: moving this checkout from port 8787 to port 8788, keeping its owner and data`. The installed launcher runs the checkout's own `setup --port N` with the seed's local defaults (WIDGET_ORIGIN follows the origin), so it works on every pin. Before, `--port N` served one run there and kept the saved origin.
- The installed launcher checks a set-up checkout's saved port before any pin runs `dev`, including a checkout that pins an `@runeditrun/rer` package and runs that package's own launcher. A started checkout whose port another process holds is refused with the `rer dev --port N` line when it pins a version before 0.2.147 or passes `--port`. A first start still moves by itself, now on a rerun of a package-pinned checkout too. From 0.2.147, a pin moves a busy saved port for a plain `rer dev` run, as before. A failure relayed from an older pin has its `rer setup --port N` recovery rewritten to `rer dev --port N`.

## 0.2.150

Signed: Run Edit Run fleet, 2026-11-30.

### Local dev port

- A first start no longer stops when another program takes the checkout's port during setup. Before, the one-line installer chose a free port, set up the owner (minutes on a busy computer), and when another process had taken that port meanwhile, "starting the app" exited with `Port 8789 is saved for this checkout but is in use …` and never printed the owner link (Spool 0.7.42, which pins rer 0.2.135). Now the installed launcher moves a checkout that has never announced its link (no `.rer/local/dev-started` or `.rer/local/open-url`) to a free port before it starts, as `rer setup --port N` does: owner and data are kept, one line says so (`rer dev: port 8789 was taken by another process before this checkout first started; moving it to port 8790, keeping its owner and data`), and the launch goes on to print the owner link. It works for every pin, since the launcher runs the pin's own `setup --port`. A checkout that has started before, an explicit `--port`, `--door` and `--direct` keep today's answer.

## 0.2.149

Signed: Run Edit Run fleet, 2026-11-28.

### Local dev port

- The installed launcher says which busy port a plain `rer dev` left: `rer dev: port 8790 is in use, so this run serves on http://127.0.0.1:8791; the checkout keeps port 8790` (a `progress` event under `--json`). 0.2.148 relayed it only from the dispatcher's own `--detach` launcher; `~/.local/bin/rer dev` starts through the installed launcher's worker, which noted a checkout move but not a moved port. A checkout pinned to an `@runeditrun/rer` package runs that package's launcher, so it shows the line from a 0.2.149 pin.

## 0.2.148

Signed: Run Edit Run fleet, 2026-11-28.

### Local dev port

- A plain `rer dev` prints which busy port it left. 0.2.147 moved a busy default port and printed the URL it bound, but `~/.local/bin/rer dev` starts through the detached launcher, which relayed only ready, waiting and warning events, so the line `Port 8790 is in use, so this run serves on http://127.0.0.1:8791 …` stayed in the server log. The launcher now prints it, or passes the `port` event (`port`, `busyPort`, `url`) under `--json`.

## 0.2.147

Signed: Run Edit Run fleet, 2026-11-28.

### Local dev port

- `rer dev` treats a port as taken when either 127.0.0.1 or ::1 holds it. Before, a checkout on 127.0.0.1 checked only that address, so with another program on `[::1]:8790` Lamp bound `127.0.0.1:8790` and the documented `http://localhost:8790/` opened the other app. A host without an IPv6 loopback counts as free on that side. `rer setup`'s free-port search uses the same check.
- Without `--port`, a busy saved or default port moves this run to the next free port, and dev prints the URL it bound (`Port 8790 is in use, so this run serves on http://127.0.0.1:8791 …`; a `port` event with `busyPort` under `--json`). The saved origin is unchanged; `rer setup --port N` still moves the checkout for good. An explicit `--port N` that either loopback holds still refuses, naming the port and its holder. `rer preview` follows the same rule.
- A 127.0.0.1 checkout's public listener also holds its port on ::1, as a localhost checkout already did, so `localhost` cannot reach another program there.

## 0.2.146

Signed: Run Edit Run fleet, 2026-11-27.

### Cloudflare Worker deploy and sign-in mail

- `rer deploy` refuses a `MAIL_PROVIDER` that resolves blank. Before, with a provider declared in packaging plus a valid `MAIL_FROM` and `MAIL_API_KEY`, the sign-in preflight passed when `MAIL_PROVIDER`'s public default was `""` or a blank value was supplied, and deploy-kit then bound that blank value, so the Worker had no sender and sign-in mail went nowhere. A real deploy now stops with exit 4 before anything is built or uploaded, names `MAIL_PROVIDER` and the accepted values (resend, sendgrid, cloudflare or rer, and none for a seed that declares a sign-in without mail), and says where to set it. A dry run lists it under "Needed for a real deploy".
- The preflight judges the value deploy-kit binds, through deploy-kit's own per-secret rule (`secretBinding`: held, supplied, public default, or nothing), so a Worker that already holds `MAIL_PROVIDER` keeps it and its redeploy is not refused. Explicit `none`, real providers, held mail secrets, the relay sender and Auth SSO are unchanged.

## 0.2.145

Signed: Run Edit Run fleet, 2026-11-27.

### Agent door relay

- A signed decision pull moves its cursor past every relay row it scanned, including rows whose audit row no longer exists. After a rollback restore (the audit is archived, the relay table is kept) such rows remained, and once `limit` of them sat after the cursor every pull answered `decisions: []` with the same cursor and `more: true` forever. A page of them now moves the cursor, and `more` is true only while rows remain. Which Business's rows are served and the projection are unchanged. A seed that copied `agent-door/relay.ts` takes the fixed file at its next need.
- Conformance `BASE-AGENT-009.relay.page` accepts a page whose `cursor` is past its last decision's `seq`, which is what such a page now returns; it still requires `cursor >= after`, `more === (cursor < head)` and ordered decisions.

## 0.2.144

Signed: Run Edit Run fleet, 2026-11-27.

### Agent door sign-in

- `operatorAuthPeople`'s `businessStopped()` answers `false` only for a present `bs_settings` singleton with `stopped=0`. Before, a missing row read as running, so an install that was never paired admitted Business authority: a signed relay pull on an install with an adopted envelope but no settings row was served the decision feed. A missing row now counts as stopped, as an explicit stop does. Custom `businessStopped()` readers must do the same: absent paired state returns `true` (ADOPTING.md).
- A Business token is refused with 401 until a signed policy envelope binds the installation's Business. Before, the door compared the token's `business` claim only once an envelope existed, so before the first envelope a validly signed token naming any Business was admitted (to discovery and initialize; tools and calls answered `policy_unset`). Business should adopt an envelope, a `document: null` one if no policy is drafted yet, before its agents connect; until then their tokens get 401.
- Conformance adds `BASE-AGENT-004.8.unbound` (CLAUSES BASE-AGENT-004 acceptance 8): a Business token before the first envelope gets 401, then the run binds the Business with a `document: null` envelope before discovery. A seed whose vendored door predates this release fails that point until it takes 0.2.144's `credentials.ts`.

## 0.2.143

Signed: Run Edit Run fleet, 2026-11-27.

### D1 pre-check

- The D1 limit pre-check no longer reads a CTE materialization hint as a function call. `WITH part0 AS MATERIALIZED (SELECT ...)` and `AS NOT MATERIALIZED (...)` counted the subquery's select columns as function arguments, so a migration with a wide CTE (Nook's `0071_admin_audit.sql`, 37 columns) was refused with "SQL function arguments maximum 32, measured 37" although D1 accepts it. A real function call with more than 32 arguments is still refused.

## 0.2.142

Signed: Run Edit Run fleet, 2026-11-26.

### Demo host

- A native demo copy owns its failed start. The front Worker answers a slow start after two seconds and no longer keeps the start alive with `waitUntil`, which Workers cancel 30 s after the response. A start that fails at any point, including after those 30 s, is recorded by the copy itself as `demo_failed` (correlation, error category and step timing) beside `native-demo-start-failed`, and the copy then writes the operator diagnostic, ends, and frees its capacity place. Before, a start that failed after 30 s left no `demo_failed` record and logged a "waitUntil() tasks did not complete" warning on `POST /__demo/start`.

## 0.2.141

Signed: Run Edit Run fleet, 2026-11-26.

### Demo host

- A native demo copy whose start is still running keeps its capacity place: the copy renews it a minute at a time while migrations, the owner claim and the seed's first request run, for up to five minutes. A seed whose first request takes longer than a minute (Purse's seeds in about 104 s) now becomes ready instead of failing with `start-reservation-expired`. A start that dies stops renewing and frees its place within a minute, as before, and a late renewal never shortens a ready demo's end.
- Start timing is split into `migrationsMs`, `claimMs`, `seedMs` and `totalMs`, and a failed start keeps it too: in the `native-demo-start-failed` log and in the operator diagnostic, not only in `demo_ready`.

### Seed export

- The exported Run demo workflow (`export/run-demo.yml`) deploys on `release: published` and by dispatch, with no `RUN_DEMO_DEPLOY` gate, so an adopted seed's demo redeploys at each release. DEMO.md says so.

## 0.2.140

Signed: Run Edit Run fleet, 2026-11-26.

### Demo host

- A visitor copy's fetch, scheduled and queue handlers get a Workers ExecutionContext: waitUntil, passThroughOnException, props and exports. `ctx.exports.Name({ props })` for a WorkerEntrypoint the seed exports returns a stub whose methods run on a new instance with those props and env; a Durable Object class is the namespace the host binds. A name the seed does not export is absent, as on Workers. A seed whose scheduled() hands its work to its own entry point (Uptime's minute checks) now runs it in the demo instead of throwing "getWork is not a function" every minute. A scheduled handler's waitUntil work finishes before the alarm does.

### Seed releases

- A published tag whose RELEASE.json screenshots fail today's rule is a warning (`Warning: tag <tag>: RELEASE.json screenshots[i].<field> ...`) and counts as having no pictures of its own; only the release candidate's screenshots refuse, and each refusal names the failing field.

### Business harness

- `rer business call`: a refusal prints its other scalar fields (such as reconnect_url) in human and JSON output.

## 0.2.139

Signed: Run Edit Run fleet, 2026-11-26.

### Cloudflare Worker deploy and sign-in mail

- A dead held relay key whose tool has a live sender at another address now closes with "Mail is off …" and the revoke command, not "Sign in by email at …".
- A Worker that moved from workers.dev to its own origin recognises its own live sender at either address.
- `rer deploy` keeps the id of the Business that issued a Worker's relay sender beside its deploy state, so a held key from another Business is not treated as dead.

### Reference seed sign-in on the owner-only relay

- With MAIL_PROVIDER=rer, `POST /auth/magic-link` answers a teammate's address the same 202 as an unknown address, with no token and no send. The sign-in page says email links reach only the owner, and the invite form is replaced by a line saying teammate mail is off.
- On the relay, `POST /auth/invite` and a teammate's `/auth/step-up` are refused server-side with 403 `teammate_mail_off`.
- The README relay paragraph says the owner signs in with OWNER_EMAIL.

### Operator sign-in

- A sign-in or invitation link whose send is uncertain (a timeout, a dropped connection, a provider 5xx) stays live, single-use, for its normal lifetime, and the request answers as sent: the mail may still arrive, and it no longer arrives with a dead link. A definite refusal (rejected, rate limited, thrown, no mail) still revokes the link.

## 0.2.138

Signed: Run Edit Run fleet, 2026-11-26.

### Cloudflare Worker deploy and sign-in mail

- `rer deploy` gets owner-only relay mail from the connected Business. For a seed that declares MAIL_PROVIDER, MAIL_FROM, MAIL_RELAY_URL and MAIL_API_KEY as deploy secrets, deployed with none of its mail inputs supplied, the first deploy asks the Business for `mail.sender` and deploys with MAIL_PROVIDER=rer, the assigned MAIL_FROM and MAIL_RELAY_URL, and the key, which goes only into the Worker's MAIL_API_KEY secret. The relay refuses any recipient but the Business owner's verified address, and the deploy's owner email must be that address.
- A redeploy keeps the relay sender the Worker holds; a held relay key the Business no longer lists is re-issued. A deploy never replaces a sender that belongs to another Worker: when the tool's sender is at another address, mail is off and rer names the revoke command.
- No sender (no Business connected, or the Business refused): one line says why; a seed with mailOffSignIn deploys with MAIL_PROVIDER=none, any other keeps today's refusal. An unreachable Business is named and stops the deploy before anything is built. A failed replace step prints the command that finishes it.
- The sign-in preflight counts a declared MAIL_FROM (and MAIL_RELAY_URL) secret already bound on the Worker, so a redeploy with the same Cloudflare credentials and no --env-file keeps its mail. It no longer reports ready for a deploy whose Worker would have no MAIL_PROVIDER, and a held native mail credential counts as the person's own mail.
- `rer deploy --set-secret MAIL_FROM` refuses an invalid or placeholder sender with the preflight's own message.
- Setup's closing lines name MAIL_PROVIDER=none or the mail inputs for a mail-off seed, list no mail need for a seed that accepts MAIL_PROVIDER=none, and print 'command not found' once.

### Mail module and reference seed

- The mail module has an owner-only relay sender: it sends only to OWNER_EMAIL and refuses any other recipient before the network. The reference seed sends Business sign-in mail through it and keeps its default mail provider when the relay settings are optional.

### Demo host

- A native demo copy logs one `demo_ready` event, joined to `demo_admitted` by correlation, with the bundle digest prefix and start timing, and no visitor data.

## 0.2.137

Signed: Run Edit Run fleet, 2026-11-26.

### Demo and container builds

- `rer deploy --demo` and the container image build accept a switchable public setting, such as MAIL_RECIPIENTS, by the same rule as deploy: its name in publicSettings, its default in vars, and an optional secrets entry. The image keeps the declared default and runtime settings override it. A secret that is not declared public, a required secret, or a name the managed artifact lists as a secret is still refused, and an image value that differs from the declared default names the mismatch. The fixed legacy mail list and its warning are gone; the deploy source check and the image build now share one rule.

### Local installs

- An interrupted `rer setup --host` move keeps a setting such as WIDGET_ORIGIN that already follows the new origin, and a private settings rewrite refuses before any write if it would change any other key.
- A fresh localhost port is checked on both 127.0.0.1 and ::1, and a refusal other than "in use" stops with the reason and `rer setup --port PORT` instead of trying port after port.

## 0.2.136

Signed: Run Edit Run fleet, 2026-11-26.

### Local installs

- `rer setup --host` moves a local install among 127.0.0.1, localhost and ::1 the way a port move does: only the saved origin and the settings derived from it change, `.wrangler/state` and every other setting keep their bytes, and setup says in one line what moved. A plain `rer dev` then serves on the new origin. Non-loopback hosts still refuse before any write.
- Private settings writes rewrite changed keys in place and append new ones instead of regenerating the whole `.dev.vars` file, so comments and other lines are kept.
- The browser installer follows the seed's declared host for a fresh install and keeps a saved plain localhost or [::1] origin.
- A localhost origin is served on 127.0.0.1, and the proxy also holds the port on ::1 where IPv6 exists, so `rer setup --host localhost` becomes healthy on Linux and WSL2.

### Publication scan

- The publication scan no longer walks commits public main already holds, and a SEC-3 line already on public main is a note rather than a block.

## 0.2.135

Signed: Run Edit Run fleet, 2026-11-26.

### Cloudflare Worker deploy and sign-in

- `rer deploy --set-secret A,B` keeps the live Worker version's settings, including its CPU limit, when it changes several secrets at once. A copy that would drop a setting is never deployed: rer refuses, leaves the live Worker unchanged and says it is a rer fault to report. A copy an older rer left without its limits is adopted with a notice, and the next full deploy uploads the declared limits again.
- An unsettled secret change no longer reports "no completed rer deployment": deploy, signin, remove, rekey and inspect name the command that finishes it.
- A Worker upload gets 30 seconds plus its bytes at 40 kB/s, so a large Worker finishes its first deploy on a slow link. `RER_UPLOAD_MIN_KBPS` lowers the rate for a slower link, the timeout failure names the limit and the bytes, and the 90-second readiness window starts after the upload returns.

### Jobs

- A job waiting on machine load says no start time can be given and how to raise `RER_JOBS_LOAD_THRESHOLD`.

## 0.2.134

Signed: Run Edit Run fleet, 2026-11-25.

### Cloudflare Worker deploy and sign-in

- `rer deploy` and `rer signin` can adopt a single verified settings-only Worker change and update the deployment record automatically, without a hand-edit of `.rer/deploy`.
- Standard Worker deploys apply the CPU limit from the built Wrangler config on Workers Paid and omit the CPU override on Workers Free. If rer cannot determine the account plan, it stops before provisioning or uploading.

## 0.2.133

Signed: Run Edit Run fleet, 2026-11-23.

### Hosted sign-in and first local start

- Hosted `rer signin` prints the one-time owner link on a single `RER_OPEN` line.
- `rer setup` and `rer dev` retry local D1 migrations once after Wrangler reports an internal error with a reference ID. SQL errors stop immediately.
- If the computer is above the configured load threshold, a checkout's first `rer dev` waits up to 10 minutes and reports progress every 20 seconds.

### Native Cloudflare removal

- Before deleting a Worker by name, rer checks that the recorded deployment is still serving. If the Worker has been replaced, removal stops and preserves the remaining data. Retried Worker and R2 deletions also recheck the resource identity.

## 0.2.132

Signed: Run Edit Run fleet, 2026-11-23.

### Native Cloudflare deploy and removal

- Native deploy adapters can recover a verified Worker upload when a later deploy step fails. A retry can adopt the upload, and removal can remove it after verifying its identity. Native removal can also resume Cloudflare’s bulk purge for non-empty R2 buckets.

### Business MCP calls

- Business commands and the MCP bridge reuse a bearer from private local state until it is within 60 seconds of expiry. If the server refuses it with HTTP 401, rer discards it and retries once.

## 0.2.131

Signed: Run Edit Run fleet, 2026-11-22.

### First local start

- While `rer dev` waits, its progress lines say that a start usually takes about a minute. On a busy computer they give the load, the slowdown and a longer limit to allow.
- Until the app answers for the first time, its local address returns HTTP 503 with `Retry-After` and a page that says it is starting and reloads by itself. It no longer returns a plain `404 Not found`. A seed gets this when it pins rer 0.2.131.
- If the owner-entry browser stops early, the error gives the time it stopped, not the full readiness budget.

## 0.2.130

Signed: Run Edit Run fleet, 2026-11-22.

### Local owner entry and hosted deploy

- On macOS, `rer dev` opens the owner page from an isolated installer home without a browser-home override. If Chromium exits early, rer reports the exit and the last page state.
- Hosted `rer deploy --dry-run` reports when `--owner-name` is required and when rer can derive it from the owner email, including when the app manages its own owner setup.
- Hosted `rer deploy` shows elapsed progress during resource provisioning and names the database and current D1 migration during long imports.

## 0.2.129

Signed: Run Edit Run fleet, 2026-11-22.

### Owner entry, deploy and removal

- `rer dev` waits for the owner page to render after Chromium is ready. `RER_OWNER_BROWSER_HOME` lets Chromium use a separate home when rer runs under an isolated `HOME`.
- `rer deploy` shows progress during long provider operations. Dry runs list any owner name still required, and deploy can derive an optional owner name from the owner email.
- `rer remove` uses Cloudflare’s empty-bucket job for non-empty R2 buckets. Run the same command again to resume an active job after an interruption.

### GitHub grants

- `rer business run --grant` accepts a GitHub grant and gives one command a short-lived `GH_TOKEN` scoped to the approved repositories.

## 0.2.128

Signed: Run Edit Run fleet, 2026-11-21.

### Optional computer choices

- `rer business connect`, `run` and `next` describe undecided computer choices as optional: “Optional choices for this computer (nothing waits on them):”. The first check-in no longer says “After choosing ... run next to apply them”; it says to run `business next` to see the next task. Choices still apply at the next check-in. Other output, exit codes and JSON are unchanged.

### Local sign-in and migration guidance

- The local `rer dev` sign-in gate places the expired-link alert inside the page's main content. Its text and alert role, sign-in links, expiry and refusals are unchanged.
- `refresh-base`'s applied-migration refusal, `verify-base`'s finding and the agent-door adoption guide point maintainers to the existing exact-path ignore rule for applied migrations that match a Base file but are not recorded copies. Preserve those migrations' filenames and bytes. Behavior, exit codes and JSON are unchanged.

### Verification under load

- `rer verify` hydration deadlines scale with one-minute CPU load per available core, up to four times their idle limits. Idle limits are unchanged. The three hydration failure messages include the deadline in use. Maintained CLI copies and inventory are regenerated.
- This does not establish that standalone `rer verify` passes on HappyToHelp under load. Its test profiler's fixed 30-second inspector timer and a homepage tooltip mounted outside React remain HappyToHelp-owned limits, reported to hh.

Nothing in this release changes archives: `modules/portability`, `modules/import-kit`, every product migration and the archive format identity (`runeditrun-portability` version 2) are unchanged from 0.2.127. Core-only and owner-migration archives remain interchangeable with 0.2.127 for the same fixtures.

HappyToHelp, Lamp, Uptime, Oncall, Spool and other seeds on 0.2.126 or 0.2.127: re-pinning to 0.2.128 is optional; it only changes the four items above. Seeds on older pins: re-pin.

These changes require adoption through the seed's pinned package or refreshed source. This preparation establishes no seed adoption, live deployment, provider delivery or production result.

## 0.2.127

Signed: Run Edit Run fleet, 2026-11-21.

### Hosted archives into native destinations

- A hosted export with a legacy name-only migration ledger can restore into a native checkout whose Wrangler applied the core filenames in a different order. The recorded filenames, as a set, must be a contiguous prefix of the destination's applied history. Restore replays that prefix in the destination's order, checks the complete archived schema, and bridges later additive core or owner migrations only after the whole prefix. This covers the hosted-to-native path that rer 0.2.126 refused with `schema_mismatch:migration_history`.
- An interior migration missing from the archive, changed, extra or unavailable filenames, or a reorder that changes the archived schema still refuse before importing product rows or creating import jobs (CLI exit 4; zero product rows and zero import jobs). The CLI and Worker use the same placement decision. Core-only Worker bundles grow by about 0.7 KB in the qualified fixture; SQLite WASM remains excluded without owner migration files.

### Local restore storage failures

- A dropped connection to the local Wrangler storage runtime now names the restore stage, including staging or preparing the restore, and the storage connection failure. Diagnostics retain only bounded transport codes and fixed stage names, with no native driver message or payload. Failed restores publish no product rows; the same archive can be fully restored on a re-run once local storage responds.
- Maintained CLI copies and inventory are regenerated.

Archives written by rer 0.2.124, 0.2.125 or 0.2.126 import into 0.2.127, and 0.2.127 archives import into those versions for the same compatible core-only and owner-migration fixtures: the archive format identity remains `runeditrun-portability` version 2, unchanged from 0.2.126. This does not give older readers the new hosted-to-native restore behavior.

HappyToHelp and any seed restoring a hosted export need a re-pin to 0.2.127. This also applies to Dial, Nook and Penny if they import hosted archive bytes. Seeds on older pins need a re-pin to receive these fixes.

These changes require adoption through the seed's pinned package or refreshed source. This preparation establishes no seed adoption, live deployment, provider delivery or production result. The source range changes portability and import error naming and their maintained copies, with no import-kit or product migration change.

## 0.2.126

Signed: Run Edit Run fleet, 2026-11-20.

### Platform archives into native destinations

- A Platform-origin archive can restore into a native destination with applied owner migrations even when Platform recorded the core and owner files in a different order. Restore matches the recorded hashes to the destination's own files, replays them in the destination's applied order, and requires the result to reproduce the archive schema before bridging later migrations. This covers the qualified Platform-to-native path that rer 0.2.124 and 0.2.125 refused with `schema_mismatch`.
- Changed migration bytes, a missing recorded entry, an archive-extra owner migration, an absent applied owner file, or a reorder that changes the archived schema still refuse before importing product rows or creating import jobs. The Worker returns HTTP 409 and the CLI exits 4; invalid native owner history reports `schema_mismatch:owner_migration_history`.
- Core-only Worker bundles grow by about 0.7 KB compared with 0.2.125 in the qualified fixture. SQLite WASM and owner replay remain excluded when there are no owner migration files.

### Bounded local inspection

- Port inspection stops waiting when its inspection deadline expires, even if an `lsof` child remains hung, and reports the port unchecked. A host-scoped probe skips process inspection only after a successful bind and explicit TCP refusal on the applicable loopback addresses; ambiguous and any-address probes still inspect.
- The verified pnpm version probe keeps three cached-tool attempts at 10, 20 and 30 seconds at idle. Deadlines scale with one-minute load per CPU, capped at 40, 80 and 120 seconds. A failed probe reports the final attempt's deadline.
- Maintained CLI and onboarding copies and inventory are regenerated.

Archives written by rer 0.2.124 or 0.2.125 import into 0.2.126, and 0.2.126 archives import into those versions for the same compatible fixtures: the archive format identity remains `runeditrun-portability` version 2, unchanged from 0.2.125. This does not give older readers the new Platform-to-native restore behavior.

HappyToHelp and any seed with Platform-origin history on rer 0.2.124 or 0.2.125 need a re-pin to 0.2.126. ChargeDesk pins rer 0.2.118 and other seeds have older pins; re-pin to receive these fixes.

These changes require adoption through the seed's pinned package or refreshed source. This preparation establishes no seed adoption, live deployment, provider delivery or production result. The source range changes portability, onboarding inspection and their maintained copies, with no import-kit or product migration change.

## 0.2.125

Signed: Run Edit Run fleet, 2026-11-19.

### Worker archive restore in applied order

- Worker restore replays interleaved core and owner migrations in their recorded applied order. This resolves the 0.2.124 known limit where an owner ALTER followed by a later core upgrade could cause a matching archive to refuse with HTTP 409.
- The Worker bundles the SQLite WASM and owner replay module only when at least one owner migration SQL file exists. A declared optional owner directory that is absent or empty keeps the core-only build path. Core-only Worker bundles add 330 bytes of shared evidence dispatch compared with 0.2.124 in the qualified fixture.
- The portability adoption list documents the replay modules. Maintained CLI copies and inventory are regenerated.

Archives with owner migrations written by rer 0.2.124 or later are not readable by rer 0.2.123 or older (`manifest_inventory`), unchanged from 0.2.124. The archive format remains `runeditrun-portability` version 2, unchanged from 0.2.124.

An owner-enabled Worker bundle grows by about 1.18 MB for the SQLite WASM and replay support compared with 0.2.124; this applies only to an owner-enabled build.

ChargeDesk checkouts pin rer 0.2.118 and other seeds have older pins, and need a re-pin to receive this fix.

These changes require adoption through the seed's pinned package or refreshed source. This preparation establishes no seed adoption, live Spool deployment, provider delivery or production result. The source range changes portability and its maintained copies, with no import-kit or product migration change.

## 0.2.124

Signed: Run Edit Run fleet, 2026-11-19.

### Archive restore with owner migrations

- Local `rer import` predicts the archived schema by replaying the recorded core and owner migrations, including an owner migration that alters a core table. Native exports record the combined applied history with file hashes and omit owner migration bookkeeping tables from product data. Worker migration evidence and the shared restore path also include declared owner migrations, covering the Spool restore adapter when core migrations precede owner migrations.
- Changed, missing, reordered or archive-extra owner migrations refuse with `schema_mismatch:owner_migration_history` before importing product rows. Later additive migrations in the destination remain supported by the additive-restore contract.
- The portability adoption list now includes `owner-history.mjs`. Maintained CLI copies and inventory are regenerated.

Archives written by this version for a seed WITH owner migrations carry a combined migration ledger and are not readable by rer 0.2.123 or older: those readers refuse `manifest_inventory`. Core-only and legacy archives are unchanged both ways. The archive format remains `runeditrun-portability` version 2; the existing optional migration ledger now accepts the native `d1_migrations` origin.

KNOWN LIMIT: a Worker restore replays core files before owner files. An owner who applied an ALTER and later installed a core upgrade can have a matching archive refused (HTTP 409, zero rows, nothing published). A follow-up fixes the applied-order replay.

ChargeDesk checkouts pin rer 0.2.118 and other seeds have older pins, and need a re-pin to receive this fix.

These changes require adoption through the seed's pinned package or refreshed source. This preparation establishes no seed adoption, live Spool deployment, provider delivery or production result. The source range changes portability and its maintained copies, with no import-kit or product migration change.

## 0.2.123

Signed: Run Edit Run fleet, 2026-11-18.

### Declared project file hashes

- `rer release` checks every object in `rer-project.json` that declares a `path` and a `sha256` or `digest` against the raw file bytes at the selected commit, before staging output or tags. Missing, unreadable or unsafe paths and malformed or mismatched hashes are refused with correction guidance. `rer verify`, `rer check` and the edition source check apply the same check to checkout files.
- Release producers must update a declared setup hash to match the file, or restore the intended file. Lamp v1.11.22 and Oncall v0.5.18 are cases this check refuses because their declared setup hashes differ from the files.

### Local startup and persona links

- Before announcing ready, `rer dev` requests an unmatched document through the app's router and waits for the response body, loading the server module graph before the owner's first signed-in page. Any HTTP status completes this warmup; five minutes without an answer refuses startup with `first_render_failed`. The owner-entry readiness check still follows it.
- Explicit `rer dev --as PERSONA` links carry a 15-minute grant signed with the checkout's key and bound to the origin and selected account. Exchange admits only the resulting dev session; persona switching and dev-minted credentials still require the checkout-wide gate. Reset invalidates local entry.
- Native lifecycle and synchronous spawn causes survive command capture and adapter wrappers. Diagnostics name the executable basename and classified OS failure, retaining a written capture-log path without exposing native arguments or private application data. Captured dev-key checks compare the used key with the saved private key.
- Failed command admission releases its policy sockets, process identity and log resources. After cleanup, an unexpected failure in the executable CLI allows pending output to drain but bounds lingering handles to three seconds; callers passing their own arguments receive a status without that process-lifetime change.
- Local setup explains when the shared operator requires `MAIL_PROVIDER=development` but the checkout's manifest does not offer it. Where the checkout's own valid local settings permit it, guidance says to omit that field from the answers file; other required fields retain their declared choices.

### Business refusals, removal and CI isolation

- Business API, pairing, grant, agent and MCP refusals retain bounded, redacted server prose, including failed change/update reasons, while withholding secret-bearing envelope fields and reflected credential values.
- Deployment removal reports resources as removed only after independent absence read-back. A surviving or unverified Worker retains its data; incomplete removal keeps the deployment record and names remaining or unverified resources for recovery.
- Verify planner fixtures isolate their GitHub job environment, and site-search fixtures prepare real pnpm before intercepting provider traffic. Maintained CLI and onboarding copies and inventories are regenerated.

ChargeDesk checkouts pin rer 0.2.118 and other seeds have older pins, and need a re-pin to receive these fixes.

These changes require adoption through the seed's pinned package or refreshed source. This preparation establishes no seed adoption, provider delivery, deployment or production result. The source range changes no portability or import-kit module, product migration or archive format identity.

## 0.2.122

Signed: Run Edit Run fleet, 2026-11-17.

### Owner entry and local prerequisites

- Managed dev, preview and demo verify the declared owner entry through its public origin before announcing `RER_READY`, `RER_OPEN` or JSON readiness. The headless browser follows the entry exchange and redirects to a same-origin 2xx destination with visible rendered content, including read-only owner pages. Busy, loading and refresh interstitials do not qualify. Native single-use entries are checked before issuing a fresh link for the owner; startup visits stay attached to the server already starting.
- Readiness failures name the destination status and unmet exchange, navigation or content conditions without printing credential fragments or query values. `rer dev` names the failed local prerequisite, its safe found/expected values and the setup command, including missing migrations, owner state and local authentication/mail settings.
- Setup and the local installer repair stored hosted mail choices to local `MAIL_PROVIDER=development` before build isolation, suppressing local mail while keeping stored installer choices separate. Fresh local answers that request a hosted mail provider are refused with repair guidance.

### Commands in a new terminal

- Printed restart, stop and recovery commands use `~/.local/bin/rer`, including direct CLI, browser and adapter sign-in guidance, so the command works before PATH is configured.
- `rer cli path` prints the shell command to add `~/.local/bin` to PATH. For zsh and bash, executing that command adds the exact PATH line to `~/.zshrc` or `~/.bashrc` only if absent and updates the current terminal. The installer prints this step and new-terminal guidance; it does not edit shell files itself. Fish receives `fish_add_path`; other shells receive a current-terminal export.

### Granted deployments and recovery

- Business command grants report the scoped credential's expiry and distinguish an expiry stop from the child's result. A refused exchange can print Business's gap sentence, pending state and permission-catalogue counts while keeping other response fields private. Sealed launchers can select `RER_BUSINESS_CREDENTIAL_DIR` for owned 0700 directory/0600 file storage instead of OS credential storage, with device credentials masked in command and agent output.
- Deploy recovery follows the recorded Worker name, including native uploaders with a custom prefix, and refuses mismatched account/project/environment or provider identity. A dead writer's lock can be recovered; live writers stay protected. An authenticated matching interrupted upload completes without creating another code version; partial asset uploads restart in a new session. Unconfirmed resource creates retain their ownership uncertainty.
- An ambient Cloudflare token cannot be replaced by provider keys from `--env-file`. Cancellation reaches provider requests, response reads, health waits and owned Git processes, preserves deploy state and releases the lock. Resume uses the same checkout, account and environment under a fresh grant.

### Source refresh, archives and test isolation

- `rer refresh-base --from-api` acquires immutable Git objects in packs over HTTPS without spending GitHub REST core allowance, retaining full-commit selection and snapshot semantics.
- Installation archive adapters use the selected CLI's portability runtime even when the checkout pins another rer. Failed export/import commands retain their redacted capture-log path. The archive format and identity are unchanged.
- CLI fixtures scope their test ports and journey processes to each run and keep fixture ownership separate from top-level CLI context.

ChargeDesk checkouts pin rer 0.2.118 (and other seeds have older pins) and need a re-pin to receive deploy-kit, export and PATH fixes.

These changes require adoption through the seed's pinned package or refreshed source. This preparation establishes no seed adoption, provider delivery, deployment or production result. The source range changes no import-kit or portability module, product migration or archive format identity.

## 0.2.121

Signed: Run Edit Run fleet, 2026-11-16.

### Browser prerequisites by declared use

- `rer doctor` and `rer describe` inspect the checkout's Playwright registry without downloading or launching a browser. Missing executables include their purpose and a browser-only install command using that checkout's resolved CLI.
- Headless verification provisions only `chromium-headless-shell` when the Playwright pin supplies it, otherwise Chromium. An adapter declaring `browser: { headless: false }` also requires full Chromium; `rer run` honors `--headed` and `--debug` in Playwright scripts and forwarded arguments. `rer install` installs dependencies without browsers; verification and declared Playwright runs acquire the required browser on first use. The installed launcher also provisions missing browsers for older checkout pins.

### Switchable public deployment settings

- Seeds can opt a public selector such as `MAIL_PROVIDER` into in-place changes by declaring it in `publicSettings`, giving it a public default in `vars`, and retaining an optional secret transport with its environment mapping. Wrangler defaults must agree. `rer check` accepts this combination and reports conflicting defaults; `rer doctor` explains a refused overlap. Managed specs retain the selector as public, outside secret names.
- `rer deploy --set-secret NAME=VALUE` accepts assignments only for opted-in public settings. Name-only inputs still use the declared environment mapping; credentials come from the environment or an owned 0600 `--env-file` and remain masked. Unsetting the selector restores its declared public default in the grouped Worker version, and a plain deploy preserves a held override. Existing ownership, grouped-version and recovery handling remains in use.

These changes require seed adoption and the explicit deployment declaration where applicable. This preparation establishes no provider delivery, deployment, seed adoption or production result. The source diff changes no portability, import-kit, product migrations or archive format identity.

## 0.2.120

### Commands under an approved Business grant

- `rer business run --grant G -- <command> [args...]` exchanges this computer's pairing and explicit grant for a short-lived scoped Cloudflare child credential. It removes inherited Cloudflare credential aliases, passes arguments without a shell and preserves the child's exit code or Unix terminating signal. Existing `run [--once]` check-ins remain available.
- The wrapper masks the credential and common encoded forms in output, interrupts the command at credential expiry and requests cleanup after completion or interruption. Cleanup reports revoked, expired or unconfirmed separately from the child result; `rer business cleanup LEASE [--status]` retries revocation or reads its status. This environment boundary is not a sandbox: run trusted software, and an unconfirmed cleanup can leave the credential usable until server expiry.

### Agent commands and stdio MCP

- Paired agents can call Business tools for installed apps, changes, updates, domains, imports, profiles, plans and owner sign-in actions, subject to the server's available tools and the owner's grants. `rer business tools` discovers tools and `rer business call TOOL` reaches tools without a dedicated verb. Flags accept structured JSON or file input; `--json` returns structured results.
- Change and update following supports bounded waits. A change request can wait for its preview and, with explicit `--publish`, request publication and wait for live. Refusals, unavailable tools and unfinished waits retain distinct outcomes and actionable guidance.
- `rer business mcp` forwards newline-delimited JSON-RPC over stdio to the Business MCP. The paired client refreshes its short-lived bearer near expiry and once after a 401; protocol output stays on stdout and diagnostics on stderr.

These CLI changes require the matching Business server, pairing, owner approvals and grants. This preparation establishes no live-provider, Managed deployment, seed adoption or production result. The actual source diff changes no portability, import-kit, product migrations or archive format identity; the browser advice change is not included.

## 0.2.119

### Large installation archive inventories

- Archive export and restore store large object inventories in bounded internal rows instead of one oversized job-metadata value, addressing the D1 cell limit reached by a company-copy export with 13,879 objects. Small jobs keep their existing metadata representation. Archive parts can group multiple small objects, and restore reuses a shared part while reading its objects. The archive format and version are unchanged.
- Managed intake accounts for the internal inventory table. Native archive failures name the transfer stage without printing SQL, object keys, row values or filesystem paths.

### Publication scan copy pointers

- Publication scans locate Gitleaks full matches within their reported lines when directory-fragment columns are relative to a fragment beginning mid-line. Every possible occurrence must satisfy the existing copy-pointer or checksum content proof; unresolved matches and unproved occurrences retain their finding.

### Deploy output and timing checks

- Declared public deployment settings, including `MAIL_PROVIDER`, remain readable even when carried through secret transport. Credential-named bindings and aliases, private setup fields and credential-shaped values stay masked.
- Nested deploy hooks defer their dry-run completion and needs summary to the outer command, so the combined summary prints once after local planning succeeds.
- The real 20-second listing-backoff test still uses the native timer and high-resolution timestamps, observes the configured delay and compares elapsed time at Node's millisecond timer precision to avoid a fractional early-wake failure. Runtime backoff behavior is unchanged.

These changes become available after adopting the released package or refreshed source. This preparation establishes no company-copy export result, seed adoption, deployment or production result. The actual diff changes portability inventory storage and archive-part grouping, adds no product migrations, changes no import-kit source and preserves the archive format identity.

## 0.2.118

### Local diagnostics and Move in guidance

- After a clean `rer dev`, `rer doctor` treats required loops waiting only on deployment inputs as ready for local use and lists those inputs as optional locally and needed for deployment. It still checks local configuration, commands and required local inputs.
- Import and export help directs owners to the app's signed-in Move in page; `/app/import` is the Base reference path, and each project's own documentation names its path.

### Business device pairing only

- Removed `rer business connect --code` and its browser-created pairing flow, help and recovery guidance. Pair with `rer business connect --business ID`; the Business Connect page names the ID. Saved device pairings can still resume.

### Explicit outbound mail off

- Foundations accept an explicit `MAIL_PROVIDER=none` through declared environment-to-Worker bindings. Provider and sender bindings, and the mail key at the binding layer, are optional; mail off needs no sender or key and binds neither `MAIL_FROM` nor `MAIL_API_KEY`. An absent provider does not select off, and enabled providers still require their real sender and credentials. Conflicting mail-off credentials are refused.
- `rer deploy --dry-run` validates this choice, says outbound email is off and names `rer signin` for owner entry. Email sign-in links and invitations remain unavailable. A declared optional operations mail loop reports `optional-disabled`; a required delivery loop still fails when mail is off.

### Recorded app target for owner sign-in

- `rer signin` selects the app Worker from the held ownership record, preserving its recorded account, project, environment and origin instead of recomputing the default Worker name. The selected identity must match the caller and live deployment. Wrong account, project or environment, missing or replaced Worker or receipt, and substitution of a public-page Worker refuse without issuing an owner grant.

These changes become available to seeds after adopting the released package or refreshed source. This preparation establishes no seed adoption, provider delivery, deployment or production result. The actual diff adds no migrations and changes neither modules/import-kit nor modules/portability.

## 0.2.117

### Size queue isolation and timeout attribution

- `rer size` holds disposable queue consumers through the hosted preparation API before owner setup, fixture generation and persona sign-in. Producers can enqueue and declared scheduled handlers still run and are measured; queue consumer work is excluded, and closing the install discards held deliveries.
- Owner and persona work must settle before the first flow. A request failure, timeout or unsettled measurement stops the session before another repeat, flow or size, so outstanding work is not attributed to following routes. Client abort does not prove D1 cancellation; incomplete evidence produces no growth verdict.
- Failed measurements retain partial flow summaries and both `--write-statements` exports with completeness, queue-isolation and unmeasured-flow diagnostics. An unattempted size has no observed statements; that empty export is not evidence of zero cost.

This releases CLI support only. HH and Lamp own their query fixes and adoption; no seed query fix, adoption, deployed behavior or production result is established here. The actual diff adds no migrations and touches neither modules/import-kit nor modules/portability.

## 0.2.116

### Verification-only agent surfaces

- `rer verify` treats an `agent-surface.json` whose only top-level key is an object-valued `verification` as an undeclared agent door and returns `agentDoor: {declared:false}`. Any other top-level key, including schema or version metadata, keeps full agent declaration validation and conformance. Offline `rer check` still validates a present file as a full agent declaration.
- `rer size` still reads `verification.owner` for its disposable native owner and `verification.publicHosts` for admitted deployment hostname variables. A seed without agent tools can use those size-check settings without declaring an agent door; the actual setup flow is unchanged.

### Auth setup fixture diagnostics

- The Auth setup test fixture reports redacted refusal classifications for port availability/listening, private input custody and malformed local dev keys, plus whether a port was announced and whether the app port equals the controlled provider edge. These are fixture-only diagnostics; they do not change runtime setup behavior or contact a real provider.

Seeds receive the verification-only CLI support after adopting this rer through their pinned package or refreshed source. Preparing this release establishes no seed adoption, deployed behavior or production result. The actual diff adds no migrations and touches neither modules/import-kit nor modules/portability.

## 0.2.115

### Stage candidate metadata and installed-copy recognition

- New `rer release candidate --tag vVERSION-PRERELEASE --cwd DIR` prepares stage-only metadata in one local commit using the caller's Git identity. It changes only the top-level `version` in `seed.json`, `package.json` and `RELEASE.json`, preserving other metadata and formatting. A clean checkout with matching committed versions is required; the candidate must use the current version core or its next patch. Repeating the same tag is a no-op. Dirty checkouts, stable tags, malformed labels and unrelated cores are refused before writing.
- The command runs without project bootstrap and returns the exact commit, version, tag, `stageOnly: true` and whether it changed. It creates no tag, artifact, push, signature or deployment. Candidates require rehearsal and the existing producer gates before stage use; they are not for GitHub Release, Site/registry publication or outside-user resolution. Production consumers must refuse pre-release tags. Stable producer metadata, tag matching, verification, scans and receipts remain unchanged.
- Installed-copy checks now recognize valid SemVer pre-release upstream labels. A managed installation projection can omit publisher `.github` automation evidence during its two-commit rehearsal, as stable installed copies already can. Authoring checkouts still require publisher evidence, and other evidence paths remain required in installed copies. The global launcher and regenerated default-seed CLI expose the candidate command.

0.2.114 added `rer rehearse`; it was published but did not complete release qualification. 0.2.115 adds the candidate metadata and installed-copy recognition changes above and carries that rehearsal support forward. This prepares CLI support only: seed lanes and signers must adopt the rer and rehearse their own committed sources. No seed adoption, deployed behavior or production result is established here.

Code and documentation only: the actual diff since rer-v0.2.114 adds no migrations and touches neither modules/import-kit nor modules/portability. No provider calls are needed for candidate metadata preparation.

## 0.2.114

### Pre-install rehearsal

- New `rer rehearse --cwd DIR --ref REF` runs the selected committed seed's declared setup, build, verify and artifact operations, in order, in a fresh two-commit installation copy outside the source checkout. It removes publisher automation, retains or generates a dispatch-only managed workflow, updates installation metadata and source-lock identities while preserving publisher source pins, and leaves the source checkout unchanged.
- Rehearsal continues after operation failures and reports PASS, FAIL or NOT REACHED with the first cause, elapsed time and a redacted capture-log path. Per-operation and overall deadlines bound execution; `--json` provides the structured result and `--keep` retains the scratch copy for diagnosis. A fresh private HOME/config/cache and restricted environment keep caller provider credentials out. Declared operations are trusted seed code and may acquire dependencies over the network; signers and seed lanes must run this heavy work through their supported heavy slot.
- The global launcher and refreshed default-seed CLI expose the command and its help. This releases CLI support: each signer or seed lane must adopt this rer and run rehearsal against its own committed seed. A local rehearsal does not establish GitHub attestation, artifact upload, provider deployment, seed adoption or production behavior.

Code and documentation only: the actual diff adds no migrations and touches neither modules/import-kit nor modules/portability. No deployed seed behavior is changed by preparing this release.

## 0.2.113

### Recovery output and archive restore

- Installation restore refusals explain that the destination already contains people, data or files, without exposing internal table or bucket names. Restore still requires an empty installation: use a fresh installation, or keep a backup before the explicit reset and restore commands printed in the refusal.
- Successful local restore reports the archive, table/row counts, file counts when available, safety changes and the setup/dev next step. Wrangler SQL results stay in the redacted capture log; failed queries keep their diagnostics. Setup keeps Vite source-import advisories and suppression instructions in that log while retaining unrelated warnings and errors.
- Local installation export keeps seed-owned worker success JSON in the redacted capture log and prints a readable archive receipt, its log path and a directly runnable `rer import --input FILE --yes` command for an empty installation. Paths needing shell quoting are quoted. The full structured receipt remains available with `--json`. Archive format is unchanged; this does not repair seed-owned restore validators.

### Deploy plans and first-run startup

- `rer deploy --dry-run` prints the Worker, declared product resources, required token permissions, settings/secret counts and declared migration counts. Pending migrations remain unknown offline; the full structured plan stays in the redacted capture log and `--json`. Dry-run recovery retains `--dry-run`; real-deploy recovery retains its existing command. Ordinary seed deploy-policy failures now name `Checking deploy policy` and stop before provider contact; missing-input refusals retain exit 3. Setup token-permission coverage follows the seed's resource declaration, including R2 and Queues.
- Managed development targets that use the listener handshake without an explicit timeout now get the shared target's first-run readiness window and explain dependency optimization while waiting. Readiness still awaits the real application listener and health check.

### Erasure archive preflight

- Shared portability import creation refuses an already-stale erasure archive before schema inventory and durable restore staging. The early epoch check is read-only and the final erasure fence remains in place. The reference emitted-Worker person-erasure journey advances more export parts per call without relaxing its assertions or timeout.

Seeds receive these CLI and shared-module changes only after adopting this rer through their pinned package or refreshed source. No seed adoption, deployed behavior or production result is established here. The actual diff adds no migrations; previously released export allocation/ETA and duplicate mail-key wording fixes are not new in 0.2.113.

## 0.2.112

### Downloaded tools and export progress

- `rer run --script FILE [ARGS...]` runs a downloaded JavaScript file with the Node running rer, including the installer's private Node, outside a project checkout and without `node` or pnpm on PATH. It preserves the working folder, arguments and exit status; `--cwd DIR` before `--script` selects the folder. Package scripts (`rer run NAME`) continue to use the checkout's pinned runtime. The installer and local instructions show this door; it becomes available when the installed rer is upgraded.
- Local installation export labels allocated disk space separately from archive size and leaves building time indeterminate until the total work is known. It no longer forecasts archive size or building time from unused database pages and temporary state; known-total writing and staging phases retain their progress estimates. CLI progress only; the archive format is unchanged.

### Setup, import and export migration output

- `wrangler d1 migrations apply` run through rer's command runner, including a seed's setup, import or export adapter, shows `Applying migrations N/M` every ten migrations, warnings and errors, and one `Applied N migrations. Full output: <log>` summary. Repeated tables and boilerplate stay in the full log. A failed migration names itself and keeps wrangler's error and log path; an error without a failed row is associated with the first listed migration that did not finish. Shared local import and export now show this progress instead of silencing the whole apply.
- A finished `rer setup` adds a result line before `RER_SETUP_READY`: the number of migrations applied (or that the database is already up to date), owner setup and the full-output log path. Seeds get these command-runner and setup changes after adopting this rer through their pinned CLI.

### Optional seed deploy policy

- Application `rer deploy` awaits optional `commandAdapter.deployPolicy({ root, options, environment, env, bindings, declaration, declarationPath })` once after basic CLI-option and declaration checks, before downstream deploy validation, builds, custom deploy hooks or owner-account provider contact, including secret-only updates and receipt recovery. `env` carries effective proposed local inputs; `bindings` overlays declaration vars with nonblank secrets mapped from their declared environment names, so an ambient binding-name value cannot override an explicit mapping. These are proposed inputs, not hosted secret readback.
- The hook is local validation: inputs are read-only, its return value is ignored, and it must make no provider calls, builds, settings writes or secret output. A seed can reject applicable operations with `missing(message)` from the same rer copy/package (exit 3, `missing_input`); `refuse(message)` retains exit 4. Seeds without the hook keep their existing deployment checks. This releases CLI support only: each seed must adopt the CLI and implement its own policy, including normalization of its provider choices and aliases. No seed-specific mail policy is inferred, and this release establishes no installed mail-OFF or deployed behavior.

Code and documentation only: the actual diff adds no migration. Nothing here establishes seed adoption or changes a deployed seed; each seed must adopt and deploy its own changes.

## 0.2.111

### `rer size`: statement size and growth with data

- New `rer size`, and a last step of `rer verify`: statement size against D1's limits. D1 refuses a statement at 100 FROM items (counted with every CTE and view reference expanded in place) or expression depth 100, and local SQLite and Miniflare accept both; rer fails a statement at 90 of either. `rer size` checks the build's view and trigger statements, `--migrations DIR` another schema, and `--statements FILE` a statements file in the fleet runner's format. A seed gets it, and its `rer verify` gets the new last step, only after it adopts this rer (`rer size` runs through the seed's pinned rer); a seed whose views or triggers already sit at 90 FROM items or depth will see its verify fail at that step once it adopts.
- `rer check` validates a seed's optional `size-check.json` (its table shape, personas, flows and per-flow row ceilings) as `SC-15.size.*` clauses, offline, with no build: unknown keys, undeclared personas and crons, histogram sums, parent order, expressions with a `;`, `growth.allowed` without a `why`, and a ceiling times calls in a row over `budget.windowRows` each fail naming the field and the fix. With no file it passes `SC-15.size.undeclared`.
- `rer size` with a `size-check.json` (or `--declaration FILE`) builds the declared shape at a small and a large size, each in its own disposable local D1 install served as the hosted check serves the build: the owner is signed in with agent-door's bootstrap (that code moved unchanged into a shared file, `cli/hosted-owner.mjs`), each table is generated inside D1 by chunked `INSERT … SELECT` so the schema's own triggers fire, and each declared table is read back with the time per phase. A generation error names the size, table, row range, SQLite's message and column; `budget.timeoutSeconds` bounds the run and a timeout names the phase; it takes verify's job-queue slot. `@runeditrun/rer/size-fixture` exports the compiler so a fleet runner seeds the same statements.
- `rer size` then runs every declared flow at the small and the large size through a rows-read meter wrapped around the Worker's D1 bindings (fetch, scheduled, queue, Durable Objects and `waitUntil` work; queues are held and queue consumer work is not measured), as the owner, an anonymous visitor or a persona that signs in with a cookie jar and captured values, and fails a flow that passes its ceiling, reads more at large than at small by over 10 percent plus 200 rows, answers the wrong status, has a statement refused by local D1, or runs a statement at 90 FROM items or depth; `--write-statements DIR` writes the statements each size ran in the fleet runner's format. The meter is served only by `rer size`: nothing changes for the hosted check or agent-door conformance.
- `rer verify` now ends with the full size check: with a `size-check.json` the last step runs `rer size`'s code inside verify's own job-queue slot, builds the declared shape at a small and a large size, runs every declared flow and fails verify exactly when `rer size` fails, naming each failing flow (the result's `size` carries what `rer size --json` carries); without one it checks the schema objects and prints `Size check: undeclared (no size-check.json).` In a checkout without a seedContract, `rer size` runs from `size-check.json` `build.wrangler` and `build.deployDeclaration` (they now name the built wrangler file and the deploy declaration; the Worker, migrations and assets are read from the wrangler file's folder), allows the owner persona only where `rer-setup.json` has an owner-claim step or `agent-surface.json` has `verification.owner`, and never forwards to a declared argv.
- The growth check needs a declaration. A seed that declares no `size-check.json` is never asked to grow data: it sees `undeclared`. The HappyToHelp example in `cli/size/examples/happytohelp.json` is a snapshot of that seed's measured shape (11 Nov 2026) and must be refreshed against current measurements before any gate on it is turned on. Verification tooling only: no migration is added.

### Local sign-in and one-click follow-ups

- A local run's `/__dev/key` guidance page now names `rer dev --as` followed by an invited person's email only when the app has someone beyond the owner and its dev personas (an active person or one with a live invitation) for it to take; the page still carries no key or address. Wording only; local runs only.
- A browser that follows a refused local one-click sign-in link (`Accept: text/html`) now reads a short plain-words line (open the link from the app, or run `rer dev --as` with the email) instead of `{"error":"not_found"}`; the status, headers and JSON for any other caller are unchanged. Local runs only.
- The default seed's operator access panel shows the "can sign in on this computer … `rer dev --as`" invitation text only when served from a local address; elsewhere an invitation that sent no email reads "Saved. No email was sent." Wording only.

### Deploy message

- `rer deploy` with a hook that keeps a kit record now shows the cause, the step and the recovery sentence when its pre-hook settle is refused (for example `owner-state-locked` or `secret-change-unsettled`) instead of "Checking pinned pnpm failed"; the settle still stops the deploy before the hook, and the failure ends with exit code 1, the code the kit's other deploy failures already use.

### Agent door: `policy.adopted` metadata

- The agent door's `policy.adopted` event now also carries `classes` (the classes the adopted policy has a rule for, as `{ class }` entries like `approval.pending`'s) and `decision` (`{ revision, document_sha256 }`, the adopted revision; digest `null` when no policy document is adopted), so `BASE-AGENT-010` acceptance 6 can be judged; the conformance audit checks the newest adoption for that shape. `seq`, `revision` and the event `uri` are unchanged, nothing else is added (no rule, reviewer, approver, threshold or spend value), and an older subscriber that ignores the new fields keeps working. Additive event fields; a seed's conformance audit checks the shape only after it adopts this release.

### `rer release` archives

- `rer release` run on macOS no longer puts `._*` AppleDouble entries (one per file and directory, from extended attributes such as `com.apple.provenance`) into `public-source.tar`, and the release stops with a message if such an entry that is not a tracked path ever reaches the archive; a tracked file whose name starts with `._` is still archived. This changes only archives cut after a checkout adopts this release: no already published release archive is re-cut. No change to the statement or signing format, and archives built on Linux are unchanged.

All of the above is code and docs only: no migration is added. A seed gets it by adopting 0.2.111; nothing here is live in any deployed seed until that seed adopts and deploys it.

## 0.2.110

### Business roster: a teammate erased before adoption stays erased

- Business settings: a team adapter can now implement the optional `retiredForms(email)` so a teammate an older release of the seed erased behind an opaque placeholder (a renamed roster row) is retired when a signed roster lists them by their real address alone, with no Business member id. The module matches the placeholder row to the listing before `gone` retires it, and digests the same forms when it screens a roster; before, only the placeholder and the Business id were tombstoned and such a listing was invited as a new person. An adapter that does not implement it behaves as before. No migration; `bs_retired` holds the same value-free digests. Nothing is live in any deployed seed until that seed adopts and implements the hook.

### Local sign-in and invitations say what is true

- A local run's sign-in page now says in plain words what it is (this app runs on your own computer; open it from the terminal where `rer dev` is running, or run `rer dev --as owner`, or `rer dev --as` an invited person's email) instead of naming `RER_OPEN`, and the local Lobby line says the same. `/auth/invite` returns `delivery: 'none'` when a development mail provider took the message and sent nothing, plus `signInUrl` for the key-gated local owner who sent it; a delivered invitation answers as before. The default seed's access panel no longer claims an invitation was sent when none was: it says no email was sent and shows the owner a link to open the invitation and the `rer dev --as <email>` command. The local key gate, its dev-credential rule and deployed sign-in are unchanged, and a seed gets this only by adopting it. Code only: no migration.
- Local one-click sign-in and its people list now refuse cross-site requests carrying only the gate cookie; same-site and key-header entry and OAuth session returns remain available. Code only, no migration; local runs only.

### CLI messages tell the truth

- The PATH step that makes a bare `rer` work in new terminals is no longer called "Optional" where the docs' later commands need it: the `rer dev` ready summary (a launch through `npx` rather than the installer), `rer cli path`, `rer --help` and the run page now say what the step is for. (The installer's closing step was fixed in 0.2.108.) Code and docs only.
- `rer deploy --dry-run` whose seed's own step stops (for example a seed's missing-inputs check run through `pnpm run`) printed that step's output twice, then pnpm's `ELIFECYCLE` and banner lines, a log path and an instruction to rerun without `--dry-run`. It now prints the output once, says which step stopped and that nothing was deployed, and names the same dry run to repeat. The exit code stays 1: the seed's step failed. A real deploy's output is unchanged. Code only.
- `rer doctor` on a set-up checkout no longer says to run `rer setup` (it uses the same set-up check `rer dev` and `rer describe` use), no longer lists the deploy kit's build-workflow inputs (`RER_PREPARE_*`, `RER_DEPLOY_*`) as missing local inputs, and names the seed's other deploy inputs only as "Optional for local use; needed to deploy", so a ready checkout exits 0. Code only.
- The dry run's "Needed for a real deploy" list named a mapped mail credential twice, as `SENDGRID_API_KEY (or SENDGRID_API_KEY)`, when a seed maps the shared `MAIL_API_KEY` binding to its provider's environment name. Each name now appears once. Code only.

All of the above is code and docs only: no migration is added. A seed gets it by adopting 0.2.110; nothing here is live in any deployed seed until that seed adopts and deploys it.

## 0.2.109

### `rer check` in a managed copy

- `rer check` no longer fails a managed copy for contract evidence it never carries. A managed copy is installed without the publisher's repository automation, so a `CONTRACT.md` clause citing a file under `.github/workflows/` or `.github/dependabot.yml` failed `CONTRACT.evidence.<ID>` with "is not in this checkout" (a first managed build of an installed seed failed this way on a workflow file). Those evidence paths are now skipped: the clause passes and its message says the path is publisher repository automation, skipped in a managed copy.
- The skip applies only when the checkout is positively a managed copy: it carries the platform's `rer-upstream.json` release record exactly as written (a regular file of at most 4 KiB, schema 1, with exactly the keys `repository`, `tag` and `commit`, each well-formed). The platform writes that record only when the installed source commit is a published release, so a managed copy installed from an untagged commit has no record and keeps the hard existence check for every evidence path. Every other evidence path in a managed copy, and every path in an authoring checkout (no record), stays a hard check as before.
- The seed command contract (`SEED-COMMAND-CONTRACT.md`, in the default seed and the export) describes the rule.
- Code only: no migration is added. A seed gets this by adopting 0.2.109; nothing here is live in any deployed seed until that seed adopts and deploys it.

## 0.2.108

### Installer PATH step

- After `curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev <owner/repo>` (or any supplied command except `business`), a later bare `rer` in a new terminal whose PATH lacks `~/.local/bin` failed with `rer: command not found`, and the installer only offered an "Optional" step inside the app. When `~/.local/bin` is not on the PATH the installer saw, its closing lines now give one required step: the `export PATH="$HOME/.local/bin:$PATH"` line to run and keep in the shell startup file, and `~/.local/bin/rer cli path` (the absolute launcher) for other shells, in place of the app's optional sentence (the installer sets `RER_INSTALLER_PATH_STEP`, which makes `rer dev` skip that sentence). The installer stays silent when `~/.local/bin` is already on PATH, edits no shell file, keeps the command's exit code, and leaves `business` commands free of shell advice.
- The one-line installer is served from the release asset (`install.sh` in the release), so a user gets this only once this release is published; runs of the installer from an older release are unchanged.
- The seed README template (`foundation/template` README.md and OPERATIONS.md, and the default seed's README.md and RUN-LOCALLY.md, with the exported RUN-LOCALLY.md) shows the same line beside its first bare `rer dev`. A seed gets that wording only by adopting it.
- Code and docs only: no migration is added. Nothing here is live in any deployed seed until that seed adopts and deploys it.

## 0.2.107

### Deploy mail notice and secret names

- `rer deploy` no longer says "Outbound email is off (MAIL_PROVIDER=none): no mail credential is bound" when mail secrets are bound. A seed lists its mail credential secrets in the new optional `mail.credentialSecretNames` (beside `mail.providers` in its deployment-spec declaration; a non-empty list, each name a secret the deployment declares, no duplicates, no values; `rer deploy` refuses a name the deployment does not declare). When any listed name is bound on the Worker, the deploy prints one line naming the bound secret names (never values) and saying outbound email is configured by them; when none is, the off line is unchanged, and a dry run says it did not read the bound secrets. rer does not guess mail secrets from name patterns, and a seed without the key is unchanged.
- rer's confirmation lines no longer redact secret names. `rer deploy --set-secret EMAIL_PROVIDER,...` printed `[REDACTED]_DOMAIN` when a secret's value (`mailgun`) or another name (`MAILGUN_SENDING_KEY`) matched part of a name. The lines that list names (set, unset, rotate, generated, reused, supplied, optional-unset, the mail notice) keep each name whole; values are still redacted everywhere, including in the text around the names.

### Business roster erasure

- Erasing an operator now also retires them from the Business-signed roster. In the same erasure transaction, `agentErasureStatements` deletes the person's `bs_team` row, removes their entry from the stored `bs_settings.document` (the verified payload; no signature is stored or re-signed), and redacts an editor identity in `bs_overrides`/`bs_audit` to the erasure marker; before, their name, email and operator id stayed there. A seed gets this only by declaring it: its erasure map must declare `agent_door_state` with `retire: { refs }`, and the erasure subject must carry `operatorPolicyRefs`. A seed whose map does not declare it keeps the old behaviour (the roster entry stays), so this release does not close the leak for a seed until that seed has adopted 0.2.107 and added the declaration. A seed without the agent door appends `rosterRetirementStatements(db, refs, { erasure_id })` to its own erasure transaction instead.
- Value-free digests in the new `bs_retired` table make the Business's next signed revision that still lists an erased person apply as retired: everyone else applies, they get no account, row or invitation, and the ack carries `retired: [email]`, until the Business sends a larger member `invite`.
- A person erased by an older release, whose roster row and stored document entry an old erasure left behind, is retired at runtime, not by a migration. A team adapter may return `gone` (the `operatorId`s of stored rows whose native identity no longer exists, by the adapter's own check); on the Business's next revision the Business-settings module writes the digests and invite number to `bs_retired`, purges the row and drops the document entry in that apply's batch, so a revision still listing them applies as retired instead of inviting them again. `auth.businessTeam` reports a stored operator it can no longer find (it answered `conflict` for that row before). An adapter that never returns `gone`, such as one bound to another accounts table, changes no stored row.
- This release is not code only: it adds migration `0044_business_retired.sql` (source `modules/business-settings/schema/0003_business_retired.sql`). It creates the table `bs_retired` and nothing else: no purge, no data rewrite, no row read or changed. Every seed with a Business roster must copy it into its own forward migration sequence and land it; without it person erasure refuses with `business_roster_missing_table:bs_retired` and a revision that lists team members refuses. Seeds get all of this by adopting 0.2.107, landing the migration and declaring the erasure refs; none of it is live in any deployed seed until that seed adopts and deploys it.

## 0.2.106

### `rer deploy --dry-run`

- `rer deploy --dry-run` no longer fails after a validated seed hook when the declaration the hook names is a stand-in (for example Lamp's `hosted-check.json`, which has no `version`). rer's own `local-plan` after the hook now runs only when the hook returned a kit `state`; a real deploy and the kit's `ownerPlan` are unchanged.
- `rer deploy --dry-run` prints one rer completion line, `deploy: local dry run complete; ...`, only after rer's own plan step (or its skip) succeeded, so a hook's own completion line is no longer the last word before a failure. A failure in that step now says `Failed at plan the deploy locally` and, under `--dry-run`, no longer tells you to inspect a deployment record that does not exist.
- A passing `rer deploy --dry-run` now lists `owner name (--owner-name or rer setup)` under what a real deploy needs, unless a saved answer or a held owner claim exists, because the first real deploy stops without one (exit 3).

### Owner-mode deploys and sign-in

- Retiring the setup token (or any `--unset-secret`/`--set-secret` change) no longer fails and leaves the change pending when Cloudflare's Worker deployments or versions answer is momentarily partial. Owner-mode settling now replays such a read within the same bounded window as account lists; a read that stays partial still fails with `provider-partial-list` and never records the change as settled. This also applies to `rer signin` and to the settle step before a deploy.
- `rer deploy` with a custom deploy hook now settles a secret change an earlier run left pending, reading the live Worker version back, before it runs the hook, so the hook sees the true deployment record. This applies when an earlier deploy left a deployment record; a first deploy has nothing to settle. If the change cannot be settled the deploy fails before the hook runs.
- `rer signin` prints the link at the deployment's recorded origin (a custom domain) instead of always the workers.dev address. The link stays single-use, valid for 15 minutes, and is printed once.
- Code only: no migration is added. Seeds get these fixes by adopting 0.2.106.

## 0.2.105

### Business authority and relay privacy

- A Business-sponsored approval saved by an agent door older than rer 0.2.96 (its persisted principal has no `source`) no longer executes after its Business stops. Approval execution now treats a saved principal with no `source`, a non-embedded door and a consent id as Business-admitted, so it is refused as `sponsor_unavailable` once the Business stops or its stop state is unreadable, like an approval saved with a `source`. Local approvals (no `consent`) and embedded approvals are unchanged.
- Code only: no migration is added, and the 0.2.104 migration `0043` is unchanged. Seeds adopting 0.2.105 get this refusal without tagging their saved approval rows.

## 0.2.104

### Business authority and relay privacy

- Business token admission, `person:`/`role:` approver and reviewer references, held Business calls and signed decision-relay pulls now share one fail-closed stop check. They require `people.businessStopped()` to positively return `false`; a missing or non-function reader, a thrown or rejected read, or any other answer refuses Business authority. Tokens receive 401, references match nobody, held calls refuse `sponsor_unavailable`, and relay pulls return empty 404. Adoption conformance covers all four paths after signed detachment with the old policy and trust retained.
- Approval execution audits inherit their original decision's Business relay membership, including no membership, so an old Business's approval cannot enter a newly paired Business's feed. Forward migration `default-seed/migrations/core/0043_agent_door_relay_privacy.sql` replaces the old triggers and removes only provable cross-Business execution memberships while preserving every audit; the current schema in `modules/agent-door/schema/agent-door.sql` includes the corrected triggers.
- Adopting seeds, including Pencil and HappyToHelp, must copy migration 0043 into their own forward migration sequence and implement `people.businessStopped()` from their durable Business stop state. Without a reader that positively returns `false` while running, every Business token, Business `person:`/`role:` reference, held Business call and relay pull is refused. Base's `operatorAuthPeople` already reads durable `bs_settings.stopped`; custom adapters must supply the equivalent reader. Keep `sponsor()` resolving subjects after a stop so signed policy remains adoptable.

### Container archive policies

- `rer export --platform container` and `rer import --platform container` now honour a seed-owned `policyModule`, including executable redaction and restore validation. The module and its imports are compiled without evaluating policy code in the CLI, then run in the isolated transfer process with real D1 and bucket adapters. Archives carry no executable policy or policy entry point. After upgrading rer, rebuild any container image built by an earlier rer with `rer build --platform container` before using container export or import with a `policyModule`.

## 0.2.103

### Fixes

- Preview no longer fails to start when Wrangler prints stdout banners about `.dev.vars` or experimental features. The preview runtime reads its resolved Worker configuration from a dedicated pipe instead of parsing the planner child's entire stdout as JSON.

### Repository tooling

- Base CI's actionlint and Gitleaks installers retry failed downloads within a ten-minute retry window, cap each attempt at 60 seconds, and report the last HTTP status and curl exit code on failure. Pinned versions and checksum verification are unchanged. These repository-only scripts are not shipped in the rer package.

## 0.2.102

### Fixes

- Deploy no longer reports a completed D1 migration as failed when a poll after an active ingest answers "Not currently importing anything." It accepts that answer only when the migration ledger has exactly one row for that migration, marked `applied` with the expected SHA-256. A missing, unapplied or mismatched row, or a failed ledger read, keeps the `d1-import-failed` refusal.
- Import apply prefetch reads bounded windows of entries that can still publish in the current call, sizing each window against the 1,000-effect cap and a quarter of the remaining publication budget, always including the next entry. It resizes later windows against actual read usage. Request-budget exhaustion inside a bulk read ends the gather like the existing reserve stop; other bulk-read errors still discard the snapshot and use individual reads. The documented budget-boundary behavior from 0.2.101 is unchanged: saved reads can advance a call's checkpoint or surface a later entry's refusal one call earlier, with the same error code and text; that refusal publishes none of the gathered entries and leaves the last consistent durable checkpoint (`modules/import-kit/src/d1/README.md`).
- Resumable erasure defers a redaction step to a fresh request when earlier attempts have spent the current request's budget and the step cannot shrink further. It returns a `redacting` continuation instead of throwing `IMPORT_D1_REQUEST_LIMIT`, so a People erasure whose step fits a fresh request can continue. A smallest step that cannot fit on its first attempt still refuses.

## 0.2.101

### Person erasure keeps other people's agent-door records

- Data-safety fix: erasing a person could also remove agent-door records that belong to other people. The agent-door erasure matcher in the default seed and the Penny artifact map matched a person's identifiers and personal text literals as bare substrings (Penny's map for every subject, the default seed for text literals), so a short identifier, or one that occurs inside a longer identifier, a path segment or another person's text, selected unrelated calls, approvals, reviews, audit rows and events. The matcher now searches only decoded string values (never JSON keys or numbers) and requires a token boundary on both sides of every hit, including a later hit after an embedded one. Short identifiers keep version and URI tokens such as `1.0` whole; identifiers of eight or more characters, and email addresses, can also be separated at path segments. The selected decision set is resolved once per audit row. A seed or edition receives the fix only by taking this source: do not use People erase on live data with an earlier release.

### Import apply reads in sets

- `D1TargetAdapter` gains optional `readMany(database, destination, keys)` and, for private-transport adapters, `stagingReadMany`. Each returns what the same number of single reads would, in key order, including duplicate keys and missing rows; reads only the selected keys; and keeps the adapter's native decoding and exact before-read guards. An adapter without them keeps individual reads, any bulk-read error discards the snapshot and uses that path, and an inherited bulk method must preserve an overridden single read or throw. The default seed's people target implements `readMany`.
- Each apply transaction reads its entries' source ownership, native rows and predecessor provenance as three set reads, chunked to the D1 variable limit, instead of reading per entry. On the 14,770-entry replay, apply round trips fall from 61,695 to 19,764 and entry reads from 44,310 to 2,379. One documented difference at the budget boundary: saved read budget can advance a budget-limited call's checkpoint, or surface a later entry's refusal one call earlier, with the same error code and text; such a refusal publishes none of the gathered entries and leaves the job at its last consistent durable checkpoint (`modules/import-kit/src/d1/README.md`). The D1 query limits now live in `modules/d1-transport/limits.mjs`, and the native demo bundle carries that module.
- The import credential check no longer stops a whole import on free text that merely starts like a URL (for example `http:// see below`). A string that does not parse yields no user name and still goes through the raw query-key scans; strings that parse are checked exactly as before.

### Business is light

- Business is light: `rer business` keeps pairing, token, scan, setup, run, next, answer, status and disconnect, and no longer exports from old tools. `vendor-key` and `legacy-package` are gone with the Sentry, PagerDuty, Sorry, UptimeRobot, Calendly and Zendesk exporters and the export, catch-up and archive tasks: each seed imports in its own Move in page. `rer business next` names a seed's Move in page, what it takes and how to export, `rer business done ID --note TEXT` finishes the step, and `run` reports a step kind it does not know instead of failing. A read-only key stored by an earlier rer is still removed by `disconnect`.
- This removes what 0.2.100 added to the import door and Business: the logical package transport (`rer-door-package/1`, the `package` source option and segment assembly), the opt-in bounded-wave protocol with its grant actions and schema, the local legacy package registration and transfer, and the Zendesk exporter. This release carries no migration for the bounded-wave schema an adopter may have taken from 0.2.100.
- `importers.json` has a version 2: each row declares the seed's Move in path (`moveIn`), what it takes (`accepts`: file, key, address) and how to export (`export`), with `status` and `evidence` optional, and the file may name the seed's own import format. Version 1 files stay valid. `rer business next` prints that format link, including a GitHub link pinned to a commit.
- `rer business setup --confirm-demo` now only creates (or reuses) the synthetic demo company's Business and saves its profile; it provisions no seeds and calls no demo routes, and `--wait-seconds` is gone. Its receipt is `{business_id, name, default_hosting, created, profile}`.
- The computer-awake choice is still recorded, and the CLI now says plainly that nothing keeps the computer awake because rer runs no exports.

### Sign-in address in help

- Top-level, companion pairing and Business setup, next and done help now name the app sign-in address for invited people, https://app.runeditrun.com, which is also the default Business origin.

## 0.2.100

### Deploy with outbound email explicitly off

- `rer deploy` and `rer deploy --dry-run` accept explicit `MAIL_PROVIDER=none` only when the seed's adapter declares `mailOffSignIn`, naming its sign-in command without mail. They bind no mail credential and name the hosted sign-in command and environment. Missing mail configuration is still refused; `none` with a sending credential, account or relay binding is refused before build or upload. The seed owns its behavior with mail off; turning mail on later uses the documented provider inputs and `rer deploy --set-secret`.

### Import transport and opt-in bounded waves

- The import door supports a logical package whose files travel in bounded, verified segments. Completed-file hashes, declared aggregate counts and existing source/native quotas are checked before planning; refused packages withdraw their segment custody. Segment transport does not approve an import or raise a quota.
- Opt-in complete-parent imports can prepare, seal and approve ordered bounded waves, preserving parent lineage, complete membership and native before-images. Unchanged catch-up dispositions and completed reversal retries remain stable; concurrent parent preparation fences reversal. Adopters supply their source/native integrations and a new numbered migration for the additive bounded-wave schema. The reference includes the schema; no edition adoption, live migration, import or cutover is claimed.
- Business can register a verified local legacy package and transfer its exact files to the granted import door. The accepted Zendesk exporter captures paginated people, tickets, comments, attachments and Guide content into the documented package, with bounded read-only transport, credential removal and resumable checkpoints. These are the inherited accepted package, bounded-wave and Zendesk changes; this release adds no further Business command changes.

### Startup, approval replay and deployment recovery

- Setup and dev let the managed Vite listener use its finite startup budget instead of stopping at 60 seconds. Custom start targets retain their declared deadlines; a missing listener announcement reports elapsed and allowed time with startup-log guidance.
- Legacy MCP tool calls held for approval return their generated `requestState` alongside `approval_required`, so retrying an approved read resumes the original operation without asking for a second approval.
- `rer deploy --site` retries a changing or partial Cloudflare list from page one up to three times, waiting 20 seconds between failed reads. It discards incomplete snapshots, never replays deploy writes, preserves other refusals and stops waiting on cancellation.
- Publication scans retain value-free worker, report, version-stamping and cleanup failure diagnostics. Cleanup and version-stamping failures still refuse publication; diagnostic handling does not turn a failed scan into a pass.

## 0.2.99

### Agents wait for the owner instead of failing

- `rer business run` now waits when a catch-up needs the owner's approval, or when an export needs an input the owner has not confirmed yet. It prints the platform's message and where the owner acts in Business (for a catch-up, the approval; for an export, the vendor's step, such as confirming the address or the export details), and it does not hand the task back.
- `rer business run --once` exits 0 when it stops at one of these waits. A continuous `rer business run` keeps running, checks in again every 25 seconds, and picks the work up after the owner acts. A wait clears once Business no longer lists the task as waiting (cancelled, completed or taken by another computer).
- Every other refusal behaves as before: a 403, a 500 and any other 409 fail or retry exactly as before.

### Plainer words

- A vendor export that is missing an input now says it is waiting for the owner (it used to say the task was released as paused) and names the right thing per vendor: Sentry's organization and export window, PagerDuty's export window, Sorry's status page address, and for Calendly that its folder of files needs to be shared with Business. The owner step printed by `rer business run` follows the vendor too: confirm the address for Sorry, the export details for Sentry and PagerDuty.
- `rer business next` now tells you to run `rer business run --once` when there is work ready, and after a vendor key step.

### Small connect fixes

- A pairing response whose code is not text is refused.
- Two `rer business connect --business ID` runs in the same state folder can no longer start two pairings: the second waits, then resumes the saved pairing.
- A failure before a pairing starts no longer says the pairing code still works when no code exists yet; the `--code` flow keeps that line.
- `rer business connect --origin URL` with an origin that is not https, and without `--code`, names the origin rule again.
- The README and the code comment no longer promise a date for removing `--code`; it is planned for a later release. Nothing in 0.2.99 changes the `--code` path.

## 0.2.98

### Connecting a computer to a Business

- `rer business connect` now pairs like a TV. Run `rer business connect --business ID [--origin URL] [--timeout SECONDS]`: the computer starts the pairing and prints two fixed lines first, `Code: WDJB-MJHT` and `Approve at: <origin>/business/ID/pair#WDJB-MJHT`. Show the owner both lines. The owner opens the link signed in as an owner of that Business, checks the code and approves there; the computer polls and receives its credential once. Nothing is pasted back into an agent chat, and the code travels in the link's fragment, so it is not sent in a request URL.
- The command never prompts and needs no terminal. It checks that it can write its state folder and that OS credential storage accepts a write before it starts. Credentials stay in macOS Keychain or Linux Secret Service as before. A state folder already connected to a different origin or Business is refused: disconnect first or use a separate `RER_BUSINESS_STATE_DIR`.
- Exit code 75 means still waiting: `--timeout` (0 to 900 seconds) ran out before the owner approved and the pairing is kept. Run the same command again: it prints the same code and link and resumes the saved pairing. Without `--timeout` it waits until the pairing ends. Exit 0 means the credential is stored and the server has seen the computer; 1 means the pairing was refused, expired, already used or failed; 2 means bad usage; Ctrl-C and SIGTERM keep the pairing and exit 130 and 143.
- `rer business connect --code CODE` (the browser-created code with a six-digit confirmation number) works unchanged in this release. It cannot be combined with `--business` or `--timeout`.

### The private dev sign-in key in captured logs

- `rer dev` no longer writes the owner's private dev sign-in key (`rer-dev=<key>`) into rer's captured files: `server.log`, `reuse.log`, `launch.log` and the launch events. Every launch capture writer goes through the shared redaction, including keys in JSON field names and values, keys wrapped across lines and URL-encoded keys. The detached capture owner now stays alive with the server so its output stays redacted for the server's whole run. The private sign-in link is still delivered to the caller, read from `.rer/local` only at hand-off.
- `rer setup <owner/repo>` writes its `launch.log` through the same redaction, also when setup fails.
- Captured output that mixes text and JSON progress lines is written in order: JSON events are no longer glued onto a held text tail.

### Owner claim after setup

- A seed whose hidden setup token has been retired no longer loses sign-in. Before, the owner-claim module answered 503 `invalid_configuration` for every route once the setup token was gone, so seeds that build the claim handler on every request (such as Lamp, Balm, Cabin, Lanyard and Willow) answered errors on owner sessions and all other auth routes after setup. Now owner sessions and the other auth routes keep working, and only `/auth/owner-claim` answers 409 `claim_unavailable`, for every method. Origin, email and database checks, signature checks and claim replay protection are unchanged.
- A refreshing seed refreshes to 0.2.98 to receive this; it needs no seed code edit for this part. `modules/owner-claim/README.md` now says the handler is safe to construct per request.

## 0.2.97

### Seed-door decision relay

- The relay's page sizing work is now bounded: each page is sized from the decisions it holds without rebuilding the whole page for every candidate, and page edges, cursor and `more` stay identical to before.
- Business custody is documented where adopters read it. For each relayed decision the Business holds only the 17-key public projection, including raw resource URIs for records the decision touched, readable only by the owner of the Business. Erasing the record purges the live projection through the next tombstone pull; unpairing, re-pairing or stopping the seed purges that installation's Business copy. The seed keeps no additional copy beyond its own audit and the bounded relay feed (one row per decision). Adopters record this external custody store in their erasure reporting.

### Upgrading a seed that already adopted the agent door

- `modules/agent-door/ADOPTING.md` has a documented upgrade path for a copy at an earlier schema, from `rer-v0.2.93`, `rer-v0.2.94`, `rer-v0.2.95` or `rer-v0.2.96`: a table of the additive SQL each starting release needs, checked with `PRAGMA table_info` before it is written, and put in one new numbered migration. A seed that applied only the relay migration on an older schema fails `BASE-AGENT-009.relay.count`, because tool admission reads `agent_door_calls.expires_at`. A frozen-schema upgrade test executes the documented SQL against the tagged 0.2.93, 0.2.95 and 0.2.96 schemas and compares the result with the schema applied fresh.

### Conformance

- Agent-door conformance accepts completed native continuation replays linked to their original work. Before, a replayed delivery step was refused, which kept seeds with native delivery steps failing `rer verify`. A replay must link an earlier completed original with the same agent, sponsor, consent, client, operation, tool, native item, public key, classes and target; changed identities, item keys, effect facts or policy evidence are still rejected. Its current policy is checked independently, and erased evidence still needs the verifier's pre-erasure snapshot.

### Erasing an operator

- Erasing an operator now retires the policy person references to them instead of editing the signed policy. Each exact reference in unsigned local policy and in stored copies becomes the marker `person:erased:<erasure_id>`, which matches nobody; a concurrent write by a peer can never store the raw reference. Required approvals stay pending until they expire, and retirement never drops an approver or changes the local revision.
- The one signed Business policy envelope is kept as delivered, because the seed cannot edit or re-sign it, only until the Business delivers a policy that no longer names the reference. The seed also keeps a value-free, domain-separated SHA-256 suppression digest and the erasure marker so the retirement holds across later deliveries and archive restore; no name, email or phone is stored. Later deliveries that still name the retired person do not darken the door. Report both retained items under `BASE-DATA-006`.
- Agents shows a replacement notice when a retired approver or reviewer is still in force (`policy.pending_retirement` in `GET /agents/api/state`), linking to the Business policy when paired or to the local editor. The Business must deliver a policy without the reference; in local policy the marker stays until the owner chooses a replacement.
- Every seed that refreshes to 0.2.97 must land migration `0041_agent_retired_refs.sql` (the `agent_door_retired_refs` table; it travels in installation archives, so do not add it to portability exclusions) and list that table in the native artifact map as the reference seed does; without both, writes naming `person:` references and person erasure fail. Retirement itself is automatic for the declared tables. A seed that erases operators must also declare `agent_door_state` with `retire: { refs: 'policyRefs' }`, pass `subject.policyRefs` from `operatorPolicyRefs`, and put `agentErasureStatements` (which includes the portability checkpoint, even for retirement alone) in the same native erasure batch. Recipe: `modules/agent-door/ADOPTING.md`.

## 0.2.96

### Business stop

- A stopped or detached Business (signed `detached:true` or the owner's stop) ends every Business-derived authority in the agent door. No Business access token is admitted for any subject, and calls a Business token held for approval or left waiting for admission are refused as `sponsor_unavailable` without a native effect, so approvals held before the stop do not execute after it. `person:` and `role:` approver and reviewer refs match nobody. Seed credentials, native sessions, embedded invocation, `sponsor` refs and the subject mapping are unchanged, so signed policy naming Business people is still adopted and its Pause and revoked lists apply.
- `PeopleAdapter` gains an optional `businessStopped()` that custom adapters should implement; `Principal` records its admission `source`. Agent conformance proves `BASE-AGENT-004.6` on the seed side (`004.6.seed-*`) and, when the driver can unpair, `BASE-AGENT-004.7`; `rer verify` unpairs by re-serving the same installation without its owner-claim and Business trust bindings.

### Business carry and scan

- `rer business` connect, next and run carry the Business profile into the first-party checkouts that `rer list` shows in the current or original pairing folder, including stopped apps, as well as running and previously carried apps. A checkout that `rer list` shows as not set up is not written to; it is named with its reason, and a folder with no apps gets a next step.
- A scan that failed on this computer is told apart from a wait for the owner's consent: run and next point to **Retry** on **Your tools** instead of asking for consent again, and report an allowed scan that is still running or finished.
- Commands that Business output suggests echo how `rer` was invoked: the installed `rer`, `npx -y @runeditrun/rer`, or the launcher path `install.sh` ran.
- Each Business on an origin keeps its own device credential, so a second Business no longer overwrites the first and disconnect revokes each one. An older per-origin credential is found through its original pairing record and revoked once.
- The carry summary prints once for an unchanged result instead of repeating at each check-in of a long-running `rer business run`; skipped-checkout reasons print with it.

### Setup output

- `rer setup` prints the local D1 migrations it applied once, from the durable ledger, instead of repeating Wrangler's full migration table after each migration.

### Shared duties clause check

- `rer door clauses --check` skips the same inherited duties as `--write` when the seed's `## Shared duties (Base)` table lists them, and names only missing or stale unlisted clauses. Without that table it still checks all thirteen duties. `--write` still requires the table.
- Contract-document coverage treats a generated view headed by a seed's `scripts/contract-docs` generator as generated.

### Run page

- The "Run it yourself" path on the /run page is badged "On your computer" instead of "100% free".

### Seed-door decision relay

- Add the signed Business decision pull at `/api/rer/agent-decisions`, with bounded public audit projections, erasure-aware feed triggers and default-seed migration 0040. Business stop and pairing checks refuse with empty 404s. Seeds that refresh to 0.2.96 must land the relay migration (copy `0040_agent_door_relay.sql`), the `POST /api/rer/agent-decisions` route line and the `agent_door_relay` erasure-map entry in the same commit: until they do, `rer verify` fails `BASE-AGENT-009.relay`. Recipe: `modules/agent-door/ADOPTING.md`. The route ships dark: the Business sees nothing until it starts pulling, but the migration's table and triggers record decisions from adoption.

## 0.2.95

### Native agent erasure and safe replay

- Native subject erasure now covers mapped agent-door payloads together with the subject, including identifier-linked proposals and recorded-name and colon mentions. Value-free decision custody and secret-keyed replay refusal aliases are retained only for the fixed 30-day completion window, and replay aliases are excluded from archives.
- Known limit, accepted 30 Oct 2026: a numeric-only recorded name such as `1` also redacts unrelated text such as `1:30 PM`. Erasure fails closed rather than leaving the name behind.
- Adopters append the custody and window schema in their own new migrations (Base's reference migrations are `0038_agent_erasure_custody.sql` and `0039_agent_replay_window.sql`), map every installed agent table and column into their existing native erasure transaction, reuse the installation secret and fence, and schedule `expireReplayCalls`. Recipe: `modules/agent-door/ADOPTING.md`. Seed acceptance is not promoted automatically.

### MCP clients and native admission

- The agent door accepts the June 2025 MCP protocol alongside November 2025 and July 2026. It authenticates before validating the protocol, accepts a body-only `initialize`, and treats headerless stateless requests as June 2025. Modern clients keep consistent version, method and name metadata.
- Concurrent native admissions wait for the bounded policy slot and recheck current authority and policy before any effect.
- Narrowing injection conformance requires `invalid_arguments`. Declared disposable queue producers can be failed and restored before enqueue. Refresh the complete shared door and conformance dependency set. Sources: `modules/agent-door/README.md`, `modules/agent-door/ADOPTING.md`, `cli/hosted-queue-producers.mjs`.

### Preserved data import and undo

- Large preserved-data undo and undo-report resume operations (tens of thousands of effects) now complete within the D1 transport limit with their atomic guarantees unchanged. The complete atomic snapshot for `readD1PersistedImport` exports retains its existing 2 MiB transport cap; oversized exports still refuse with `ImportSizeLimitError` naming `targetKinds`.

### Spool native-Wrangler history restore

- Optional seed-owned build evidence now supports a plain `d1_migrations` ledger only when its names select an exact ordered file prefix whose replay reproduces the complete live schema. Unknown, gapped or reordered history and schema drift refuse before any restore write. Archive history still needs its own authenticated proof, and no historical hashes are invented or backfilled.
- Adopt `legacyMigrationEvidence()` from `@runeditrun/rer/portability-evidence` in existing Vite plugins, import `virtual:rer-legacy-migration-evidence` in the archive server adapter, and pass `migrations: () => workerMigrations(db, policy, evidence)` to `createPortability`. Retain the reviewed applied migration files, refresh helpers and copied portability runtime together, and retain one service through the initial upload. Recipe: `modules/portability/README.md`. This is Base support; Spool's published-package restore proof is reported separately.

### Source refresh and recovery

- `rer refresh-base` closes the dependencies imported by retained seed modules, includes the deploy-kit JSONC and migration-directory helpers, and refuses undeclared retained dependencies before any write.
- Refresh from a full immutable commit SHA, an extracted `--base-archive DIR`, or authenticated `--from-api` reads. A tag name is not accepted as `--ref`; resolve it first with `git rev-parse 'rer-v0.2.95^{commit}'`. Archive source identity is caller-supplied and cannot prove missing historical ancestry; API reads use checked immutable objects. See `edition-authoring/ADOPTING.md` and `edition-authoring/README.md`.

### Shared duties clause handling

- `rer door clauses --write` requires a `## Shared duties (Base)` table with a `Base duty` column and skips the inherited duties listed there, preserving existing status, evidence, gap and judgment. Read-only `--check` still inspects clause definitions, including listed duties.
- Review the generated contract views and regenerate the seed's source lock last. A seed's rows have not passed merely because Base delivered the duties. Commands and behavior: `modules/agent-door/ADOPTING.md`.

### Previously carried local checkouts

- Business check-in refreshes the existing carry in stopped checkouts as well as live ones, keeping the identity and private-file checks and the prior carry when a refresh is refused. Update the installed CLI and use the existing supervisor check-in; there is no new connect authority and no claim that an app has applied the carry.
- Follow-up: N-07's four minor follow-ups remain later work and are not part of this release.

## 0.2.94

- Include the shared checkout-history validator in the documented portability runtime copy, preserving self-contained Worker and CLI adoption.

- Business connect, next and run report the local Business name file written without claiming an app has already applied it.
- Explain the signed-in session file in Business setup help, give connect and token their own usage, and show the Business help path after install.sh.
- On occupied ports, suggest moving the checkout with `rer setup --port` and reserve server stop advice for this checkout's own registered server; omit kill commands for unmanaged processes.

- Let archive-owning Workers verify legacy migration ledgers through optional seed-owned build evidence, using the library door's existing validation and restore guards.

- Diagnose misbound application ports from declared bindings and socket ownership without sending HTTP health requests to auxiliary runtime listeners during startup.

- Share the guarded disposable host writer with isolated, named insert-only history fixtures. Native phase preparation can age native history, run scheduled work and hold queue deliveries; atomic guards protect every agent-door table while owner initialization stays read-only.

- Add an optional native company-policy decision hook to the shared agent door. Allow retains class policy; hold uses its signed-in, revision-bound approval flow; deny refuses before effects. Native decisions are audited, rechecked on retries and approval execution, and cannot bypass policy, Pause or native authority.

- Retain native continuation identity and current policy evidence in private audit when an identity-matched originating operation is still running; keep the operation_mismatch response and execution refusal unchanged.

- Admit explicitly declared agent-verification public hosts from the selected deployment's hostname variables, preserving their URL and Host through disposable ingress while refusing undeclared hosts. One-host verification keeps its existing origin.

- Contract document generation can verify a committed historical anchor record in snapshots and shallow checkouts. Missing history without a record and tampered records still refuse; full-history checkouts need no record.

- Integrated inputs: hist-1 (repaired by hist-3), injkey-1, migdir-2, sponsor-1, hostedpub-1, lamp-anchoredhist-1, lamp-dualhost-2, contaudit-2, hh-companypolicy-1, mango-fixtures-2, onboarding-probe-1, spool-workerlegacy-2, and ux57-cli-1.

- Supply required declared public inputs only inside hosted-output verification, using setup defaults and disposable stand-ins when unset. Preserve configured public values and leave optional integrations unconfigured; deployment declarations and built artifacts are unchanged.

- Give each additional Business sponsor verifier initializer its own captured-mail reader, with the owner's existing provider, size, count and age limits. Native invitation confirmation can complete without exposing another principal's mail.

- Package deploy migrations from the seed's declared `DB.migrations_dir`, sharing the native archive lookup; undeclared seeds retain `migrations/core` and their existing package bytes.

- Reuse the original admission key when resolving agent-door injection arguments, so once-only native preparation is replayed without a second effect.

- Follow literal import.meta.url resources, including Worker and SharedWorker URLs, when refusing production references to declared history fixtures; keep authoring module-import closure unchanged.

- Let seeds declare an isolated, test-only history fixture before named agent-door journey steps. Only allowlisted INSERT statements reach fresh disposable databases; protected tables and target triggers are refused, production imports fail closed, and the normal state reader and clock remain unchanged.

## 0.2.93

- Integrated inputs: deploydry-2 (HappyToHelp dry-run hook dispatch and unchecked-provider receipt), ledgertok-2 (HappyToHelp ledger refusal identities), adoptdoc-1 (safe adoption examples), reslink-1 (native record-link conformance), copy-1 (product-led optional homepage copy), and handset-history-1 (historical claim context).

- Preserve Handset history screen, backing and time context during contract claim conversion; explicit clause links alone determine current product mappings and historical judgments remain unchanged.

- Lead seed homepage heroes with what the product does for its owner, keeping free/open-source copy secondary. Optional plain-text `RunData.leadLine` supplies the composed homepage heading and the Run page introduction; omitting it preserves existing HTML and needs no seed migration.

- Agent-door conformance requires a record-write resource fixture when a writable door offers resources. BASE-AGENT-003 acceptance 4 now rejects missing or foreign links and checks the written JSON state through the same door's resources/read; approval-gated reads still withhold content.

- Reword agent-door verification path and binding examples, plus erasure column and OIDC method examples, to avoid credential-shaped quoted assignments while preserving their meaning.

- Restore identity suffixes in migration-history refusal tokens for pending checkout files, mixed Platform ledgers and checkout-owned migration identities, retaining constant adapter error codes, exit statuses and recovery guidance. Deliberately leave `migration_ledger:unknown:initial-page.sql` unrestored when it has no checkout provenance: the privacy contract excludes unchecked ledger values from diagnostics.

- Restore seed offline deploy hooks for `rer deploy --dry-run`. Hook and generic dry-run receipts include `providerChecked: false`, and local preflight keeps listing missing real-deploy inputs without contacting Cloudflare.
- Preserve local plans and defer missing production owner inputs when running seed dry-run hooks. Legacy hooks using the deployment kit stay offline; real deployments retain their owner preflight refusals.

## 0.2.92

- Renew the verifier's adopted policy before requests without changing its authority or lifetime; equal-sequence adoption may change only issue and expiry times.

- Inkwell transient-snapshot restore: restore fresh archives containing schema objects on policy-excluded transient tables absent from the destination, while retaining durable schema and original archive digest verification.

- Agent tools may opt into `exposure: 'invoke'` for native worker admission, hidden from MCP discovery, calls, tool-list subscriptions and unshared OAuth scopes while retaining full invoke policy, identity, replay and audit checks.

- Spool legacy archive restore: verify hashed legacy v2 ledgers through the Node library restore door before durable staging; admit migration data repeated by its surviving restore-commit trigger. Worker build-time evidence remains pending.

## 0.2.91

- Security: the agent door refuses a Business access token whose email is no longer its subject's current native email, with the same HTTP 401 and no effect as an unknown or inactive sponsor, so a token no longer outlives a change of address.
- Probe sponsor admission with verifier-signed access tokens for an unknown subject and a known subject with a changed email. Native negative-phase fixtures may declare `sponsors: {inactive: {sub,email}, excluded: {sub,email}}` for lifecycle-prepared persons. Each probe requires a typed HTTP 401/403 refusal and an unchanged native witness; omitted states are reported as undeclared without passing points. Fixtures receive no signing authority and failure diagnostics omit their values and identities. See `modules/agent-door/ADOPTING.md`.
- Additional `verification.sponsors` may declare `negativeOnly: true` when their native subjects must be registered for these probes. Their normal initialization and Business binding still run; successful cross-sponsor journeys remain required for regular sponsors.

- Account for linked native continuations and refused approval executions in agent-door audit conformance without shifting later harness rows; unrelated or policy-inconsistent extra rows still fail.

- Refuse continuation tools under unset, removed or unavailable policy and Business Pause before validating or resolving native continuation items, retaining current scope, revocation and once-only execution checks.

- Pass the disposable state reader and current verifier time to conformance phase fixtures and native step hooks. Database refusals retain a typed, redacted diagnostic; writable backdated history remains pending at the hosted state boundary.

- Audit native refusals under review policy by their refused outcome, matching returned code and absence of a review; retain linked reviews for completed effects and reject changes in bracketing native witnesses.

- Run a contained `verification.agent.initializer` once per chosen conformance agent ID, before its first public-door phase, using only the sponsor's session-bound native request and disposable mail/fixture controls. Invalid declarations refuse before installation and failures use a fixed diagnostic.

- Resource adapters now receive consent and operation identity; a resource that changes between check and read refuses `resource_changed`.

- For the 0.2.91 seed refresh, relock run-uptime (workflow lines 98, 256) and run-happytohelp (47, 170): drop `github.run_attempt` from shared build artifact names, use `<seed>-verify-build-<sha>-<run_id>` for both upload and download, and add `overwrite: true` to the upload. Verify's workflow guard rejects attempt-qualified downloads and their shared uploads; apply the same patch to any seed with this pattern on its next refresh. See `export/VERIFY-WORKFLOW.md`.

## 0.2.90

- Withhold optional copied Base modules and workflow helpers whose required packages the edition has not declared. Refresh preserves supported dependency closure and explains the package declaration needed to opt in.
- Retain approved mutation outcomes and original effect facts through restore, schedule, grant, role and consumed-draft retries while rechecking current native authority, scope, pause, policy and proof. Changed arguments still conflict; read-only replay retains current native visibility.
- Keep signing command ordering safe when an identical concurrent command consumes its intent before the next read. Conformance accepts older receipts without a `decision` field while checking their original decision identity.
- Known limitation (A1, deferred): an approved native DELETE retried with its original key can return `not_found` when its classifier re-reads the deleted target. Authority-preserving replay for deleted targets follows; see `ADOPTING.md`.
- Make agent owner pages readable with names, action facts in sentences, local times and 44px touch targets, retaining approval, review and native authorization boundaries.

## 0.2.89

- Publication email hygiene recognizes parsed dependency package contact metadata and registry deprecation notices in pnpm, npm and Yarn lockfiles. Comments, custom keys, repository author fields, source files and secret checks retain their findings; no address allowlist is needed. This scanner source update can be adopted independently of a launcher package release.

- Re-execute completed read-only approval replays under current native grants, so aggregate reads cannot disclose rows retained before client revocation. Native empty results and refusals replace cached payloads; unchanged visibility retains the result and approval receipt. Mutation replays still execute their effect once.

- Leave optional deploy secrets unconfigured during hosted output and agent-door verification unless they declare a nonempty `verifyStandIn`. This prevents invented SSO endpoints from causing HTTP 500 before signed owner bootstrap. Required and explicitly selected stand-ins remain; public-door coverage retains invalid-signature and replay refusals. See `ADOPTING.md`.

- Verify legacy v2 backups at their recorded migration schema before applying the additive bridge or a declared row upgrade. Missing or unknown history, schema drift and altered archive digests remain refused before staging.

- Reconstruct excluded-table objects omitted by older v2 inventories only when recorded replay proves that historical inventory and the complete live destination. Unrecorded excluded objects remain refused.

## 0.2.88

- Agent doors can declare the mandatory tools/policy/pause/audit/idempotency core plus events, resources, prompts and subscriptions. Discovery and conformance report declared, refused and unscoped families; omitted supported capabilities are hidden and return typed refusals. Core authorization and security checks remain mandatory, and absent declarations retain the legacy full requirements. Other lifecycle families remain explicitly unscoped with their existing checks intact.

- `rer refresh-base` now gives complete recovery steps when refreshed import-kit

- Refuse resource subscriptions when resources are undeclared, retaining native visibility readers for declared event filtering. Preserve unknown journey tools for validation and return typed tool_not_found errors for unknown calls. Mandatory core authorization, policy, pause, audit and idempotency remain unconditional.

## 0.2.87

- Connect declared, contained agent verifier drivers to named native Worker RPC entrypoints, and run built queue consumers alongside producers. Public-door fixtures prove real queued effects, execution-time consent revocation and retained audits without a served test route.

- Allow declared RPC provider verifiers in isolated Workers without application bindings or network access. Native signed delivery and approval still run; unsigned receipts and escaping modules fail.

- Generate disposable native JSON/PEM owner bindings through contained test modules. A signed-claim fixture imports a fresh GitHub App RSA key and signs/verifies its JWT; invalid keys remain refused.

- Run optional native journey beforeStep/afterStep hooks between mandatory autonomous and held steps, allowing real repository consent and queued-work preparation without skipping conformance.

- Accept composite revoke/narrow targets consisting solely of required string identifiers. Match every witness key and retain grant-subset, neighboring-grant and widening-refusal checks.

- Give native queued effects separate once-only claims through a persisted continuation-item resolver, preserving the originating operation, consent, sponsor, scopes, approvers and public idempotency key. Replays return only the selected item's result; mismatched admissions and revoked consent remain refused.

- Clarify the already-shipped 0.2.86 independent-reviewer admission/mail hook and its use with a named second-person door approval. The native approver is recorded separately from the sponsor, whose self-approval remains forbidden by that named policy.

- Refresh from a Base archive preserves unrecorded workflows without requesting unavailable Git history. Explicitly recorded templates still refresh; ownership, edits and ancestry-dependent migration refusals remain protected. See `ADOPTING.md`.

- Deliver the full edition-authoring tool identity with yaml and Babel LICENSE/README files, so package-created locks pass the delivered template's check without relocking. Existing helper-collision protections still apply. See `ADOPTING.md`.

- Refuse ambiguous undeclared `oc_` tables during installation transfers instead of silently excluding their rows; retain exact Base owner-claim exclusions and explicit include/exclude choices. See `ADOPTING.md`.

- Create every accepted Managed-download table before executing interleaved inserts, retaining deferred foreign keys and the existing SQL/schema/ledger refusal boundaries. See `ADOPTING.md`.

- Document the full 0.2.82 helper and case-spelling recovery sequence using the current installed package. Add a required hosted Ubuntu 24.04 Verify job for the delivered template's cold/save/remove/restore/warm cache lifecycle and real Chromium launches. See `ADOPTING.md`.

- Contract document generation accepts distinct current Homepage claims when the historical source has none. Missing original claims and duplicate current claims remain refused.

- Refresh read-only native revision prerequisites before argument-injection probes, while retaining class/fact/decision checks and fresh write keys.

- Follow audit cursors when checking pending and completed native targets, including targets beyond the first audit page.

- Accept a native reviewer's final HTTP 200 session response alongside 303, retaining independent-cookie, one-use proof and lifecycle checks.

- Match current workflow templates from a Base archive's supplied snapshot; preserve unmatched seed-owned workflow bytes without requesting unavailable history. Historical migration and legacy-membership refusals remain explicit.

- Document remaining native integration prerequisites: receipt fixtures need their native client and retained key before mandatory steps; creation adapters with consumed preparation need explicit current replay authorization. Neither native guard is bypassed by these probe fixes.

- Unify managed mail's public `MAIL_FROM` input across deploy declarations and delivery production. Accept its environment-mapped deploy input alongside an empty public default; refuse disagreeing configured senders with both values and source locations before packaging or deployment. Keep credential overlaps private and refused. See `modules/delivery-producer/ADOPTING.md`.

- Use the journey's selected native client for post-write event snapshots, so valid client-only change events pass conformance under the same resource visibility checks as the write and read. Steps without a selected client keep the Business credential path.

- Agent conformance journeys can select real native client credentials and reference phase-local values from a contained `verification.fixtures` module. Fresh native setup runs before each policy journey round, including REST mutations that enter the actual agent door to establish receipt custody. Preparation finishes before adopting held policy, and its native audit identity is checked separately from the journey's exact audit count. Receipts, destructive state, approvals and audits retain their actual client identity and scope. Missing clients, missing fixtures and reused consumed state still fail verification. This provides fixture support for Mango and Oncall; editions must still declare their missing tool/class cases.

- A managed server keeps running when a timed-out status client disconnects before its reply; the control socket contains the resulting write error.

- `rer refresh-base` carries import-reached transitive siblings when two disjoint recorded directory copies establish the same shared parent placement, resolving refusals such as owner-claim's dependency on `modules/dependencies/protocol.mjs` without a product-specific copy list. Singleton selections witness their own directory siblings but cannot invent a broader competing parent namespace. More-specific mappings and seed ownership protections remain; genuinely unmapped or ambiguous dependencies still refuse before writes.

- `rer refresh-base` places newly delivered module imports against the most specific recorded vendor namespace, including files covered by a directory copy. Relocated files retain their Base baseline as acknowledged seed-owned adaptations; unmapped and ambiguous dependencies still refuse before writes. See `edition-authoring/ADOPTING.md`.

- Keep copy-record file and mode maps stable when namespace relocations become acknowledged adaptations, so repeating an identical refresh preserves the entire tree and record.

### Known issues

- Historical 0.2.82 helper collisions and case-spelling recovery still require the explicit manual sequence in `ADOPTING.md`.
- Native-client receipt fixtures must establish their own native client and retained operation key before mandatory journey steps. Consumed preparation still needs an explicit native replay-admission contract; cached outcomes never bypass current authorization.
- Protected import-kit adaptations may need manual dependency reconciliation before refresh. A refused refresh preserves their bytes and copy ownership.

## 0.2.86

- Let verifier owner initializers and native journeys complete real email confirmation through a bounded captured-mail reader and supply per-run data to declared isolated provider edges. The controls stay outside production builds. Prove fresh agent-door/settings source copies typecheck with upstream tests omitted.

- Recheck native resource visibility before retained event replay and subscription delivery; accept single-segment and underscore tool names within MCP's 128-character limit; preserve opaque string or numeric revision tokens through approvals. Negotiate every advertised MCP version explicitly and document the unsupported March 2025 transport.

- Agent-door access/security tools can declare a machine-checked revoke/narrow contract and prove a native grant subset plus undeclared-argument refusal. Native-proof tools challenge with a human handoff, use the seed verifier before execution and remain subject to company policy and approval; conformance checks challenges, bogus references, audits and valid native proof.

- Carry agent/client scopes into resource authorization, delayed approvals and event/subscription filtering. Embedded callers supply explicit scopes; native current-grant hooks may only narrow their original authority.

- Agent-door verification can map native environment binding names to its disposable issuer, installation and owner/session values. Durable invocations retain their originating consent and refuse revoked consent at worker admission, with consent attribution in the audit.

- Agent-door verification fixtures generate disposable setup, session, local bearer, delivery and provider credentials at runtime while retaining signed receipts and isolated provider checks.

- Local `rer export` and `rer import` accept the historical `_rer_deploy_migrations` plus `d1_migrations` pair: the deploy ledger remains authoritative and Wrangler is skipped. Incomplete, pending or conflicting histories still refuse before transfer.

- **Known adapter change in 0.2.85:** the worker's `migration-preflight` receipt changed from `{platformLedger}` to `{nativeApply}`, and `platformMigrationPreflight` was renamed to `nativeMigrationPreflight`. Seeds wrapping the worker or importing the internal adapter must update; the supported adapter entry is `@runeditrun/rer/portability-migrations`, and native migrations run only when `nativeApply` is true.

- `rer deploy --dry-run` now accepts valid senders on reserved fixture domains and no longer requires an owner name to print its local plan. Real deploys keep placeholder-sender refusals and managed adapters check the owner email before asking for a missing name; deploy help documents that order.

- Contract conversion now reads requirement prose and acceptance lists in a blockquote after a legacy clause bullet, while preserving clause boundaries and refusing clauses with no requirement prose.

- Contract conversion now keeps requirement prose and acceptance points after a leading plain, italic or bold Status line, preserves the recorded status, and still refuses a clause with no requirement prose or a conflicting status.

- Import door sources may declare `format: 'raw'` and a seed-owned `readRaw` reader for ZIP and other binary exports. Verified upload bytes, hash and size reach that reader before text decoding; exact custody, reviewed plans and the existing apply, reconciliation, catch-up and Undo lifecycle are shared with JSON/NDJSON sources.

- Managed data restores now accept downloads that omit policy-declared derived virtual tables while retaining their triggers. Base creates those sandbox tables from destination migrations and atomically rebuilds external-content FTS5 search indexes from restored rows. Virtual-table SQL in downloads remains refused, and copy-normalization failures now have a named error.

- Refuse inherited names in the front-door CLI verb table and agent conformance schema predicates before dispatch. Unknown door commands keep exit 2, and unsupported schema types produce validation diagnostics.

- Agent-door verification follows signed and native owner lifecycles, supports isolated seed provider adapters, and accepts Base source archives for copy authoring.

- Fix unused bindings in the copied contract generator; add `check-prose` to `check` for generated acceptance and unclassified tools, with source-linked warnings for Base restatements and misplaced records, and require guarded request-name registries in foundation guidance.

- Bind agent sponsors to durable Business person ids from signed settings, enforce native admission including the allow-list, and honour signed agent and consent revocation. Resources now use the policy and audit pipeline. Approvals show saved summaries, bind decisions to their hash, execute with named approvers and leave a separate execution audit; Undo is the reviewer's act. Running audits commit before effects and recover from recorded outcomes. Standalone spend caps and unscoped Business daily limits are refused until their enforcement exists. The reference journey exercises self-escalation fixtures and real settings pairing.

- Add the server-side agent-door source entry `modules/agent-door/index.ts`, native-action adoption guidance, signed policy adoption on existing owner-claim trust, MCP and person routes, approvals, reviews, audit and retained events. Document request capacities and indefinitely retained idempotency outcomes; distinguish implemented conformance point registrations from edition-specific coverage. Policy behavior derives from platform commit `72aa71c03d943b53ed43dc73cac17d412c00d8fb`, `src/business/agent-policy/{catalogue,document,decide}.ts`; runtime copy pins and CLI versions remain independent.

- Re-exporting the maintained reference leaves its CLI inventory unchanged after generated copies are committed; its development version tracks the last exported source change.

- Contract conversion retains observed homepage table headers, escaped pipes, quoted prose and historical claim statuses, and refuses dropped or changed source claims. `record-base --from-api` records verified immutable Base copies through the GitHub API when a local checkout is unavailable.

- Convert handwritten homepage claims with reviewed alias maps bound to the original revision, file, line and claim text, preserving the original obligations and judgments.

- Keep reviewed license, launcher and hosted-demo facts in converted claims as explicit non-product rows, with their historical status separate from current unassessed status.

- Preserve an explicitly recorded negative-scope boundary without inventing a product clause, using the supported `boundary` basis and the original source record.

- Publication scans use each retained revision's repository context so local source paths beside repository prose do not become remote declarations; explicit repository references still receive the existing visibility checks.

- After computer choices change in Business, name `business next` as the next step and report which local apps received the Business name, including when none did.

- `rer refresh-base` accepts literal apostrophes in double-quoted workflow text while still refusing unclosed shell quotes before writing files.

- Editions can declare reviewed test-reader dependencies in `verification.json` so contract, source-lock and evidence-only changes can select the Verify light tier; unknown readers still require full coverage.

- `rer refresh-base` no longer prints the template-adoption notice when a preserved workflow already matches the incoming template, including acknowledged adaptations.

- Older v2 backups without `schemaObjects` now restore without acknowledgment when their recorded migrations prove the complete destination schema and archived tables. Unverifiable backups retain the explicit recovery option. Managed data ZIP intake also accepts old native staging-table leftovers, and its fixture preserves parent-before-child creation order for foreign keys.

- `rer import` now restores into an existing local D1 file with no product schema, including a file created by Wrangler after reset. Migrations run before restore as they do when no file exists; occupied destinations and unknown foreign tables remain refused.

- `rer refresh-base` refused sparse historical module copies when required dependency additions also resolved their old missing imports. Refresh now delivers and records those planned dependencies without a manual copy-record edit; ordinary unresolved imports without a planned dependency remain preserved.

- Verify labelled sponsor lists through native lifecycles, signed Business bindings and a cross-sponsor privacy/approval phase; single-sponsor journeys keep their existing phases and point counts.

- Provision native per-install webhook keys into isolated verification receivers through a contained, read-only state accessor; signed inbound probes verify both accepted effects and wrong-signature refusals.

- Add explicit `authority: 'none'` security tools for justified record changes, with closed schema validation, undeclared-argument refusal, normal policy/approval handling and audit classification.

- Recheck current agent-door admission before returning idempotent outcomes; refusals retain their own audit without exposing cached content.

- Agent-door verification can declare independent native reviewer lifecycles with bounded, recipient-scoped captured mail; invitations, confirmation and two-person decisions still pass through the seed's production handlers.

- Resolve seed-declared native targets into audit and hashed approval summaries; retain resolvable pause/unset classification; return resource refusal machine codes in JSON-RPC data; require sponsor-escalation fixtures only for applicable native surfaces.

- Expose frozen agent-door admission identity, granted scopes, operation id and idempotency key to native tools. Bind queued continuations to their retained admission, preserve named approvers and once-only replay, and recheck current grants and consent before effects.

- Add `rer business setup --origin URL --session-file FILE --confirm-demo` to provision the synthetic Run your business demo through the platform owner routes. Mirror managed/assisted/self_host hosting, resumable door proofs and read-only completed repeats; require an owned 0600 session file, keep its value out of output, and retain the platform JSON receipt. Exit 0 requires every required seed to be provisioned, token-issued, policy-confirmed, settings-delivered and door-proved; completed repeats return equal receipts.

- Prove publication-scan copy digests per file, so an adapted file in a directory copy no longer discards its unchanged siblings' proofs. Mismatched digests, adapted content and unlisted files remain fully scanned.

- Hosted demo redeploys now recognise secret-triggered versions that lost their ownership annotation when unchanged code, runtime and bindings match the retained rer deployment. Foreign or changed Workers remain refused before writes, with the actual ownership cause and recovery guidance in human and JSON output.

- `rer check` now fails `deploy.vars-secrets` when any Wrangler source or environment declares a plain variable that the deployment also declares as a secret, including empty placeholders. It lists every binding and both declaration locations, with the repair, before a build or demo deploy.

- Seeds can sync the canonical BASE-AGENT-001 through 013 requirements with `rer door clauses --write` or detect drift with `--check`. The command preserves seed judgments and specialist clauses, adds unjudged duties as missing, and regenerates and checks contract documents. The module copy and portable CLI inventory deliver the same canonical source.

### Known issues

- The two refresh recovery guidance issues documented in 0.2.82 still apply, with the same manual recoveries.
- The delivered Verify template's runner-temporary pnpm store, Chromium and apt cache lifecycle is not yet exercised end to end on a GitHub Ubuntu 24.04 runner; Base Verify covers only Base's own bootstrap.

## 0.2.85

- Two starters could both take over a stale local operation lock and both act as its owner. Takeover is now exclusive: the lock's inode stays pinned through takeover, and release checks the owner token.
- A local app listening on a different port than the CLI assigned left `rer dev`, `rer preview` and test runs waiting about 15 minutes. Shared local runtimes now bind before reporting their port, a mismatched listener fails within seconds, and application health readiness is bounded to 60 seconds.
- An import at the planner's accepted cap could fail part-way with `IMPORT_D1_REQUEST_LIMIT`. Each D1 batch call now counts as one paid-plan query, creation admission is shared with execution, existing erasure statement ceilings stay separate, and plan read pages are sized from their actual chunk bytes so the public door keeps room for its own queries. The canonical plan byte cap is unchanged.
- Portability export of a wide table (very many or very long column names) failed on D1: its row-size preflight query exceeded D1's 100,000-byte statement limit. The measurement is now split into bounded column queries and summed per row before the unchanged size limit applies, and internal row guards stay out of column removal so valid schema changes keep SQLite semantics. Local D1 stand-ins on the pinned Node 22 runtime now enforce D1's limits on SQL bytes, parameters, function arguments, pattern bytes, bound values and encoded rows (native demo SQLite bindings use the same helper), so tests can fail for queries production would reject. Expression depth 100 is observed, not documented, and is checked with an estimated parser-tree depth proved against workerd at 100 and 101.
- Run site deploy failures did not say which provider call failed or why. Human and JSON failures now name the failing provider step, sanitized endpoint, elapsed time, timeout limit and network cause or redacted HTTP refusal body, beside the existing deploy failure facts.
- Hosted demo bundling refused "Secret declared as an image variable" for an empty Wrangler placeholder of a declared runtime secret. Container and native demo bundles now drop empty placeholders for declared runtime secrets, keep the runtime secret declarations and still refuse non-empty secret image values.
- **Import the Platform data download natively.** The Managed data ZIP failed as a damaged archive. The reference adapter now opts into a bounded ZIP intake that stages the source in isolation, translates its Platform migration ledger and uses the existing empty-install restore; adapters opt in with `managedData: true` or wrap their native restore with `withManagedDataImport`. Malformed downloads, unknown source tables (even those row policy excludes) and occupied destinations are refused before destination data changes. Internal schema prefixes compare literally, indexes and triggers on excluded tables stay in archive accounting, trigger definitions import literally, retired schema objects reconcile against destination migrations, and dependent new-table backfills replay during native restore. The historical schema projection remains only for explicitly acknowledged v1 recovery.
- The separate install-then-start recipe needed a PATH step, and frozen-lockfile install failures showed raw pnpm codes. The recipe now runs the installed launcher by its absolute path, and frozen-lockfile refusals give one plain cause and a runnable repair command, keeping pnpm codes and captured output in JSON.
- A refused D1 import upload lost Cloudflare's HTTP status and body, so `rer deploy` could not explain it. D1 import init, upload, ingest and poll failures now keep redacted, bounded diagnostics (status, provider codes and messages, network cause) in human and JSON failures; the failure code and retry policy are unchanged.
- Refused dependency downloads, invalid ports and checkout archive paths printed error classes and stacks. They now give a plain cause and a runnable next command and keep useful detail facts (command, status, output tail, log path); JSON output is unchanged.
- After Business pairing the next step was unclear, and the owner's computer choices needed a reconnect. Business setup and local launch now lead with one plain next step, name `business next` after pairing, defer optional shell setup (`rer cli path`) until the app is ready, and show a shared cold-run budget with measured archive downloads and disk use; `business next` and `business run` apply the owner's latest choices without reconnecting.
- Local first-party apps did not know the paired Business. Connect, setup and dev now carry its name and display settings into the checkout, running apps refresh while Business runs, and disconnect removes the local carry.
- Contract `coverage check` counted the old Status summary table as lines to place, so a seed could not satisfy both it and the contract standard. Coverage now skips Status table lines except a clause row's non-empty Gap cell.
- Release verification reported one fixed reason for every GitHub CLI failure, hiding causes such as a rate-limit 403. Unavailable verification receipts now include the gh exit status and bounded, redacted stderr, keeping the authentication guidance when stderr is empty.
- `rer dev` and `rer demo` failed to load seed source folders named `exports`. Development now allows them while generated top-level export output and installation archives stay private.
- Local worker requests could fail with "fetch failed" or `UND_ERR_SOCKET` after a server closed an idle socket. Loopback harness connections now close after each response; readiness, owner claims and seed runtime journeys share this transport, with no retries.
- `rer deploy --dry-run` exited 3 without Cloudflare credentials although it is documented to validate locally. Dry runs now build and validate the local plan with no credentials or Cloudflare requests and print target, binding and migration names; remote readiness checks are left to a real deploy.
- Version 2 backups without a schema object inventory could not be restored. Explicit `--acknowledge-unverified-schema-objects` recovers them into an empty installation with destination migration replay and every existing restore fence; completed receipts record the acknowledged schema uncertainty, and current archives restore without acknowledgment.
- A fresh owner could not sign in to a local `rer preview`, and `rer demo` offered only its persona. Preview now prints a single-use native owner entry and demo adds one beside its persona, through the existing fragment gate and native owner grant; links expire within 15 minutes and are never saved.
- First runs needed a shell PATH detour, led with machine lines and an unlabelled site URL, showed a fixed owner address without explanation, and timed every phase from the launch. The installer now prints a quoted absolute launch command, ready output leads with one plain app link and labels the site, the owner form explains the local account, and each launch phase is timed separately; machine ready output is unchanged.
- The shared hosting guide listed its options in a different order from the Run chooser. It now follows the chooser: the one-line local run first, then Assisted, then Managed for a listing that offers it, then the do-it-yourself Cloudflare steps, with plan copy, sign-up state and links taken from the chooser.
- Automatic `rer dev` port selection could exhaust its 1,000 candidates when stopped checkouts kept saved setup records. A saved setup port now excludes a candidate only while that checkout's launch worker or server still runs with its recorded start identity; live servers, active claims and bound sockets still exclude their ports, and an exhausted search still names its range and candidate count.
- Publication scans rejected OpenAI noreply co-author trailers in commit messages. That provider's exact `noreply` address is now accepted in the final trailer paragraph, as the Anthropic and GitHub ones are; personal addresses, body text, other trailer keys, other or lookalike domains, files and annotated tags still fail.
- Refresh refused with "fetch full Base history" when a shallow Base checkout lacked the ancestry its migration comparison needs. Online refresh now fetches just the two immutable comparison tips, with no tags and a 60-second transport deadline, into a temporary bare repository and leaves the supplied checkout unchanged; failed or offline acquisition refuses before any write and names both revisions, the Base remote and an exact one-line repair command.
- Seed Verify ran the push shards in full for both a branch push and its pull request, ran every push shard again on each nightly schedule, and installed system browser libraries before trying Chromium. The delivered workflow now plans each run: it reuses the newest full push proof of an identical tree (the pull request's head push, the same commit on another branch, or a direct parent with the same tree), runs light coverage (the edition lock check, `pnpm run check`, the reviewed readers and the site build) when a branch push changes only contract documents, `sources.lock.json` or evidence on top of a push-verified parent, and otherwise runs in full. Schedules run only the nightly shards, on Monday and Thursday at a time rendered from the seed name; release tags still run every shard; and Chromium's system libraries are installed only after a failed launch probe.

### Known issues

- The two refresh recovery guidance issues documented in 0.2.82 still apply, with the same manual recoveries.
- The delivered Verify template's runner-temporary pnpm store, Chromium and apt cache lifecycle is not yet exercised end to end on a GitHub Ubuntu 24.04 runner; Base Verify covers only Base's own bootstrap.

## 0.2.84

- The publication scan accepts the upstream copyright notice of a Base-listed third-party licence text only under an exact licence file name with the listed Git blob ID (initially the vendored yaml 2.9.1 `LICENSE`) and reports each in `thirdPartyNotices`; seed configuration cannot extend the list, and scans of the unpacked rer tarball and of refreshed seeds pass without review records.
- Refresh resolves every runtime import form without declaration files, reads workflow run steps from a YAML AST, preserves equal-byte tracked siblings as edition-owned discovery exceptions, and keeps ordinary baseline-unresolved imports unresolved. Local package conditions are selected by Node itself, excluding types for runtime edges. JavaScript runtime paths follow Node's explicit-file rules; TypeScript source resolution is retained.
- Parse those import edges and workflow files with Babel parser 7.29.8 (MIT) and yaml 2.9.1 (ISC), vendored unchanged in behaviour as portable ESM modules under `edition-authoring/vendor`, so refresh installs no parser package.
- The edition-authoring tool includes its vendored YAML and JavaScript parsers with their licences: deploy-kit templates and the review-harness upgrade guide copy the whole `vendor/` directory, and the lock's toolchain identity covers it, so a copied tool's `lock` and `check` no longer fail on a missing `vendor/yaml/index.mjs`.
- Fix the Verify template's unavailable job-level runner context, keep its pnpm store under the runner temporary directory, lint delivered workflows in Base Verify, and upgrade unchanged historical Verify templates and their helper closure during refresh.
- Close every recorded code module over relative imports and declarations using existing copy namespaces, preserving seed-owned dependencies and pre-existing unresolved imports; withhold optional directory additions without a witnessed destination and refuse missing seed-owned bindings atomically.
- Declare edition migrations `run-data-paths` and `run-data-pricing`; repeat `--edition-migration ID` to consent to refresh while leaving the documented edition-owned edits owed.
- Check physical spelling before refresh writes or relies on a path; preserve unrecorded template aliases with a notice and refuse aliases on recorded paths and dependencies.
- Discover workflow helpers across shell wrappers, quoted paths, command substitutions and interpreter options, using the caller's template namespace.
- Pass the resolved demo Run exit from the CLI to Vite without loading adapters from copied demo modules, remove an empty authoring catch, and keep the Run guide link lint-clean.
- Add the contract document generator `foundation/runtime/contract-docs.mjs`: `write` regenerates `ACCEPTANCE.md`, `docs/CLAIMS.md` and the Status summary rows from `CONTRACT.md`, `check` fails on stale outputs, and `convert`, `id-map` and `coverage` support structural contract rewrites. `BASELINE.md` adds shared conformance and agent access duties that seeds cite by Base id.

### Known issues

- The two refresh recovery guidance issues documented in 0.2.82 still apply, with the same manual recoveries.
- The delivered Verify template's runner-temporary pnpm store, Chromium and apt cache lifecycle is not yet exercised end to end on a GitHub Ubuntu 24.04 runner; Base Verify covers only Base's own bootstrap.

## 0.2.83

- Point the shared Run chooser to Business pairing and keep one local launch recipe with optional alternatives tucked away.
- Show Assisted at US$10/month and Managed at US$100/month, labelled early access, with global billing on the Run chooser.
- Keep seed CI Chromium and apt caches under the runner temporary directory, prepare them before sudo, and require the apt helper cache directory to exist so it cannot create runner HOME directories as root.
- Pin every seed workflow example to Ubuntu 24.04 so Ubuntu 26.04 adoption requires deliberate qualification.
- Print setup refusal reasons from the command itself in reference-journey failure diagnostics, including refusals before a setup log is opened.

### Known issues

- The two refresh recovery guidance issues documented in 0.2.82 still apply, with the same manual recoveries. Use the manual recoveries below.

## 0.2.82

- Deliver the accepted import-door intake implementation and its runtime and type dependencies at `@runeditrun/rer/modules/import-kit/door`, preserving the D1 entry.
- Close relative imports from every recorded authoring module, including mirror-origin copies and acknowledged local adaptations, and record newly delivered siblings. Preserve tracked unrecorded siblings without traversing them.
- Preflight destination types, casing, ownership and effective permissions using filesystem metadata and access checks before writes, accounting for the plan's own removals; overwrites require writable files (and ownership when setting copy modes), while creates and removals require writable, searchable directories. Refuse untracked authoring helper collisions, including ignored files or matching Base bytes. Races, disk and I/O failures, new-directory umasks and two new case-distinct names on an insensitive volume remain outside these checks.
- Check the packed door lifecycle and refresh pinned Pegboard, Pencil, Dial, Placemat and Envelope checkouts before package publication, resolving every direct authoring module's relative imports, running local and package verification and requiring byte-identical records on repeat.
- To adopt with a copied authoring CLI predating 0.2.82, update the installed package and run `rer refresh-base --ref FULL_40_HEX_COMMIT --base /absolute/base-checkout` through that package.

### Known issues

- For a Base-equal untracked, ignored or excluded authoring helper, the suggested `git add -f` followed by refresh can leave `verify-base` reporting `unrecordedCopies`; from the seed root, run `node node_modules/@runeditrun/rer/edition-authoring/cli.mjs record-base LOCAL_PATH ORIGIN_PATH FULL_40_HEX_COMMIT --base /absolute/base-checkout`, then the same entry's `verify-base --base /absolute/base-checkout`. The manual recovery remains necessary.
- On case-insensitive APFS, the suggested `mv -i` for a Base-equal committed `Copy-Checkout.mjs` can leave the old Git index spelling, so refresh succeeds but verification fails; move its `.refresh-backup` outside the checkout, run `git rm --cached -- PATH/Copy-Checkout.mjs` and `git add -- PATH/copy-checkout.mjs base-copies.json`, then verify again. This preserves both the backup and delivered bytes; the manual recovery remains necessary.

## 0.2.81

- Import RER Platform archives into native installations by migration hash, recording `rer_migrations` as the source ledger without restoring it as product data; expose `mapMigrationLedger` for custom archive adapters and name unapplied files in preflight refusals.
- Project declared import intake fields before storing chunks, keeping excluded values such as Auth0 password hashes and Okta credentials and factors out of custody.
- Validate preserving import adapters before every apply batch, including resumed work; retain earlier admitted batches for Undo when later preparation is refused.
- Deliver the shared three-way Run chooser and hosting guide through Base refresh, with byte-exact Copy, listing-aware Assisted and Managed links, and commands that wrap under adopted seed themes.
- Keep demo Run exits within available header space and reveal the full accessible link on keyboard focus without moving host controls.
- Add transactional audit hooks for native operator administration and direct installation exports; audit provider unlink only for a new pin generation.
- Apply signed runtime Business settings, same-origin logos, app accents, local overrides and owner-scoped team reconciliation; allow owners to stop settings with fresh sign-in proof.
- Authorize explicit publisher project lists with version 2 signing anchors and an optional signing publisher, while retaining version 1 verification.
- Simplify the shared Run invocation, show the public Roadmap without repository citations, and preserve retained runtime dependencies during Base copy refresh.

## 0.2.80

- Healthy doctor now exits 0 when local settings are present.
- Restore installation archives using SQL-aware schema identity and an object inventory; ignore SQL comments while preserving behavioral schema checks and staged file validation.
- Expose edition adoption and `refresh-base` in the packaged CLI, preserve adaptation acknowledgements and offline provenance, and retire absent singleton Base copies.
- Accept a successful exact-SHA branch push or dispatch Verify for releases, including when a duplicate main run failed; reuse qualified branch verification in seed workflows.
- Keep harness ingress listeners bound across Worker generations and let test runtimes own ephemeral ports.
- Link demo exits to the seed's canonical Run chooser, bootstrap pinned demo commands, and improve shared header, link and minimum text sizes.
- Limit Business profile hints to declared public input names and reject credential-shaped hints and duplicate field claims.
- Update compatible dependencies while retaining Node 22.20.0 and pnpm 10.12.4; pnpm 10.34.7 is not adopted.
- Give Chromium apt attempts separate deadlines and clean up timed-out attempts and cache payloads.

## 0.2.79

- Reuse bounded keep-alive connections in the local dev proxy and retry stale connections for bodyless reads.
- Give each native demo visitor a separate 64-hex installation key so dependency signing works.

## 0.2.78

- Add signed seed test delivery to the optional mail relay, with public Worker routing, bounded target checks and invocation logs.
- Restore transient migration tables when replaying installation archives.
- Expose native migration preflight and refuse replay through relocated ledger identities.
- Convert reviewed completed D1 import jobs to preserve-conflicts reversal with a durable journal; ordinary previews stay SELECT-only.
- Package the D1 import kit at `@runeditrun/rer/modules/import-kit/d1` for adopting Workers.

## 0.2.77

- **Dependency signing keys are sealed at rest with a rotatable installation key (#367, #382).** Each interface's private signing key is stored as an AES-256-GCM envelope under a key derived from the generated `INSTALLATION_KEY` setting, which setup and hosted deploys keep beside `SESSION_SECRET` and archives never carry. Legacy plaintext keys upgrade once. `rer deploy --rotate-secret INSTALLATION_KEY` re-seals every row and retires the previous binding; `rer deploy --reopen-installation-key KID` reopens a D1 restore from before a rotation with retained private custody, reporting the D1 key history first. Missing or wrong keys fail closed with `installation_key_missing` or `installation_key_unavailable`.
- **The Run page keeps its install command whole at the shell pipe.** At phone widths the command wraps before the URL, or after its last slash, never beside `| sh`; Copy still copies the exact command.
- **The misbound-port startup check no longer races the app's own sockets.** Its test picks the wrong port the way rer picks its internal one, outside the OS ephemeral range, so the app's Miniflare sockets cannot take it before Vite binds.

## 0.2.76

- **Patch the maintained TanStack Start security closure (#386).** The default seed and foundation carry the patched Start and server-core dependencies for GHSA-qx66-fv34-fjm8.
- **Restore across native and Platform migration ledgers (#368, #380, #379).** Match migration files by digest, preserve alias-aware ledger checks, and replay later inserts into carried tables after archived rows are restored.
- **Carry seed listing metadata through releases (#372).** Listing facts and reusable screenshots follow the release artifact.
- **Keep runtime custody through exec (#352) and measure actual dev write paths (#383).** Process custody stays within the installation root, and disk admission measures the seed's write paths with the WSL temporary-directory floor.
- **Correct publication scanning (#371, #387, #389).** Use hosted credential-assignment rules, reject comma-neighbour false assignments, and match environment values only when secret-shaped. Documentation examples use public repository references or explicit logical identifiers.

## 0.2.75

- **Custom-origin owner claims use the recorded app origin (#374).** Native deployment inspection retains the configured public origin from the deployment receipt, so owner claim and status work for custom domains while the ownership guard still refuses a claim at a different origin. Existing workers.dev deployments keep their derived origin.
- **Run sites can opt into build-coupled docs search (#375).** Site builds prepare the search corpus and runtime, deploys reuse published vectors or generate them through Workers AI, and readback verifies the serving runtime with its exact AI/assets bindings. Search results link to document headings and provider failures refuse publication.

## 0.2.74

- **Restores replay more later migrations (#359).** Archive admission and replay accept row-less targets and row-less tables (restored in the destination's definition), RAISE-only guard triggers, statements that read views, and row-preserving CHECK rebuilds, so retained archives from before those migrations restore exactly (Vector: 121 tables / 23 rows; Penny with its settings and clock replayed).
- **Publication scans share machine-wide slots (#363).** `publish-check` takes 1 of `RER_SCAN_SLOTS` (default 3) slots per machine and waits for one outside its own deadline, so concurrent scans no longer fail on the 300 s timeout under load; `rer release --scan-timeout-seconds <n>` (1-7200) forwards a longer scan deadline. Defaults are unchanged.
- **Replay schema identity splits migrations like the runner (#370).** Restore placement splits each applied migration the way the installation runner does, so a `--` comment inside a CREATE TABLE no longer makes a same-version restore refuse with `schema_mismatch`.
- **Publication scan hydration no longer races its own cleanup (#366).** The history refetch runs with `--no-auto-maintenance`, so a detached git GC cannot write into a partial clone's temporary directory while it is removed.
- **Scheduled policy door hardening (#369).** The run cap counts only a run's own action audit rows (refusals and expiries no longer use it up), a forged `policy_expired` result is recorded as a failure (only the audited sweeper expires runs), a snapshot whose id does not match its policy is refused, expired runs show as 'Expired run', and crash expiry covers every stale running run atomically with its audit row.

## 0.2.73

- **Local dev sessions survive OAuth callbacks (#361).** The dev-gate cookie `rer_dev_gate_<port>` is now SameSite=Lax, like the session cookie it guards, so a provider's top-level redirect back to a local connector callback (Xero, Slack) carries the dev session instead of answering 401. The new `gate.admitsSession` is the dev-session check; `gate.admits` (dev sign-in, personas, one-click /signin) still refuses a cookie-only request marked `Sec-Fetch-Site: cross-site`. Only the dev gate (`rer dev`/`rer demo`) changes; production session cookies keep their SameSite.
- **Import door test fixtures are synthetic or derived at runtime (#360).** Platform's source credential scan over every seed-vendored Base file finds 0 credential-shaped literals (was 2, in door.test.ts), so seeds that vendor Base pass the catalogue pin scan.
- **Import-kit assertion guards are bookkeeping (#355).** `ik_d1_assertions` is excluded on export and skipped on restore, a nonempty guard table is refused, and a `staged_table` refusal names its table.
- **Archive imports drop their staging tables (#354).** `rer import` removes its own `rer_portability_stage_*` tables when an import completes and when it is refused.
- **`rer export --target remote` runs a seed's declared hosted export (#358).** An adapter's `portability.hostedExport` argv runs from the checkout with `--remote --environment production --out <file> [--origin <url>]`, and its outcome is preserved; invalid argv or script paths fail `rer check` and are refused before running. Undeclared seeds are unchanged.
- **Publication scan usage errors report `scan.usage` (#357).** Invalid flags, missing values, invalid timeouts and malformed `--public-base` arguments exit 2 (INCOMPLETE) with one value-free `scan.usage` finding listing the valid flags, and one stderr line pointing to `--help`.
- **`rer deploy --dry-run` applies the real owner-name check (#356).** A dry run accepts and refuses the same owner input as a real deploy, and a saved owner claim satisfies both.

## 0.2.72

- **The import door creates jobs for multi-MB sources (#346).** Job creation is chunked within D1's statement and RPC limits, with server-side checkpoints, so a resumed creation continues where it stopped and a partly staged job is never applied; the plan codec is honoured and the original is retained once. A 6.9 MB people export (6,083 people) and a 3,000-person dependency graph plan, create, apply and undo through the default seed's door, where the same export previously failed its first apply with import_door_conflict. ADOPTING.md step 4 names owner opt-in as the recommended consent path.
- **/contract fits 320 px (#349).** The shared header bar and nav wrap (the brand's min-content decides) and phone links get a 24 px minimum height, so the /contract header has no sideways scroll at 320 px (scrollWidth 329 → 320).

## 0.2.71

- **Restores split migrations at SQLite's own statement boundaries (#344).** The portability classifier re-splits each migration chunk with sql-text.mjs splitStatements (the sqlite3_complete state machine: a trigger ends only at `; END ;`, so `CASE … END` never ends it) and counts only real table names, never keywords, function names, qualified columns, literals or comments; the secret-column check still sees every identifier. rer import's replay uses the same splitter. Slate's retained archive restores past 0038.
- **Import door archive and restore-check (#320).** Door grants gain archive and restore-check actions behind one additive door migration: archives survive plan and catch-up, erasure withdraws them and says so, and restore-check parses with zero native writes and returns the hash and counts. A catch-up of an unchanged vendor export plans zero changes.
- **Scheduled policy hardening (#339).** One canonical snapshot is validated, hashed, stored and executed; unknown actions are refused at approval and at execution; the cap counts every run-linked audit action; running rows past the 15-minute scheduled-handler limit expire atomically as failed/policy_expired with an audit row the owner sees.
- **/run fits 360 px (#343).** The /run header reflows at its cause, so a 360 px viewport has no sideways scroll; the one-line npx start and byte-exact Copy are unchanged.
- **Deploy revokes the bootstrap session (#327).** After owner hooks and before reporting success, rer deploy signs out the unused bootstrap session it created, so a fresh hosted install holds zero live sessions until the owner signs in.

## 0.2.70

- **Archive restores judge later data statements by the table they write (#340).** A bounded INSERT/REPLACE/UPDATE/DELETE whose target is outside the restorable catalogue, and reaches none of it by trigger or FK action, is admitted whatever it reads; an INSERT…SELECT/VALUES into a catalogue table the archive lacks is replayed at finalize in migration order, in the same D1 batch, and recorded in bridged.replayed. Nook's retained archive restores past 0061.
- **Owner-approved scheduled policy jobs (#323).** Owners approve hash-pinned, scoped scheduled operator-auth status actions with fresh proof; every cron attempt re-checks owner, version, revocation, role policy, action and target inside the write transaction and is audited, with approve/revoke/history at /app/policies and an additive migration.
- **Staged product directory for deploy (#334).** An owner deploy declaration can set top-level "productDirectory" (for example .rer/deploy/product); rer validates its checkout-relative placement and symlink containment and forwards it to the kit's dry run, deploy and health checks.
- **Sign-in mark (#338).** Optional config.branding.mark (a same-origin root-relative image path) shows on sign-in, one-click, confirmation, settings and dev key-exchange pages; pages without a mark are unchanged.
- **/contract overlap regression checks (#336).** The run-site browser door now measures /contract split cards at 860, 1000 and 1160 px for overlap and sideways overflow.
- **Owned runtime stops promptly (#341).** The post-health port-ownership check now stops when its launch is cancelled, so a stop during startup no longer leaves rer polling for 15 seconds.

## 0.2.69

- **Renewable hosted import leases (#328).** A hosted import holds a five-minute renewable lease (30-second heartbeat while active) with fenced request claims; the next restore safely aborts stale staging and owned blobs through the existing recovery, and owner active/status/abort routes stay authenticated.
- **One-click sign-in offers providers (#324).** One-click owner entry also offers the visible provider forms, carrying returnTo, with provider origins in the CSP; SC-13 names a local rer patch and points it upstream to Base.
- **Run site dates and command (#326).** /contract shows US short UTC dates, and the /run command's `npx` start stays whole, breaking only before the repository.
- **CLI setup tests (#325).** Five CLI setup tests no longer pre-probe a --port, and shared fixture cleanup tolerates a late .DS_Store.

## 0.2.68

- **Retained-archive restores (#316, #318).** Placing an older archive treats a CREATE TRIGGER or DROP TRIGGER statement bounded as exactly one trigger as schema-only, and restore drops and recreates the destination's triggers around insertion; a later write that reaches an archived table through a trigger is still refused. Base reads RER Platform's rer_migrations ledger, places an archive without a migration record by the ledger it carries (every archived name and hash must match an applied migration), and admits a later UPDATE or DELETE of a table the archive holds no rows of.
- **Release scans committed bytes only (#317).** rer release scans the raw committed source in an isolated mirror, so ignored local files such as .dev.vars and dist no longer block a release; a committed credential still does.
- **Import credential names (#311).** The import door matches credential names by whole name parts (keyword, author and primaryKey are not credentials), catches query-key credentials such as application_key, hapikey and token_auth, and treats signatures and session ids as credentials only as URL keys and header names.
- **Lobby recovery help on this computer only (#319).** The claimed Lobby shows the project-folder `rer signin` line only on loopback hosts, so hosted owners no longer see it.
- **Import safety normalization (#322).** A seed's importSafety/importRow hook bounds staged rows to declared safe values (for example connections forced inactive with their tokens cleared), checks determinism and idempotence, and journals per-table, column and value counts into status, receipts and owner CLI output.

## 0.2.67

- **Import door options (#298 with #308).** Seeds choose credential removal modes and a preserve or strict reversal policy when an import is created. Failed applies can be retried, CLI-stripped query and fragment credentials receive per-record notes, more credential shapes are recognized, and a blocked re-baseline is refused at plan time with a named 409.
- **Release from partial clones (#313).** Hydrate missing history blobs before release reads and tolerate temporary-directory cleanup failures after a saved result.
- **Mail credentials and large migration histories (#314).** Deploy honors a declared MAIL_PROVIDER_API_KEY for SendGrid and Resend, and scales the bounded provider request budget to pending migrations.

## 0.2.66

- **Seed copies pass the pin-time credential scan (#305).** Credential-shaped test fixtures in seed-vendored Base files are constructed at runtime, preserving their values and assertions. Seed copies and exported references no longer trigger the hosted pin-time credential scan, so seeds can refresh Base past 0.2.61 and pin again.

## 0.2.65

- **Tag-first patch releases (#302).** rer release --tag adopts an existing remote annotated version tag at the exact source commit after its tag Verify passes. The producer captures one immutable tag object and checks object/commit equality before mutation and RELEASED. The existing release-tag Verify rule remains in force.
- **Current contract validation for every release (#302).** Contract inheritance is disabled. Patch lines must update older contracts to the current format before releasing; local predecessor tags cannot manufacture a passing judgment.
- **Business import authority (#293).** Seeds can enable their import door at first owner claim and heal an interrupted enable on later owner paths, while preserving an owner's later disablement and key revocations. verifyRerGrant validates exact RER-signed read grants outside the import door.

## 0.2.64

- **Records start at one import door (#296).** The default seed uses upload, review, apply, reconcile and undo; the legacy importer is removed. Records export/import docs, templates and CLI help start at the door. Installation archives remain a separate backup/restore path. Adopting seeds follow [ADOPTING.md](../modules/import-kit/src/door/ADOPTING.md).
- **Documented shared-door limits remain.** Erasing a completed head blocks later plans in that lineage. Retired email-labelled jobs return `409 plan_custody_mismatch` on status/undo.
- **Readable contract progress (#301).** The shared /contract stat block and clause table wrap without overlap from 360 to 2560 pixels.

## 0.2.63

- **Business connect waits for approval and keeps durable state (#277).** Pairing resumes after interruption, sends a readable device name and working folder, and accepts an explicit `RER_BUSINESS_STATE_DIR` when the usual state folder is unwritable. A refused macOS Keychain write stops before redeeming the code and explains how to approve the command outside the sandbox. Browser choices remain authoritative.
- **Setup fields and groups can declare their audience (#297).** Public fields accept `audience: "owner" | "developer"`, inherit group audience, and default to owner. Invalid audiences and an owner field inside a developer group are refused. Local installer and terminal setup keep their existing active-field visibility; managed consumers can use the metadata.

## 0.2.62

- **Themed demo gates keep waiting visibly disabled (#292).** Waiting, working and other non-actionable buttons use muted outlines from the seed’s theme tokens. Turnstile explicitly follows the card’s painted light/dark scheme, including declared dark media tokens.
- **First paint returns to the 0.2.59 baseline.** Critical theme/import/font CSS is inline under the existing CSP, font faces use swap or optional, and prefetch lists are unchanged. The reviewed browser-cold local-host Plinth medians for 0.2.59 / 0.2.60 / this fix were 20 / 28 / 20 ms; Default was 20 / 24 / 20 ms. Seeds pick up the fix with rer 0.2.62 and a normal demo refresh.

## 0.2.61

- **One import path for every seed (#272).** The signed-in move-in screen, rer and Business can share upload → plan → reviewed fingerprint → apply → reconcile → undo, retaining native edit protection, history and erasure across catch-up chains. This integration supersedes #246, #262, #252, #250, #259 and #267.
- **Seed adoption and migrations.** Follow [modules/import-kit/src/door/ADOPTING.md](../modules/import-kit/src/door/ADOPTING.md). Vendor the current import-kit source/schema and sibling d1-transport through the seed's Base provenance workflow. Add any missing D1 kit schemas in the order shown there, including `d1CustodyStateReplaceSchema`: Base's default seed supplies the additive `migrations/core/0026_import_custody_replace.sql`. Keep previously applied migration names and bytes. For a new door apply `importDoorSchema` once after the kit migrations. For an existing door, add separate new numbered seed migrations for **`importDoorApplyFailureMigration` as one atomic batch with foreign keys on, then `importDoorScopesMigration`**; never reapply the updated `importDoorSchema`. The door returns 503 `import_door_schema_outdated` until those upgrades are applied. Run the seed's normal local migration path (`rer dev` for Base's default seed), its existing HTTP import conformance and every erasure journey with retained door rows; then run `rer deploy --dry-run` and `rer deploy` through its declared deployment path. Preserve the permanent server-owned `installationId`; mount the operator handler with the seed's real owner session/CSRF checks, replace old importer routes/callers, and explicitly opt in to Business grants only where configured. The copyable `checkDoor` journey and complete adapter/erasure checklist are in ADOPTING.md.
- **Crisp seed favicons (#287).** Shared Base heads choose existing ICO, small SVG/32px PNG and Apple icons before a full mark. Adopting seeds copy the updated runtime heads, include `seedIcons()` in app Vite configuration (`@runeditrun/rer/seed-icons`), and refresh rer for Run, installer and native-demo heads. Preserve seed-owned layouts such as Plinth's Lobby. Seeds without small assets must supply their own artwork.

## 0.2.60

- **Hosted demo gates wear each seed’s theme.** Start and ended pages load the seed’s mark, palette, fonts and focus styles, with Base theme assets when absent (#284).
- **Portability leaves platform bookkeeping behind.** Exports never carry rer-owned tables such as `rer_migrations`, and `includeTables` cannot re-add them. Fresh migrated targets can restore seed data; old archives keep their integrity checks while skipping platform rows with one clear CLI line (#285).

## 0.2.59

- **Release publication scans complete on large seeds and partial clones.** `rer release` hydrates missing history blobs in one fetch and inspects the staged release annotation in the same scan. Orbit finishes in 82 seconds instead of exceeding the 300-second budget, with identical findings. A seed must adopt the new rer through its pin for its release command to use it (#278).
- **Native demos decode binary modules when needed.** WebAssembly and data modules decode lazily inside the Worker Loader factory with native base64 support, reducing host startup work while preserving their bytes (#280).

## 0.2.58

- **Deploy dry runs validate required target secrets.** `rer deploy --dry-run` uses the real deploy secret-binding resolver and refuses with the same exit and message when required bindings are missing. It names every missing binding and its environment input, accepts secrets already held by the Worker, and makes no target writes. Missing credentials or read permission also refuse (#275).

## 0.2.57

- **Large release scans finish within the publication budget.** The JSON identity pass tracks UTF-8 byte offsets incrementally. Orbit's scan finishes in 79 seconds instead of exceeding the 300-second deadline, with identical findings (#270).
- **Hosted restore intent must be explicit.** `rer import --origin <hosted-url>` refuses unless `--target remote` is supplied, before inspecting archives or touching local data. Local origins at the saved port and imports without an origin continue to restore locally (#271).

## 0.2.56

- **Run pages keep inline words and paths whole.** Inline code wraps only between words, so seed names such as `run-linen`, repository paths and start commands no longer split mid-word. Command blocks stay clear of Copy and copied text keeps its original bytes. Seeds receive the template on their next Base-copy refresh (#266).

## 0.2.55

- **Business works across agent turns.** `business connect` resumes browser-approved pairing without terminal prompts, prints a runnable npx or installed-launcher resume command, and reads browser opt-ins after credential storage. Local discovery accepts raw and encoded task upload paths and reports failed work. Disconnect revokes the device on the server before removing its local credential; an unsupported or unconfirmed revocation keeps the connection and explains the browser action (#248).

## 0.2.54

- **Dev launch handoffs keep the requested lifetime.** An explicit `rer dev --foreground` or `--detach` survives preparation that installs a checkout’s pinned rer and hands off to its launcher. The default terminal behavior stays the same (#258).
- **Hosted installs keep the setup owner name.** Deploy carries the name saved by setup into hosted owner bootstrap. When a declared name is missing, interactive deploy asks once and saves it; unattended deploy requires `--owner-name` before uploading. Installers without a name field keep their existing behavior (#257).

## 0.2.53

- **Dropdowns share one themed chevron rule.** Base's operator app and installer draw a 12 px chevron 14 px from the right border with 40 px end padding. Exported seeds can copy `selectStyle` from `src/base/select-style.ts`; its gradient strokes follow the theme color and work under the seed's content security policy. Focus, disabled, right-to-left and forced-color states are included (#247).
- **Queue wait timeouts explain the refusal.** Bounded build, deploy, install, setup, verify, export and import commands that reach the job queue's max wait say why they did not start and name the retry command, in terminal text and JSON, while keeping exit 75 (#253).

## 0.2.52

- **Shared job queues use one slot limit.** Every client sharing a queue directory admits against the same limit, so an older shell requesting three slots no longer holds up a five-slot queue. A live `config.json` slot limit is authoritative; otherwise the largest live client request sets the limit. Clients requesting a different limit see the queue's effective limit and configuration path. FIFO ordering, load admission and available-memory admission stay in place (#244).

## 0.2.51

- **The Run page keeps commands clear of Copy.** Command blocks wrap beside the button while there is room and below it at narrower widths. The dev sign-in hand-off page now shows the seed’s own logo, or its product name when it declares no logo (#236).
- **Missing scripts and mail credentials are named.** `rer run X` checks the checkout’s scripts before fetching or spawning pnpm, names a missing script and the available scripts, and exits 2. Setup and deploy dry runs list the declared mail provider’s own API key alongside `MAIL_API_KEY` and link the project’s deploy guide (#237).
- **Commands keep the caller’s tool order and explain failures.** Rer preserves PATH order while selecting its pinned Node and pnpm explicitly. A failed command names the executable, exit code or signal, a redacted output tail, and the retained full log (#240).
- **Deploy accepts migration history with gaps in name order.** Applied rows must each name a build migration once and match its recorded bytes, including reviewed rewrites. Rer applies the missing migrations in name order and verifies the final ledger by name and digest. Unknown names, changed bytes and unconfirmed claims remain refused. This supports HappyToHelp’s production upgrade when newer migrations sort below already applied rows (#241).

- **Companion recovery checks retained paths.** A legacy recovery confirmation refuses a symlinked retained checkout before reading it. Verify now exercises the companion OS boundary on macOS while retaining portable Linux coverage (#239).

## 0.2.50

- **Seeds can declare an owner sign-in route.** The delivery producer, in Base and in each seed's vendored copy, now accepts an optional `surfaces.app.signIn.ownerSignIn` path, such as `"/auth/owner-signin"`. This is the route that accepts the platform's owner sign-in grant. The platform binds `RER_PREVIEW_OWNER_SIGNIN` to the declared path, and only when a seed declares it. The path follows the same rules as `signIn.path`, and the producer still refuses unknown keys and values such as `//evil` or `https://x` (#234).
- **`rer dev` says when the computer is busy.** When the job queue or the machine's load holds a setup step until its wait runs out, `rer dev` (and setup, build, preview, deploy and verify) now prints "Not started: this computer is busy" with the measured 1-minute load, the threshold and what to do next: run the same command again, or raise `RER_JOBS_LOAD_THRESHOLD`. It exits 4, like the server load guard. Before, the hold was reported as "Local migrations failed". A real migration failure keeps its own message and captured output. The job queue's `maxWait` now bounds only a blocked wait, so a job the machine can run is admitted even when the queue's first lock, reclaim and sample pass takes longer than `maxWait` (#221).

## 0.2.49

- **Large imports no longer fail with D1's request limit.** The import kit sized each D1 batch from the data statements alone and left out the authority, progress, scope and return checks that `atomic()` adds to the same request. A large import could therefore build one request just over D1's limit and stop with 409 `IMPORT_D1_REQUEST_LIMIT`: Nook's 3,547-entry Slack import stopped at checkpoint 51, where the estimate said 524 statements and the request held 573 against 572 remaining. Each batch is now sized with `atomicCount()`, the same count `atomic()` sends. The apply, reverse and fenced-reversal planners share it, because undo had the same gap. Nook's import now applies all 3,547 entries in 78 saved batches (#230).
- **A native demo serves every built chunk as immutable.** The demo worker now sends `cache-control: public, max-age=31536000, immutable` for every hashed chunk the seed's build produced, taken from its Vite manifest or else its recorded `assetsDir`, as well as for the existing `/assets/` default. Before, seeds that build elsewhere, such as Lamp with `/app-assets/`, had their chunks revalidated on every use, so the start page's prefetch barely helped (#227).
- **`rer release` names the real validation error.** A validation failure now prints its own message, such as "CONTRACT.md must contain published clauses", in place of the generic "Release failed during argument, source or artifact validation", and still exits 2. The release catalogue reads clauses through `parseContract`, the same parser `rer check` and the run site use, so published clauses written as headings or bold paragraphs release just like the bullet form. `rer dev --as <email>` also matches a built-in persona by its address, so a person invited at a persona's address signs in as that invited person with the invited role (#231).
- Base's TanStack Start migration notes add one harness line for test queues: keep the producers, drop the consumers, and name a single opt-in for tests that need real consumers (#225).

## 0.2.48

- **The job queue no longer aborts or strands a waiting command under load.** Before, when another queued job's owner did not answer its 3 s identity probe, the waiting build, verify or deploy stopped with "Command failed; inspect the project operating documentation." A probe timeout now counts as "the owner may still be alive", so the waiting job samples again instead of giving up. The same holds for the queue lock and for nested-command membership, which had left a job queued behind its own parent until the queue's maximum wait. A recorded failed install is retried only when `pnpm-lock.yaml` or `package.json` changed since it failed. An error that is not one of rer's own now prints its message and a hint instead of the generic line (#219).
- **The demo start page warms the chunks the seed actually built.** The warm list now comes from the build output: the client Vite manifest when the build wrote one, else the build's `assetsDir` (recorded in `demo.json` from the loaded Vite config), else `assets`. Seeds that build to a non-default directory, such as Lamp's `/app-assets/`, had an empty warm list; Lamp's is now 32 chunks with the console's routes first (#223).
- **`rer export` and `rer import` show progress, and a crashed import cleans up after itself.** Export prints the expected time, then parts built, parts written and bytes with the time left (one line every 3 s, plus each phase edge). Import prints parts staged. An import that died part-way leaves staging that the next import removes, saying "Cleaned up an unfinished earlier import". An unexpected failure prints its error class or code and "Run the same command again; it starts over." (#224).

## 0.2.47

- **The publication scan resolves GitHub repositories in bulk.** Before, the scan looked up each GitHub repository a text names with its own REST call. Now it collects every reference first and resolves them together, in one aliased GraphQL query per 100 repositories, which also draws on GitHub's separate GraphQL budget. A repository counts as public or private only on a complete answer that is not disabled or locked. It counts as missing only when GitHub returns NOT_FOUND for exactly that name. Any other answer for a repository, and any batch that is not a complete HTTP 200 GraphQL document, falls back to the earlier strict REST lookup for that repository. Nothing is cached on disk. A run-oncall scan now makes 1 gh call instead of 19, and its report is byte-identical (#216).
- **Plainer terminal lines for someone new.** Queue lines now name the seed by its `seed.json` name, else its folder name, and never by its project or package id. `rer run` and the build step run package scripts with `pnpm run --silent`, so pnpm's `> package@version script` banner is gone and the script's own output and errors still show. Step 1 of the Run page now says the installer does not edit your shell files. It also says that the line it may end with puts rer on your PATH now and appends the same setting to your shell's startup file for new terminals (#215).

## 0.2.46

- **`rer companion` pairs your computer with a Run Edit Run app and runs its change requests here.** The local companion is now a `rer` verb: `map` approves one Git checkout whose `origin` is exactly the app's GitHub repository, `pair` redeems the one-use code from the app's Devices page, `codex-auth` or `claude-auth` sets up a dedicated executor home, `commands` approves setup and verify argv lists, and `run` takes jobs from the app. Each job starts from the exact commit the app names in a separate detached checkout, and the provider runs inside a macOS `sandbox-exec` boundary with no GitHub, Cloudflare or MCP credentials; on other systems `run` refuses before it asks for work. It makes outbound HTTPS requests only and opens no local server. State lives in `~/.rer-local` (`RER_LOCAL_HOME` picks another folder), the device key in a 0600 file. `status` prints the paired device, mapped projects, active job and pending events, never the key. Revoke a device in the app under Settings › Devices (#202).
- **A native demo frees its capacity place before it erases the visitor's storage.** Cancel, sign-out, expiry and a failed start now stop the copy and release its place first, then erase; a retry alarm repeats the erasure until it finishes. Before, a failing or slow erase (an upload still streaming into storage) held the place for up to an hour, so the next visitor could be refused. A start also re-checks that it was not ended while it extended its reservation (#213).

## 0.2.45

- **`RER_SERVER_LIMIT_FILE` sets the server limit from a file.** A start that sees it reads the positive integer in the named file and uses that as the limit, over its own `RER_SERVER_LIMIT` and over the limits running servers recorded, in both the launcher's check and the dispatcher's registry. A fleet's launcher points every run at one file, so a long-lived run that still exports an older `RER_SERVER_LIMIT` can no longer cap the rest. An unreadable file or a non-integer refuses the start naming the file; the limit refusal names it when it set the cap. Without the variable nothing changes (#205).
- **`rer deploy` retries a migration that D1 rolled back, when a reviewed rewrite replaced its bytes.** If a hosted D1 import fails, D1 rolls it back, but rer's ledger keeps an `applying` claim on the old bytes. Before, a reviewed rewrite in `migrations/rewrites.json` covered only an `applied` row, so `rer deploy` refused with `changed-or-uncertain-migration-history`. Now, holding its deploy state lock, `rer deploy` reruns a claim whose bytes are a declared `rewrites[].from`, using the current bytes. It does so only after the same proof that none of the effects are present, and it prints `Migrations: retried <name>: the earlier attempt was rolled back`. A claim on any other bytes is still refused, and the refusal now gives the exact `wrangler d1 execute` command, filled in, and says when running it is safe. A table the migration rebuilds no longer blocks the retry. The absence check also now fits within D1's limit on compound SELECT terms (#208).
- **A seed can declare the host a fresh checkout binds.** A seed's `commandAdapter({ host })` names `127.0.0.1`, `localhost` or `::1`, and a fresh checkout binds that host. Any other value is refused. A saved origin keeps its own host, and `--host` and the front door still take precedence. Auth declares `localhost`, because WebAuthn refuses an IP address as a passkey relying-party ID. In package mode Auth no longer needs the `pnpm patch` of `@runeditrun/rer`, which `rer check` SC-13 refused as a patched pin (#204).
- **`RER_SERVERS_DISK_FLOOR_GIB` sets `rer dev`'s free-disk floor.** The value is a number of GiB (decimals allowed, 0 for no floor). Unset, the floor is 15, as before. An invalid value refuses with exit 4 and names the variable. The disk refusal states the floor it used, the free space it measured and the path it measured, and names the variable. CI or managed build runners on small disks may set it lower, for example 4 (#210).
- **The hosted demo start page prefetches the console's chunks while the visitor waits.** `rer deploy --demo` writes an ordered list of the seed's hashed `/assets` chunks into the native demo bundle. The root and console layouts come first, then the console's own views, capped at 1 MiB gzip. The start page names them as `<link rel="prefetch">`. The first visit to each console view then finds its chunks already at the edge (Mango's first-visit navigation p50 went from about 380 ms to about 90 ms on a cold colo). The start request, the sign-in redirect and the CSP are unchanged (#207).
- **`rer dev` and `rer setup` no longer give up on a free port because the computer is busy.** Before, both free-port searches stopped on a wall-clock deadline. Under heavy load, `rer dev` could stop with "Could not find a free port … in time (system busy)" even with free ports ahead. Now both try the next 1000 ports and wait for each bind's own answer. They give up only when every candidate was refused, and the message names the range and the count (#211).

## 0.2.44

- **Under `rer dev`, a seed can link to another local seed over http.** The dependencies module accepts a provider address of `http://127.0.0.1`, `http://[::1]` or `http://localhost`, on any port, for the RER auth preset, but only when the app runs under `rer dev`. That lets a local Balm link to a local Auth. Every other `http` address, and every hosted deploy, still requires https (#196).
- **`rer deploy` sets or removes a group of secrets in one Worker version.** Name the secrets with the flag repeated, `rer deploy --set-secret A --set-secret B`, or as a comma list, `--set-secret A,B`, and the same for `--unset-secret`. Either every named secret changes in one new Worker version, or none does, so a seed page can give one copy-paste command for the whole group. Every named secret must be declared, and each one being set needs its value in the environment or `--env-file`. Otherwise rer names each missing secret and changes nothing. An unchanged repeat writes nothing. Other repeated flags are still refused (#199).
- **A seed's first hosted change no longer trips the credential scan on the /contract styles.** `contract-style.ts` renames its `TOKENS` constant to `DEFAULTS`. The CSS bytes are unchanged. The old name, given a long CSS value, matched the hosted change scan's credential rule (SEC-3). A seed that carries `src/base/runtime/contract-style.ts` picks this up on its next Base refresh (#203).
- **A test host now moves a seed's secondary demo hosts too.** Before, the run-demo template's "Scope the test host" step moved only the demo domain. Now it also moves every deploy-demo.json setting that equals `demo.<domain>` or ends in `.demo.<domain>`, placing each under `demo.test.<domain>`. A seed such as Lamp, whose demo has a secondary page host, can now plan a test-host demo. Production runs are unchanged (#200).
- **Base's user-facing copy uses US spelling.** The /run footer reads "MIT license". The sign-in alerts read "Your organization requires…" and "Sign-in was canceled at the provider." Setup's "Brand color" label, "Choose a color", the color validation messages and other CLI messages now use color, catalog and canceled. Identifiers, status codes and data keys are unchanged (#206).

## 0.2.43

- **The installer ends with the line that puts `rer` on PATH.** `install.sh` and `rer cli install` end with `Next, start an app: rer dev <owner>/<repo>`. When new terminals will not find `rer`, the last line is the one command that adds `~/.local/bin` for your shell, for example `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc && export PATH="$HOME/.local/bin:$PATH"` (bash: `~/.bash_profile` on macOS and `~/.bashrc` elsewhere; fish: `fish_add_path ~/.local/bin`; otherwise `~/.profile`). Once a startup file already adds it, no line is printed. The installer still never edits a shell profile itself (#190).
- **`rer run SCRIPT` runs a project's scripts without pnpm on PATH.** `rer run X -- ARGS` is `pnpm run X -- ARGS` with the pnpm and Node the checkout pins, taken from rer's own cache. `rer run` alone lists the scripts. Where a seed's docs say `pnpm run …`, a newcomer without pnpm can now run them (#190).
- **`rer install` no longer downloads a browser.** The Playwright browser a seed's tests use (about 99 MiB) downloads the first time a command needs it: `rer verify`, or `rer run` of a script that runs Playwright. An owner who only deploys never fetches it. `rer doctor` lists a browser not yet downloaded as a note, not a failure (#190).
- **`rer dev <owner>/<repo>` clones every release tag.** The clone uses `--filter=blob:none` instead of `--depth 1`: it has every commit and tag, and file contents arrive as a checkout needs them, so `git checkout <tag>` adopts an older release (#190).
- **`rer setup` says what a hosted deploy still needs.** An explicit `rer setup` ends with what `rer deploy` will need, read from the deploy declaration: the Cloudflare account ID and API token, each required secret not yet set, and production sign-in's mail inputs. With `--json`, the `setup-ready` event carries `neededForDeploy` (#190).
- **A busy computer no longer fails the first `rer dev` on the port search.** The search moves past a port in use as soon as it cannot bind it, and its time allowance grows with the load per CPU (15 seconds, up to 60). Before, every busy port ran a slow ownership check inside one 15-second budget (#190).
- **Plainer wording, less noise.** The installer says "start an app", not "start a seed". `rer export`, `rer reset` and `rer import` no longer print Node's "SQLite is an experimental feature" notice or wrangler's "Use --remote if you want to access the remote instance"; warnings and errors still print (#190).
- **A restore into a fresh install accepts the rows the seed's own migrations insert.** `rer import` into a fresh or reset install used to refuse any seed whose migrations insert rows, such as default settings, with only "(target_not_empty)". Now a table that holds exactly the rows a replay of the applied migrations leaves counts as empty, and the archive's rows replace them. Any other row still refuses, and the message names the table and the next step: keep a copy with `rer export`, then `rer reset --yes` and `rer import --input <file> --yes`. A non-empty bucket is named the same way. This covers local and Node runners; a hosted (Worker) import still needs `replaceableTables` (#193).
- **The owner can change their display name.** `/setup` shows "Your name" as an editable field, saved on Finish setup. `POST /auth/display-name` changes it later, and the reference app's Operator access panel has a "Your name" form (#193).

## 0.2.42

- **`rer export` never exports the local copy under a hosted address.** `rer export --origin <hosted address>` used to ignore the address and export this computer's books, so an owner who believed the hosted books were saved could take them down and lose them. Now `--origin` or `--target remote` stops before anything runs (exit 2) and saves nothing. The message says this exports only the local copy and to keep the hosted install until its data is saved. It also names the command that exports each hosted database the checkout deployed, run with the Cloudflare credentials that deployed it: `npx wrangler d1 export <database> --remote --output exports/<database>.sql`. It lists the R2 buckets that command does not cover. A finished export's last line names the copy: "Exported the local copy to exports/x.rer (…)". RUN-LOCALLY.md now says to save the hosted data this way before `rer deploy --remove --yes` (#194).
- **`MAIL_FROM` takes a display name.** `rer deploy` accepts `MAIL_FROM=Your Business <billing@example.com>`, quoted or not, as well as a bare address. These are the forms the mail runtime sends from. An invalid sender names both accepted forms instead of only "missing or invalid: MAIL_FROM" (#194).
- **`rer dev --as <email>` names the people it takes.** An email that is no one in the local database no longer gets "Unknown dev persona". The message lists every persona with its email, and every invited or active person. It also says that someone added only to the app's own records can sign in once the app invites them, which sends no mail locally (#194).

## 0.2.41

- **A run site's custom-domain readback waits for the domains to go live.** After `rer deploy --site` attaches its custom domains, it now polls the zone's Custom Domain list inside the deploy's readiness window until every hostname is listed on the site's Worker. The wait starts at 2 seconds and doubles up to 10 seconds. A hostname already on another Worker is still refused at once. A hostname still missing when the window ends fails as `domain-readback-mismatch` and names it. Before, the deploy read the list once, so a new zone's normal lag failed a deploy that would have gone live (#183).
- **A native demo's start passes the visitor's address to the seed.** When a native hosted demo starts, its seeding request to the seed's `/health` now carries `cf-connecting-ip` with the visitor's client address, as every later request does. Seeds that admit requests by client address, as Dial does, now start without workarounds in the seed (#188).
- **Base's docs lead with the one-line start.** The foundation template's README, ONBOARDING and OPERATIONS, and RUN-LOCALLY.md in the default seed and the export, now open with `npx -y @runeditrun/rer dev just-every/<repo>`. They give `rer setup` for setting up without starting, and the installer form `curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/<repo>` for a machine without Node 22. Composed editions name their own `run-<edition>` repository (#185).
- **The publication scan accepts rer-project.json alone.** A seed's destination is valid with rer-project.json alone, edition.json alone, or both. Each manifest that is present binds its id, and rer-project.json also binds `sourceRepository`. Before, the 13 seeds whose edition.json was removed in the rer-project.json rollout failed `publish-check` with `destination.invalid` (#187).

## 0.2.40

- **The /contract clause table keeps clause IDs whole.** A clause ID or kind never breaks across lines. The ID column is sized from the longest clause ID in the contract, so a long ID like `DEPENDENCY-001` fits on one line. Titles wrap only between words, and only evidence paths and gap text may break inside a word. The kind now sits under the clause ID instead of in a column of its own.
- **The /contract page is denser and easier to scan.** Rows are tighter. The split by kind fits on one line on a desktop and shows one count per line on a phone. On a phone, clause cards use the full width. When the sticky "Progress by area" card holds more than fits, a shadow at its edge shows there is more to scroll.
- These changes are to `contract-page.ts` and `contract-style.ts`, which a seed carries in `src/base` from Base. A seed's site entry needs no change.

## 0.2.39

- **A seed's CONTRACT.md is parsed and checked.** `rer check` and `rer build --site` now parse a seed's CONTRACT.md with one parser: its clauses, the `## Status` table (judged-at line, header, one row per defined clause, kind, status, evidence and gap), the summary counts and the Product target. Clause IDs follow one rule, shared with the release catalogue: `AREA-NN(N)`, or the legacy `A1` form. `rer check` reports each problem as a failing `CONTRACT.status` clause naming the line, and reports each cited evidence path missing from the checkout as `CONTRACT.evidence.<ID>`.
- **The run site has a /contract page.** `rer build --site` renders the parsed contract at `/contract`: progress by status, a split by kind, the Product target, progress by area, and every clause with status filters and search. The Run, home and 404 headers link Contract only when the page exists. Base's template and default seed render it. An existing seed's site entry needs three lines to do the same (gr-base-199's report shows them): import `contractPageHtml`, take `{ contract }` in `sitePages`, and add the `/contract` page.
- **Release note: a non-canonical or malformed CONTRACT.md now fails `rer check` and `rer build --site`.** Each problem's line is named, and a failed site build leaves the previous site as it was. Seeds without a CONTRACT.md are unaffected. A seed whose site entry has not been updated still has its CONTRACT.md parsed, but gets no `/contract` page.
- **`rer deploy` redacts by what a value is.** Declared non-secret settings now print in full, so the final line can name the address: "Sign in by email at https://<host>". These are `vars`, `originVar`, `publicOriginSetting`, setup fields that are not secrets, and names in the new optional deploy-declaration key `publicSettings`. Declared secrets, generated secrets, `CLOUDFLARE_ACCOUNT_ID`, credential-named keys and values that carry credentials stay redacted everywhere: stdout, stderr, `--json` and logs. A secret also listed in `publicSettings` stays redacted. Undeclared `--env-file` values stay redacted too, and the output names them and says to add them to `publicSettings`.
- **Release note: `publicSettings` is a new optional deploy-declaration key.** It takes a list of upper-case setting names that a hook reads but that are not bindings, such as hosts, origins, names or regions. An invalid list is refused.

## 0.2.38

- **Local settings never reach a deployment.** `rer build`, the build `rer deploy` runs, and every custom deploy hook now run with the checkout's local settings files (`.dev.vars`, `.env`) moved aside, and Wrangler's `.env` and `process.env` loading is switched off. A hard kill puts the files back on the next run. If build output still holds a `.dev.vars*`, `.env*` or `*.env` file, it is refused, naming the file, before anything is uploaded. This applies to `rer build`, `rer deploy`, the deploy kit, the container image build and the delivery package. Before, a seed whose build copied `.dev.vars` into `dist/client` uploaded it as a public Worker asset, and the demo container image copied `dist/server/.dev.vars`. No live deployment was affected. The Vite plugin that drops these files from every build now lives in onboarding (`@runeditrun/rer/local-variables-output` in package mode), and the seed template uses it too.
- **Generated deployment secrets are kept and reused.** Secrets rer generates for a deployment, such as the session and subscriber-link keys, are saved in `.rer/deploy/<env>.secrets.env`. The file is owner-only and Git-ignored, and every redeploy reuses it and says so. An existing unsubscribe link stays valid and the operator session stays alive across a redeploy. `--rotate-secret NAME[,NAME]` replaces the named secrets on purpose.
- **Release note: a custom-hook redeploy without that file now stops instead of rotating.** Custom-hook installs deployed before this release have no `.rer/deploy/<env>.secrets.env`. If the live Worker already holds the secrets, the next redeploy refuses before any upload and names them. Restore the file, or pass `--rotate-secret NAME` to rotate on purpose. Before, the redeploy rotated those secrets silently, which broke existing links and sessions.

## 0.2.37

- **A native demo's D1 answers `withSession`, `dump()` and `meta.size_after`, as production D1 does.** In a native hosted demo, `env.DB.withSession(...)` now returns a session whose `prepare`, `batch` and `getBookmark` work against the visitor's own database. Each visitor's database is a single primary, so every constraint or bookmark is already met and the bookmark stays the same. Before, a seed that read through a session hung: Slate's feature routes never answered. `dump()` now exists and rejects with `D1_DUMP_ERROR`, as production D1 does. Before, Uptime's owner-session revoke bound `db.dump` and answered 503 `auth_unavailable`; it now answers 404 `session_not_found`, once Uptime takes this release. Query `meta` adds `size_after`, which Orbit's archive budget reads.
- **A native demo's D1 errors read as D1's do.** SQL errors are `D1_ERROR: <SQLite message>`, and `exec`, type and missing-column errors carry D1's codes. Each carries the original error as its `cause`. Seeds that classify errors by their D1 text, such as Mango, Oncall, Spool, Uptime and Chest, behave as they do in production.
- **An unknown D1 property reads `undefined`, as on real D1.** Feature detection takes its fallback. The first read of each unknown name per isolate logs `D1_UNSUPPORTED: <Kind>.<name> is not available in hosted demos` in the Worker's tail, so a seed that calls a missing method leaves a trace.

## 0.2.36

- **A native demo keeps each visitor's R2 files in that visitor's own storage.** A native hosted demo now stores R2 objects, their metadata and multipart uploads per binding in the visitor's own Durable Object storage, next to the app. Before, every visitor shared one demo-owned bucket, often far from the visitor. File reads and writes now answer from where the visitor is. Measured from Queensland on Beam: opening a file took 55 ms instead of 256 ms, uploading 207 ms instead of 1543 ms, and starting the demo 1.64 s instead of 2.65 s. One visitor's objects may total 256 MiB; a write past that fails with R2's error for an oversized upload. Expiry erases a visitor's objects along with the rest of their storage. A new demo creates no R2 bucket.
- **Paired-runtime tests survive a port clash.** When a loopback port is taken, the seed's paired-runtime test helpers retry on a fresh port. When one of a pair fails to start, they close the one that did start, so a clash fails within seconds and leaves nothing running.

### Upgrade notes

- On the next `rer deploy --demo`, a host deployed by rer 0.2.30 to 0.2.35 has its shared demo R2 bucket emptied and deleted, and the command reports this. The bucket is removed only while the deployed Worker still proves it owns it; a bucket it does not own is left alone. `rer deploy --demo --remove` still removes a bucket left by an older host.
- Visitors' files from the shared bucket are not carried over: each demo visitor already starts from seed data.
- Seeds that worked around a distant bucket (for example, by putting objects in parallel) can drop the workaround.

## 0.2.35

- **The Run page starts a seed without Node.** The shared /run page has two steps. Step 1 is `curl -fsSL https://runeditrun.com/install.sh | sh`, which brings its own Node and changes no shell settings. Step 2 is `rer dev <owner>/<repo>`, with `cd <folder> && rer dev` to start it again later. `npx -y @runeditrun/rer dev <owner>/<repo>` remains only as the alternative under "Already have Node 22 or later?". Before this, a newcomer without Node got `sh: npx: command not found` at step 2, because the installer keeps its Node private. Step 2 is built from Run data's existing `clone` line, so seeds need no edits. RUN-LOCALLY, HOMEPAGE-VARIANTS, SEED-COMMAND-CONTRACT and the READMEs describe the two steps, and the default and foundation Run requirements no longer say "Needs Node 22".
- **install.sh names the next step.** Run with no arguments, `install.sh` now ends with `Next, start a seed: rer dev <owner>/<repo>`. It still puts no `node`, `npm` or `npx` on PATH.

### Upgrade notes

- A seed refreshes its copy of the /run page and docs from Base to get the two steps.
- The installer served at runeditrun.com takes its text from the published package, so the Next line arrives with this release.

## 0.2.34

- **Optional deploy secrets.** A deploy declaration's secret entry may add `"optional": true` for an integration's credential (Pier, Stripe). When neither the Worker nor the deploy inputs hold it, the first deploy succeeds without binding it and reports `Optional secrets not set: NAME`, and a dry run names optional secrets that were not supplied. Health waits only for required secrets, and a missing required secret still refuses before any write. `rer deploy --set-secret NAME` and `--unset-secret NAME` record the Worker version they make, so the next deploy accepts that Worker and an unchanged repeat writes nothing. A declaration without `optional` plans and fingerprints exactly as before.
- **A redeploy waits out a version-readback 404 and resumes on its own fingerprint.** After an upload, a 404 with Cloudflare code 100146 on the read of the version just uploaded is waited out within the existing 90 s readiness window; any other error still fails. If an earlier run lost that readback, the next deploy accepts the live version when it carries the pending upload's fingerprint as both its `RER_DEPLOY_FINGERPRINT` binding and its `rer-deploy:<fingerprint>` annotation, records its ids, and continues, with or without a receipt. Any other live version is still refused. New state files no longer save the pending build hash, and older ones that have it still load.
- **The Run page leads with the one-line start.** The shared /run page, SEED-COMMAND-CONTRACT, RUN-LOCALLY and HOMEPAGE-VARIANTS lead with `npx -y @runeditrun/rer dev <owner>/<repo>`, then `cd <folder> && rer dev` to start again; the curl and npm global installs stay as the alternative. `foundation initialize` and the template write that line into `run.json`.
- **Install, export and deploy tell a stranger what happened or is needed.** A failed install step prints `Install step failed: <step>`, its command, exit code, the last 20 lines of output and the checkout path of its full log (`--json`: `error.step`). This covers a pinned `@runeditrun/rer` install, the frozen dependency install and the Playwright browser download. `rer export` no longer prints Durable Object warnings and ends with `Exported <path> (<size>): <n> tables, <rows> rows`; the receipt is the `--json` result. Without Cloudflare values, deploy names deploy.json's new optional `deployGuide` (an https URL), or else the API token page and the account permissions the declaration needs. `--dry-run` goes ahead without mail inputs and OWNER_EMAIL, and lists them under "Needed for a real deploy" (`--json`: `neededForRealDeploy`).
- **Native demos load WebAssembly and data modules.** A native hosted demo now carries every Worker build module that deploy-kit uploads: `.js`/`.mjs` as JS, `.txt`/`.html`/`.sql` as text, `.wasm` as WebAssembly and `.bin` as data. A type with no Loader kind is refused at `rer deploy --demo`, and the message names the type and the file. A failed demo build prints its reason (the build's exit, its last 40 lines of output and the log path, or the bundle-preparation error naming the file) in the output and in the capture log.

### Upgrade notes

- Update the exact rer package pin, or refresh vendored operating commands, to receive these changes.
- A seed whose integration works without its credential (Barrow and Stall without Pier or Stripe) marks that secret `"optional": true` in its deploy declaration.
- A project with its own deploy instructions can add `"deployGuide": "https://…"` to deploy.json.
- A seed refreshes its copy of the /run page and docs from Base to get the one-line start.
- A hosted demo that kept WebAssembly or data modules out of its Worker build can put them back; they ship on the next `rer deploy --demo`.

## 0.2.33

- **CodeQL-clean mail and logout copies.** mail's `parseAddress`, `parseHeaders` and `messageIds` now parse in linear time, without backtracking regular expressions. Results and error codes are unchanged, and U+2028/U+2029 in a display name or header line is still refused. In dependencies' back-channel logout, the session fence is read from the exact `events` key with `Object.hasOwn`. Seeds that patched these files in their recorded Base copies can now refresh to Base's bytes.
- **Signing out of a hosted demo ends the copy.** In a native hosted demo, `POST /auth/signout` first lets the seed sign the visitor out. The visitor's copy then ends and its storage is erased, the same as when the hour or idle time runs out. A form navigation gets the ended page with "Start a new demo"; a script gets the seed's own answer, and its next page load finds the ended page. A refused sign-out (4xx/5xx) leaves the copy running.
- **An unreadable demo start is a 400.** A `POST /__demo/start` whose body is not a readable form (an empty body, JSON, or broken multipart) is refused with 400 "The start request was not a readable form." before the human check or any reservation, instead of being reported as a failed start.

### Upgrade notes

- Update the exact rer package pin, or refresh vendored operating commands, to receive these changes.
- A seed that fixed `modules/dependencies/logout.mjs` or mail files in its own copy runs `refresh-base` to the release commit. If it dropped those files from its copy record, it puts Base's bytes back with `git -C <base> show <commit>:<path>`, re-records the containing copy (`record-base src/modules/dependencies modules/dependencies <commit>`, and the same for `modules/mail`), and expects `verify-base` drift 0.
- A hosted demo picks up the sign-out and start changes on its next `rer deploy --demo`.

## 0.2.32

- **One line from nothing to a running seed.** `rer dev <repo>` clones the seed, installs its dependencies, sets up the local owner and starts the signed-in app, so `npx -y @runeditrun/rer dev just-every/run-inkwell` works from an empty folder and also installs the rer CLI. `rer setup <repo>` stops after setup and prints the next command; `rer install <repo>` stops after dependencies. `<repo>` is `<owner>/<repo>`, a GitHub HTTPS URL (with or without `.git`) or any git URL. The clone goes into `./<repo name>` unless `--dir DIR` says otherwise; an existing clone of the same repository is reused and any other non-empty folder is refused. Inside a checkout with no repo argument every verb behaves as before. `install.sh` forwards its arguments after installing (`curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-inkwell`). Verb help and `rer describe` list the repository forms, also for checkouts that pin an older rer.
- **Business CLI.** `rer business connect` pairs a device through browser number approval and keeps its credentials in the OS keychain. `run`, `next`, `answer`, `vendor-key`, `token`, `status` and `disconnect` follow the platform's task protocol: audience- and task-bound tokens, grant and fence echoes, numeric checkpoints, events, completion and enum release reasons. `rer business answer TASK VENDOR USAGE [CONFIDENCE]` picks a vendor from the question's `answer_schema` (including `none`) and sends only `{vendor_id, usage, confidence}`; free text is refused before any request, and owner-only tasks stay in the browser. Discovery uploads carry only the fields the server accepts and must fit the grant's cumulative quota; an unavailable vendor grant reports `connected_runner_required` and releases as `paused`. Bundled adapters: Sentry, UptimeRobot, PagerDuty and Calendly.
- **Business scan output is smaller and repository-aware.** Identical `(kind, value, repo, class)` signals emit once with a numeric `count` and the first locator. Config keys come only from JSON, YAML and TOML files, at most 200 per file. Secret files still emit one `secret-file` signal per path with its own size and mtime. Nested Git repositories own their signals and repository-relative locators. Linked worktrees and agent or editor work folders are skipped and counted by kind without paths.
- **Canonical origin for owner deploys.** A deploy declaration may name `"publicOriginSetting": "PUBLIC_ORIGIN"` beside `originVar`. `rer deploy` reads that setting from saved settings, the process environment or `--env-file` (later wins) and sets `originVar` to it. The value must be `https://host[:port]`; credentials, paths, queries, fragments and malformed input are refused before any build or provider write. Readiness, health checks, resource identities and the recorded owner stay on the workers.dev deployment; without the setting nothing changes, and an unchanged repeat makes no provider writes.
- **Run-site token.** SEED-COMMAND-CONTRACT.md now lists the run-site deploy token's permissions: Workers Scripts: Edit on the account, and Zone: Read, DNS: Edit, Workers Routes: Edit and Dynamic URL Redirects: Edit on the run site zones.

### Upgrade notes

- Update the exact rer package pin, or refresh vendored operating commands, to receive these changes. The repository forms of `dev`, `setup` and `install` belong to the installed CLI and work with any checkout pin.
- A seed that serves on a custom domain adds `"publicOriginSetting"` to its deploy declaration and supplies the origin in settings, the environment or `--env-file`.

## 0.2.31

- **Each seed's verify workflow.** For a GitHub source, `rer release` takes the verify workflow from `--verify-workflow NAME_OR_FILE`. If that is absent, it uses the selected commit's `rer-project.json` `verifyWorkflow`, then `.github/workflows/verify.yml`/`verify.yaml`, then exactly one workflow named `verify`, in that order. Names, full file paths and basenames match case-insensitively. An explicit selection must resolve uniquely and never falls through. An ambiguous selection blocks and lists the candidates with the `--verify-workflow` remedy. The exact-SHA run checks are unchanged. `gates.verify` in the receipt and site provenance records `workflowFile`, `workflowName`, `workflowId`, `runId` and `runUrl`. `operations.verify` is unchanged.
- **`rer business scan [DIR...] [--json]`.** Names-only discovery of package, environment, CI, infrastructure and configuration names in local directories, outside RER checkouts too. It needs no install, project code or network. It prints one JSON document, `{schema: "rer-business-signals/1", source: "local", signals, withheld}`, and each signal has a relative `locator`, a `repo` basename, a `live-use`/`trace` class and `observedAt`. Secret files are never opened and contribute only filename, path, size and mtime. Sensitive-looking outbound names are dropped and counted in `withheld`.
- **Opt-in import door.** import-kit's `createImportDoorHandler` (`modules/import-kit/src/door/`) is a D1-only door that a seed may mount under POST `/api/rer/import/{uploads,plan,apply,status,reconcile,undo}`.
  - It returns 404 until the owner opts in through `writeImportDoorSettings`.
  - Every request needs a fresh single-use ES256 grant, lasting at most five minutes, from the owner-claim key ring.
  - Uploads are resumable and SHA-256 checked. Plan makes no writes, and apply runs bounded batches bound to the owner's approved plan fingerprint.
  - Bounded catch-up stays strictly below 5% of the baseline. Reconcile and owner undo are included.
  - Base mounts it in no seed.

### Upgrade notes

- Update the exact rer package pin, or refresh vendored operating commands, to receive these changes.
- A seed whose verify workflow is not `verify.yml`/`verify.yaml` or named `verify` sets `"verifyWorkflow"` in `rer-project.json`, or passes `--verify-workflow`. It no longer needs `--local-verify` for a GitHub release.
- The import door is opt-in: a seed mounts the handler, applies `importDoorSchema` in a new numbered migration, and copies import-kit's `CONTRACT.md` and `src/door/README.md`. See "Optional grant-authorised import door" in SEED-COMMAND-CONTRACT.md.

## 0.2.30

- **Hosted demos run as native Workers.** `rer deploy --demo` gives each visitor their own Worker Loader isolate of the seed's ordinary production bundle, with SQLite Durable Object storage and static files served at the edge, instead of a Cloudflare Container. Docker and the Containers permission are no longer needed for a new demo host. Portable container hosting (`rer build`/`rer deploy --platform container`, Node/workerd and SSH) is unchanged; only the hosted-demo image, runtime and placement code are removed.
- **Seed bindings in native demos.** The seed's Wrangler configuration supplies every D1, R2 bucket, queue and local Durable Object class: D1s and seed DOs get separate SQLite facets per visitor, R2 keys are prefixed by visitor and binding, and alarms deliver UTC crons, seed DO alarms and durable queue batches (ack/retry, delays, dead letters). Own-host reads keep the visitor's context, and a narrow resource bridge keeps seeds away from front admission and diagnostics. Unsupported bindings are refused by name at demo build.
- **Demo egress guard.** Native visitors' outbound requests go through the same `demo-egress` guard as before: direct mail/SMS provider APIs (SendGrid, Resend, Twilio, Mailgun, Postmark) and SMTP ports are refused, and reads of the demo's own hosts stay inside that visitor's copy.
- **Removal.** `rer deploy --demo --remove --yes` empties and removes the demo-owned R2 bucket and deletes the demo's Worker and Custom Domains covered by its ownership record, reading back their absence; an existing legacy Container application is removed only when its namespace proves ownership.

### Upgrade notes

- Pin rer 0.2.30 and run the same demo workflow. The Worker id and `demo.<domain>` stay the same. The first deploy verifies the previous version's ownership record, removes its Container application by exact id and migrates `DemoContainer` to `NativeDemo` (keeping `DemoCapacity`). Visitor copies that are running end during the upgrade. That one deploy's token still needs Containers: Edit; later deploys do not.
- `deploy.json` no longer needs `"container"` in `platforms` for a hosted demo. Retired sizing and mode keys in `deploy-demo.json` (such as `instanceType`) are consumed with a migration notice; remove them when next editing the file.
- Worker Loader/Facets access on Workers Paid is required; no Workers for Platforms subscription is needed.

## 0.2.29

- **Placeholder mark (SC-14).** While a seed's logo, favicon or app mark is byte-equal to Base's placeholder mark, `rer check --profile first-party`, `rer build --site` and `rer deploy --site` print one warning naming the files (a `placeholder_mark` warning event under `--json`) and still succeed. `rer release` refuses the placeholder unless `--allow-placeholder-mark` is given; the receipt then records `placeholderMark: { allowed: true, files }`. Base's own projects are exempt.
- **Readable actors and evidence.** `foundation/runtime/actor.ts` (seeds: `src/base/actor.ts`): `actorLine` renders "<display name> · <time in the business time zone>", with "Former member" for an unknown actor. `evidenceHtml`/`evidenceFields` render evidence or details as labelled fields, never raw JSON or `[object Object]`. `EditionIdentity` gains an optional `timeZone`.
- **Refresh-safe forms.** `foundation/runtime/command-receipts.ts` and `.sql`: create forms carry a command key, and `runOnce` returns the first result for a replayed POST (409 while it is in flight). `seeOther` answers 303 to a GET. One-time secrets are read from the receipt once. Archives never carry `rer_command_receipts`; new foundations get `0015_command_receipts.sql`. In the default seed, `/app/people` is server-rendered and `POST /api/people` honours `Idempotency-Key` (migration `0025_command_receipts.sql`).
- **Invited people sign in with one click in dev and demo.** Invited and active people get the owner's **Sign in as <name>** action at `/signin` and beside their operator record. `rer dev --as EMAIL` prints their one-click entry. Mail stays suppressed and there is no outbox. Invitation expiry, cancellation, role, allow-list and inviter-authority checks still apply. Production keeps email sign-in and refuses the one-click route.
- **Mail threading.** The `rer` mail adapter sends an optional `messageKey` (1–200 characters of `[A-Za-z0-9._:-]`, validated before any request) and returns the relay's Message-ID as `providerMessageId`, so a follow-up can set In-Reply-To/References. Other providers refuse `messageKey`.
- **Browser-free agent check.** The default seed and foundation template declare `verify:agent` (build, typecheck, offline `source:check`, `verify:base-source`). Platform runs it ahead of `verify:fast`; full `rer verify` stays in CI.

### Upgrade notes

- Update the exact rer package pin, or refresh vendored operating commands, to receive these changes. Seeds adopt the runtime files (`src/base/actor.ts`, `src/base/command-receipts.ts` and the receipts migration) on their next Base refresh; see "Seed mark, readable actors and refresh-safe forms" in SEED-COMMAND-CONTRACT.md.
- A seed still carrying Base's placeholder mark now needs `rer release --allow-placeholder-mark` until it has its own mark.

## 0.2.28

- `rer release` of a GitHub source uses the exact source commit's completed successful **Verify** run instead of re-running the seed's full verification locally. Only a `push` or `workflow_dispatch` run on the default branch, or on the version's release tag when that tag resolves remotely to the same commit, qualifies; PR runs, other SHAs, repositories, branches and unsuccessful runs do not. The receipt and site provenance record the repository, commit, workflow, run id and URL. The producer still installs frozen dependencies, runs the committed `build` script, scans publication history and packages locally; a local install or build failure still blocks. A missing green Verify, or a GitHub API or authentication failure, blocks and names the exact SHA.
- `rer release --local-verify` keeps the previous path: frozen install, `pnpm run verify` and, when declared, `pnpm run verify:release`. Sources with neither a GitHub origin nor a committed `rer-project.json.sourceRepository` keep that path without the flag.

### Upgrade notes

- Update the exact rer package pin, or refresh vendored operating commands, to receive these changes.
- `rer release` now needs `gh` authenticated with read access to the source repository's Actions runs, and the exact commit pushed with a green Verify on the default branch or release tag. Pass `--local-verify` to verify on the producer machine instead.

## 0.2.27

- `rer release` of an exact source commit scans source history against the repository's public history. When the checkout's origin is a confirmed public GitHub repository, its default branch and published tags are the scanner's public base, so findings already public are classified pre-existing and unpublished content still blocks. `--public-base GIT_URL#BRANCH` selects public history explicitly; it cannot be combined with `--onto` or `--clean-history`.
- On a busy machine, a process-table read that outlives its ordinary bound is awaited for up to 25 more seconds with a `RER_PROCESS_INSPECTION_SLOW` warning, instead of failing a passing run's cleanup. Cleanup still fails only on owned processes observed alive.
- Setup, local import/restore, reset and local startup hold the checkout's exclusive operation lock through completion, and every local ownership check falls back to that lock proof when `lsof` does not answer within three seconds. Canonical-state commands then probe existing SQLite databases with an immediate exclusive transaction that rolls back, and refuse when another process holds a SQLite lock. Demo uses the lock proof without opening canonical SQLite.
- `modules/operator-auth/policy.d.mts` ships client-safe types for `normalizeEmail`, `emailDomain` and `safeReturnTo`.
- `DEMO.md` says that new visitors may get the previous demo version for several minutes after a deploy (about 7–9 minutes measured), so measure about 10 minutes after a demo deploy.

### Upgrade notes

- Update the exact rer package pin, or refresh vendored operating commands, to receive these changes.

## 0.2.26

- The `rer` mail adapter carries `List-Id`, `List-Archive`, `List-Help`, `In-Reply-To` and `References` to the Managed relay as its `listId`, `listArchive`, `listHelp`, `inReplyTo` and `references` fields, and refuses invalid values before sending. Other raw headers stay refused.
- Hosted output takes Managed-mail credential stand-ins from the seed's mail spec when `mail.providers` includes `rer`, so a Managed seed no longer has to list them in `deploy.json`. `export/SEED-COMMAND-CONTRACT.md` documents the own-host and Managed contract.
- In a hosted demo, the app's fetches to its own demo hosts (primary and declared secondary) are served by its own container as the same visitor, with no network egress. Every other destination still goes through the demo egress.
- `rer deploy --demo` waits up to 10 minutes for each demo hostname to present a verified TLS certificate, and fails naming what each host last answered.
- Demo hosts on Turnstile testing keys start demos only when the start carries the deploy's measurement token, as the cookie `rer_demo_measure` or the header `x-rer-demo-measurement`. `rer deploy --demo` uses `RER_DEMO_MEASUREMENT_TOKEN` when it is set; otherwise it writes a token per deploy to `.rer/demo-host/measurement-token` (0600) and prints that path, not the token.
- Demo image builds accept `MAIL_RELAY_URL` as public Managed-mail configuration, alongside `MAIL_PROVIDER` and `MAIL_FROM`.

### Upgrade notes

- Update the exact rer package pin, or refresh vendored operating commands, to receive these changes.
- A demo deployed to a test host (Turnstile testing keys) needs its measurement token to start demos: set the repository secret `RER_DEMO_MEASUREMENT_TOKEN`, which `run-demo.yml` passes to `rer deploy --demo`, and send it with each measurement start.
- Remove `MAIL_RELAY_URL` from `deploy.json` secrets and keep it as a public spec or Wrangler variable.

## 0.2.25

- Invitations stay valid for seven days (`invitationSeconds`), separately from sign-in and step-up links, which keep their short lifetime.
- Demo and Dev title suffixes are added once, including for missing, empty and suffix-only titles.
- The shell installer acquires checksum-verified Node 22 in rer's private prefix when needed, leaving system tools alone. The launcher keeps using it without Node on PATH. `rer install` and `rer verify` acquire the checkout's Playwright Chromium and headless shell; `rer doctor` reports missing browser files with `rer install` as the fix, including through the global command for older checkout pins.
- Portability imports stage their writes in batches within D1's transport budget, with a durable cursor, so populated archives no longer hit `D1_RPC_TRANSPORT_LIMIT`. A same-hash retry resumes an interrupted part, and conflicting content is refused.
- On a fresh hosted deployment, the owner claim waits through a new route that still answers 404, within the upload propagation window. Asset uploads and checks replay a transient asset failure once; a final asset failure names the asset and its HTTP status.
- Environment removal retries transient provider 5xx responses within its deadline. A failed removal names the resources still present or not confirmed absent, and gives the same command to finish.
- Demo image builds accept `MAIL_PROVIDER` and `MAIL_FROM` as public configuration when the managed-mail spec declares them public. Credentials as image variables are still refused.
- A migration whose D1 import failed is retried by the next deploy of the same bytes, once rer proves none of it applied. Otherwise it stays refused as `uncertain-migration-claim`, and `rer deploy` names the migration, what is present and the exact recovery step.
- A failed D1 import keeps Cloudflare's codes and messages (credentials and URLs removed, 300 characters each) and names the migration it was running.
- The deployment spec emits the optional `surfaces.app.signIn` and `nativeExport` declarations from packaging `artifact.specInputs`, using platform's field rules.
- The owner-claim recovery command prints a relative cwd.
- The import-kit security test's fixture token now starts with `synthetic-` (`modules/import-kit/tests/readers/security.test.ts`), so credential scans no longer match it.

### Upgrade notes

- Update the exact rer package pin, or refresh vendored operating commands, to receive these changes.
- A deployment stuck at `changed-or-uncertain-migration-history` because its last migration stayed `applying` after a failed import recovers with a plain `rer deploy` of the same build, when that migration's effects are absent.
- Remove `MAIL_PROVIDER` and `MAIL_FROM` from `deploy.json` secrets and keep them as public spec or Wrangler variables.

## 0.2.24

- Hosted demos stay up through redeploys. The demo's Container application keeps a live demo's instance for an hour (`rollout_active_grace_period`), so a deploy that changes the image, instance type or limit no longer ends idle visitors' demos ("This demo has ended" within two minutes before).
- Hosted demos wait out Cloudflare placement. A fresh application keeps 7 prepared instances; the eighth concurrent demo waited 16-37 s for Cloudflare to place another. Placement waits now renew the 45-second boot budget up to 90 seconds and keep the visitor's reservation. The application's own `max_instances` is twice `maxInstances`, so instances Cloudflare still counts after demos end never refuse an admitted visitor; admission still holds at `maxInstances`.
- A new demo copy that takes over two seconds to answer is a pending start instead of a 502, and a slow status read stays pending instead of a 503.
- The start page signs in about half a second sooner: each status poll is held until the start changes, and the reservation is extended alongside the owner claim.
- `deploy-demo.json` takes an optional `ownerEmail`, the address the demo's owner signs in as and seed screens show (`owner@demo.invalid` unless set).
- Each demo admission logs `demo_admitted` with the user agent and network, so a held place can be joined to whoever started it. On test hosts, automated browsers pass Turnstile's always-pass testing keys and hold real places.
- Run-site deploys wait through Cloudflare propagation after a fresh upload, within a 90-second window, and name the serving and newest versions on a timeout.
- Every Cloudflare list read shares one pagination reader; an incomplete list stops with `provider-incomplete-pagination` instead of treating a resource as absent. Environment removal detaches queue consumers before deleting queues and confirms their absence.

### Upgrade notes

- Redeploy the hosted demo (`rer deploy --demo`) once to apply the hour-long rollout grace and the doubled provider limit. The deploy that first sets the grace may itself still replace live demos, so run it when no visitor is mid-demo.
- Add `"ownerEmail"` to `deploy-demo.json` for a plausible owner address on demo screens.

## 0.2.23

- Managed mail (`rer` provider) works from Cloudflare Workers. Mail transport always fetches with `redirect: 'manual'`, because Workers reject `redirect: 'error'`, which made every relay send end as `transport_uncertain` without a request. A relay 3xx is never followed and is reported as `rejected` (`provider_redirected`).
- The `rer` relay adapter accepts `Auto-Submitted: auto-generated`, which Base's sign-in and invitation mail sets, and does not transmit it: the platform relay sets it on every message. It maps `List-Unsubscribe` and one-click `List-Unsubscribe-Post` to the relay's `listUnsubscribe` and `listUnsubscribePost` fields. Values the relay would refuse are refused before sending, and every other header is still refused.

### Upgrade notes

- Mail transport now passes `redirect: 'manual'` to an injected `fetch`. A seed that wrapped fetch for the `rer` relay to get around the Workers redirect error must remove that wrapper when it refreshes `modules/mail` or pins 0.2.23. A wrapper that insists on `redirect: 'error'` (as Spool's `src/auth/mail-fetch.server.mjs` does) would turn every send into `uncertain`. A seed that dropped `Auto-Submitted` for the relay can send it again.

## 0.2.21

- Demo removal retries transient Cloudflare provider failures while preserving the resource ownership checks.
- Deployment finalization lets health and source identity settle before refusing a successful rollout.
- Hosted demos keep the same visitor reservation while Cloudflare prepares an available container, within the existing startup budget. Placement exhaustion returns a clean capacity refusal.
- Status polling retains a failed start's terminal answer briefly after cleanup, including after Durable Object recovery.
- Demo image builds load Vite configuration preparation before checking the root Wrangler Worker entry.

- Concurrent checkout launches validate server registry state under its transaction lock, avoiding a false foreign-file refusal during atomic updates.
- A checkout behind the front door serves its run-site preview above the app's assigned port instead of trying privileged ports.
- Hosted demo image builds use the adapter's declared deploy file, including names other than `deploy.json`.
- `rer deploy --remove --yes` empties small R2 buckets whose object listing omits pagination metadata. Ambiguous full pages and inconsistent cursors still stop removal.
- Setup uses a mapped owner-name field and its declared default without requiring a second `displayName`. `--owner-name` supplies that mapped field.
- Import-kit and portability encode mixed-script D1 bindings and count their UTF-8 and RPC sizes without splitting atomic transactions. Retained import plans are read in bounded pages. Source adopters must refresh both modules and include their shared `d1-transport` dependency before removing an edition's transport wrapper.

## 0.2.19

- `rer signin [--environment NAME]` uses the credentials that deployed a seed to print a one-time owner sign-in link, valid for 15 minutes. It requires no email delivery, refuses non-owners and used or expired links, and records successful use in the auth audit log.
- A freshly signed-in owner can correct their sign-in email in Operator access. The global command installs the checkout's pinned rer package before running `signin`.

### Upgrade notes

- Update the exact rer package pin or refresh vendored commands and operator-auth. Apply `modules/operator-auth/accounts/schema/owner-signin.sql` as a new numbered migration, then redeploy. The reference seed includes the migration and README instructions. Run `rer signin` from the checkout that deployed the environment with its Cloudflare credentials.

## 0.2.17

- Container builds check the app's reachable runtime imports from Wrangler main and fresh server output. Dormant source files and ordinary calls containing cloudflare-looking strings no longer fail the boundary; reachable Node-engine restrictions remain.
- Site builds preserve complete plugin diagnostics and source locations while redacting absolute home paths.
- Fresh Worker deploys wait for the uploaded version and secrets before the owner claim. A matching fresh setup token that has not propagated and a fresh workers.dev 1042/404 readback retry inside the existing upload deadline; wrong tokens and unrelated 404s still fail.
- Demo removal accepts empty successful DELETE responses, so removing a recorded demo with its Custom Domain completes in one command.
- Local dev, setup and demo inspect the started process tree with nonblocking macOS socket queries. Slow or failed diagnostics retry within one 15-second bound; unresolved ownership refuses with the command and bound instead of falsely naming another owner.

### Upgrade notes

- Update the exact rer package pin, or refresh vendored operating commands, to receive these changes. Rebuild container images for the import-graph boundary. Existing local data and seed-owned application source are unchanged.

## 0.2.16

- A hosted demo's container stays up until the visitor's 15 idle minutes or the demo's hour, however long the visitor goes without a request. Before, the platform stopped it about three minutes after the last request, the next request got a Cloudflare 500, and its place stayed held. A container that is gone anyway (stopped by the platform, or failing once stopped) now ends its demo, frees its place at once and answers the ended page (410, with "Start a new demo").
- `deploy-demo.json` takes an optional `instanceType`, one of Cloudflare Containers' predefined types (`lite`, `basic`, `standard-1` to `standard-4`); `basic` unless set, so existing demos are unchanged. `rer deploy --demo --dry-run` prints the planned type and refuses any other value. DEMO.md notes what a larger type costs.

### Upgrade notes

- Update the exact rer package pin and redeploy hosted demos (`rer deploy --demo`, or run-demo) to receive the keepalive. Demos already running end as before. Set `instanceType` (for example `standard-1`) only where a faster start is worth the cost.

## 0.2.15

- Demo pages show a slim strip pinned to the top, collapsed by default. Captured mail and blocked-send details open in a popover without moving the page.
- Hosted demo starts show the human-check wait, a working indicator and progress steps. Failed or slow starts explain what happened and offer a new check with Try again; status updates use live regions.

### Upgrade notes

- Update the exact rer package pin and redeploy hosted demos to receive the start-page changes. Refresh the demo runtime in an existing seed when that seed vendors it.

## 0.2.14

- Workerd container and hosted demo builds admit native `cloudflare:workers` imports, Durable Object definitions, `WebSocketPair`, `crypto.subtle.timingSafeEqual` and `ctx.passThroughOnException`. Node-engine restrictions are unchanged.
- Container packaging requires configured Durable Objects to be local and exported by the built Worker. External namespace bindings and missing exports fail before packaging. Raw sockets and the existing container isolation restrictions remain refused.

### Upgrade notes

- Update rer and rebuild the demo image to receive the workerd admission fix. Durable Object namespaces still need local Wrangler bindings and exported classes. Allowing `WebSocketPair` does not add WebSocket upgrade handling to the container HTTP host.

## 0.2.13

- `rer deploy --remove` accepts empty owned R2 object listings without pagination metadata, fixing the 0.2.9 regression. Populated or malformed listings still require complete pagination proof before deletion.
- Workerd container images may use `HTMLRewriter`, including hosted demo images. Engines without that API still refuse it.
- A deploy whose hosted app explicitly reports setup required without a confirmed owner claim exits 1 with the recovery step. The live announcement follows owner handling and the setup check.

### Upgrade notes

- Update the rer package to receive these deploy fixes. An app with an unregistered native owner claim still needs that integration repaired; rer now reports the incomplete deployment and retains its resources for recovery.

## 0.2.12

- Import-kit resumable field redaction finishes however large one import job is. A step takes as many jobs as fit the request (at most 25); a job that does not fit alone is redacted in pages of its entries, and a step that would not fit writes nothing and is retried smaller, so every committed step stays inside D1's per-request limit and the erasure reaches its final batch. Receipts and match counts are unchanged.
- `rer deploy --demo --remove --yes [--environment E]` removes a hosted demo: its Custom Domain (and with it the domain's DNS record), its Container application and its Worker, each by exact id and only while the record the deploy left on the Worker version proves it the demo's. Anything else is refused before the first delete; a second run is a no-op.
- `export/run-demo.yml` gains `test_only` (the demo-test host at `demo.test.<domain>`) and `remove` dispatch inputs, and its readback after a deploy waits for the new hostname to resolve in public DNS, bounded and with a clear message, instead of failing on a first deploy.

### Upgrade notes

- Seeds take the import-kit change with their next Base refresh (a vendored `modules/import-kit` copy is not replaced by the npm pin). A continuation stored by an earlier kit still reads.
- A hosted demo deployed by an earlier rer carries no record, so `--remove` refuses it as not the demo's: deploy it once with 0.2.12 (`rer deploy --demo`, or run-demo with the same inputs), then remove it. Copy Base's `export/run-demo.yml` for the new inputs and readback; a manual run no longer needs `RUN_DEMO_DEPLOY`.

## 0.2.11

- New Base foundations generate public Run instructions for the edition's planned product repository, distinct migration ordinals, and setup names matching the edition.
- Owned early auth, OIDC, local dev and template refusals finish ordinary request bodies before responding. Oversized or stalled uploads are bounded while privacy headers are retained.

### Upgrade notes

- Seeds receive these source changes with their next Base refresh; changing the npm pin alone does not refresh seed-owned runtime copies. Existing applied migration histories keep their names.
- Optional import-kit selection remains deferred until a canonical complete migration schema can drive generation; product import flows still need their own authorized adapter.

## 0.2.10

- First-owner bootstrap and signed owner claims use a client-IP rate budget, so junk setup-token requests from another client cannot block the correct claim. Repeated wrong tokens from one client remain limited.

### Upgrade notes

- Seeds receive this auth runtime fix with their next Base refresh. Updating the rer package alone does not replace seed-owned runtime copies.

## 0.2.9

- `rer deploy --remove --yes` empties each R2 bucket whose saved creation identity proves rer owns it, deletes the bucket, and verifies removal. Buckets with uncertain or replaced ownership are refused; interrupted deletion retains the deployment record so removal can resume.
- A failed hosted export names the export step, job ID, HTTP status and returned machine error code. A successful pnpm preparation is no longer blamed for a later export failure.
- The waiting-for-owner Lobby shows setup-token guidance only for an edition that declares `manualSetupTokenClaim: true`; automatic owner claims need no token from the visitor.
- Base's shared and exported dependency graphs carry sharp 0.35.5, undici 7.29.1, source-map-js 1.2.2, patched esbuild edges at 0.28.1 or newer, and Playwright 1.63.0.

### Upgrade notes

- Removal's existing `--yes` confirmation includes permanently deleting objects in buckets rer proves it created. Preserve an export before removing a deployment whose data you need.
- A seed using manual setup-token owner claims sets `manualSetupTokenClaim: true` in its edition identity. Seeds receive the shared runtime and dependency updates with their next Base refresh; updating the rer package alone does not refresh seed-owned runtime copies or dependency locks.

## 0.2.8

- `rer deploy --demo` resolves Wrangler through its exported package manifest and gives the Cloudflare Container application a valid explicit name. This fixes deployments refused by package export restrictions or an application name containing consecutive dashes.
- Hosted demos record every readiness probe's timing and status or safe error category, plus available container exit codes. Early exits and stalled probes fail promptly within the existing startup budget. Failed destruction keeps the capacity reservation and schedules cleanup again.
- An optional host-operator credential grants access to a bounded, redacted failure summary on the existing start page. Visitors retain the generic failure page; their demo session and the diagnostic correlation ID grant no operator access.

### Upgrade notes

- Redeploy the demo host to enable the new diagnostics. Set a separate random `RER_DEMO_OPERATOR_TOKEN` to enable the operator page; see `modules/demo-host/README.md`. Container stdout/stderr remains in Cloudflare's authenticated observability service.

## 0.2.7

- `rer deploy` after a custom deploy hook that returned its own kit state file as `state` reads that record for every finalization step (inspect, the setup token, the owner record), so it issues a setup token, claims the hosted owner, retires the token and exits 0, instead of failing with `HTTP 403 (invalid_setup_token)` because it looked only at `.rer/deploy/<environment>.json`. `--set-secret` and `--unset-secret` read the same record. An untouched repeat still writes nothing.

### Upgrade notes

- None: a hook that already returns `state` (0.2.6 upgrade note) gets its owner claimed on its next `rer deploy`.

## 0.2.6

- A job-queue client no longer crashes with an unhandled `write EPIPE` when a process probing its identity or policy socket closes before the answer is written (a probe that timed out under load); the prober reports its own timeout or reset. This stopped Orbit's release producer twice.
- `rer setup --owner-email YOU` (or `--answers`) on a checkout whose local owner is still the `owner@<checkout>.test` that the zero-setup `rer dev` created replaces that owner with you in place: the same account under your address, all local data kept, and one line saying so. A database that holds any other owner is still refused, as before.
- An untouched repeat `rer deploy` after the hosted owner was claimed writes nothing: retiring the setup token no longer changes the build fingerprint (so the Worker is not uploaded again), and the recorded claim stays `claimed`.
- The pinned pnpm check settles with a bounded retry: a fresh pnpm's version check is tried up to three times (10, 20 and 30 seconds), and if it still fails, rer says what pnpm did: no answer in time, could not start, its exit code and first error line, or the version it reported. The first `rer import` on a fresh clone no longer stops there when the same command succeeds on retry.
- A provider call Cloudflare refuses carries the call and Cloudflare's own error codes and messages (account id and token removed, each message cut to 300 characters); `rer deploy` names them when a custom deploy hook fails on one, instead of only `provider-http-400`.
- `rer deploy --remove --yes` removes what a custom deploy hook deployed under its own kit state file when the hook returned that file as `state`, and reads every resource back gone.

### Upgrade notes

- A custom deploy hook that keeps its own kit state file returns it as `state` in its result (the kit's `deploy` result names it as `state`), so `rer deploy --remove --yes` can find what it deployed.
- A deployment that an earlier rer redeployed after its owner claim uploads its Worker once more on the next `rer deploy` (the fingerprint again names the retired setup token); repeats after that write nothing.

## 0.2.5

- `rer deploy` with a seed's own deploy hook claims the hosted owner from what the hook returns, `{ deployed: true, origin }`, once the origin's `/health` names the checkout's commit, and prints the sign-in address. A hook that keeps its own deployment record (Penny's does) no longer ends in `missing-owner-receipt` with a live, unclaimed app; such a hook returns `setupToken` too when its Worker holds a setup token other than the `SETUP_TOKEN` rer passed it. A hook that reports no deployment, or whose app never names the commit, fails saying so and claims nothing.
- `rer deploy` with uncommitted changes to tracked files stops before building, lists the files, says to commit them and that nothing was uploaded (exit 4), instead of building first and failing with `owner-source-not-committed`.
- `rer deploy --demo --dry-run` and `rer build --platform container` work on an exported seed: the container import boundary admits the demo guard's `import { env } from 'cloudflare:workers'` in `src/modules/demo/index.mjs` (that file and that import only) and still refuses a Cloudflare import anywhere else in `src/`. The release smoke now runs the hosted demo dry run on a package-mode export.
- `rer describe` lists `demo` as a verb (`rer dev --demo`), with its effects and the flags a demo takes.
- Two launches claiming the same port, or two workers claiming the same checkout's launch, get exactly one winner: the claim is written complete and linked into place, so the other never reads it half-written and takes it as abandoned.
- `node scripts/export-cli.mjs --to-package` on a composed foundation drops the removed `scripts/base-cli` copy's entries from `composition.lock.json` along with its files, so `rer check` no longer fails `SC-05.auth-copy` for files the conversion deleted.
- `rer deploy` refuses a seed deploy hook's `http://` origin (other than a loopback host such as `localhost`, `127.0.0.1` or `[::1]`) before sending it anything, so the one-time setup token only travels over https; it says to make the hook return its https origin.
- After a redeploy whose app answers unhealthy, the owner state in `.rer/deploy/` keeps each health check's status and timing but not the response text, so a secret an app echoes is never saved there; the secret command already kept none.
- A secret change `rer deploy` could not yet confirm stays recorded until the provider's records agree, and blocks another secret change, deploy or removal until then; a secret added or removed outside rer meanwhile is refused instead of adopted.

### Upgrade notes

- A seed's custom deploy hook returns `{ deployed: true, origin }` with an https origin (and may add `setupToken`); `rer deploy` waits for that origin's `/health` to name the checkout's commit, then claims the owner itself.
- A seed adopting `rer demo` needs rer 0.2.5 for `rer deploy --demo`.

## 0.2.4

0.2.3 was tagged but not published; its changes are in 0.2.4.

- A first `rer deploy` waits up to two minutes (it was 30 seconds) for Cloudflare's account listing to show a database, bucket, namespace or queue it has just created, whether the listing disagrees with its own page counts or leaves the new resource out; one that never appears stops the deploy before any upload, names the resource, and the same command resumes with it.
- A first `rer dev` no longer chooses the port another, stopped checkout was set up on, so both checkouts keep working origins.
- Seed recovery code can check the deploy migration ledger with one call: `migrationLedgerShape(rows)` from `@runeditrun/rer/modules/deploy-kit/migration-ledger`, given the rows of its `ledgerShapeQuery`, accepts all four ledger shapes a deployment can hold (Wrangler's `d1_migrations`, that table after a kit deploy adopted it, the kit's own `d1_migrations` since 0.2.2, and the `_rer_deploy_migrations` ledger a 0.2.1 or earlier deploy left, shape `legacy`, which wins when both tables exist) and refuses any other. A seed whose recovery checks that the ledger is exactly Wrangler's three columns refuses ledgers from 0.2.2 on (`MIGRATION_MISMATCH`); replace that check with this call.
- `rer import` and hosted restores refuse an archive that records a migration this installation has not applied (`schema_mismatch`), even when that migration left the schema unchanged (an index or a data-only change); such an archive is newer than the installation.
- After a pulled change to a checkout's `@runeditrun/rer` pin, every verb (`rer deploy` included) installs the pinned version with the frozen lockfile before it runs, instead of asking you to run `rer install` first.
- Two verbs started at the same moment after a pulled pin change share one install of the new pin: the second waits for the first's install, then runs, instead of racing it and failing with "The declared adapter could not be loaded".
- The publication scan accepts AI-generated PNGs whose C2PA manifest carries the signing certificate's email address (certificate names are metadata) and phone JPEGs that store more images after the first (every image's pixels are skipped as pixels), while an address in the rest of the manifest, XMP or EXIF is still flagged.
- Dependency installs receive only the environment an install needs, never your credentials: the frozen `pnpm install` that `rer install`, a fresh clone's first verb, `rer dev`, the installer and `rer release` run, the pnpm version check, `rer update`'s npm install and local data migrations get `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `TMPDIR`/`TMP`/`TEMP`, `TERM`, `LANG`/`LANGUAGE`/`LC_*`, `TZ`, `CI`, `SSH_AUTH_SOCK` (git+ssh dependencies), `NODE_OPTIONS`, `NODE_EXTRA_CA_CERTS`, `XDG_*`, proxy settings without their user:password, and `npm_config_*`, `PNPM_*`, `COREPACK_*` and `RER_*` settings except credentials (by name, such as `_authToken` or `*_SESSION`, or by value: a URL with a password, a credential query or connection-string parameter, a JWT, a private key, an Authorization header or a provider token). Every other variable stays with you, so dependency build scripts (esbuild, workerd, sharp, oxide) never see vault sessions (`BW_SESSION`, `OP_SESSION_*`), connection strings, keys or tokens under any name. `rer deploy` and the seed's own `verify` still receive everything.
- A proxy setting reaches a dependency install without its user:password even when the password contains spaces, an extra `@` or the value starts with whitespace.
- `rer deploy` setting or removing a secret whose answer was lost settles against the Worker version it recorded, so a later deploy recognises the change instead of refusing it.
- A secret change whose answer was lost while the read-back also failed stays recorded as pending, so the next `rer deploy` recognises it instead of locking you out; replacing an existing secret after a lost answer writes it again and confirms it before reporting success.
- After it claims the hosted owner, retires the setup token or sets or removes a secret, `rer deploy` checks the app's health on the new Worker version and fails with the HTTP status and the response's first line, instead of reporting success, when the app is not healthy.
- `rer setup` finishes provider-free when a seed declares an optional dependency that you leave unconnected.
- A seed adapter can declare `resetPreflight`; `rer reset` runs it before listing or deleting anything, and `--yes` cannot skip it.
- A first `rer dev` whose chosen port is taken by another program before setup can use it moves to the next free port and says which.
- `rer deploy` says it is deploying to your Cloudflare account and names the live address, instead of saying the application is running locally; `rer build` ends with "Your application is built".
- `rer describe` in the default seed and new foundations names the release keygen, sign and receipt subcommands again.
- Importing an archive whose bytes are not valid UTF-8 is refused with the same `archive_json` diagnostic (exit 2) as invalid JSON.
- Converting a seed to package mode no longer leaves a broken queue sentence in its README or `scripts/base-cli` paths in its operations guide and erasure README.
- The owner's sign-in settings page (`/auth/settings/identity`) wears the seed's declared theme, like sign-in and setup.
- `rer demo` (the same as `rer dev --demo`) runs a seed as a throwaway local demo: signed in as the saved owner, filled with the seed's demo data, marked by a Demo bar, unable to send anything, and deleted on `--stop`, Ctrl-C or after an hour; the checkout's own state is never written.
- Under `rer demo`, `fetch`, redirects, `WebSocket`, `navigator.sendBeacon`, `EventSource`, `node:net`/`node:tls` and `cloudflare:sockets` reach loopback hosts only, and every refused send is listed in the Demo bar.
- `rer demo` refuses a seed that has not adopted it (no `withDemo` guard, no `demoSockets()` or a state path that ignores `RER_STATE_DIR`), and `rer deploy`, including `--dry-run`, refuses a deploy declaration or `--env-file` that carries `RER_DEMO` and names the key.
- `rer deploy --demo` hosts a seed's demo at `demo.<domain>`: each visitor passes a Turnstile check and gets their own signed-in, throwaway container of the seed that can send nothing, ended after an hour or 15 idle minutes. `export/run-demo.yml` deploys it when `RUN_DEMO_DEPLOY` is on.
- `rer deploy` claims the hosted owner after every deploy, including seeds whose own deploy hooks run, retires the setup token, keeps an existing native identity-provider owner and keeps a live owner token you supply.
- Container images built by `rer build --platform container` start again; they exited at start.
- The default seed's sign-in serves the signed owner claim whenever its public keys are configured.
- A seed can declare a reviewed rewrite of an already released migration in `migrations/rewrites.json`; deploys and local builds accept the released bytes for that migration only and still refuse every undeclared change.
- Seed table inventories can use the exported portability exclusion list, so native ZIP and remote export no longer refuse the deploy controller's migration ledger table.
- The publication scan skips only the compressed pixel and sample data of recognised images and videos; their comments, XMP, EXIF and tags are checked, and a text file behind a fake media header is checked whole.
- With `--public-base`, the publication scan reports a file identical to the public base's copy as pre-existing instead of a finding.
- Base's default seed and source import kit (outside the rer npm package) prepare and verify 100,000-row imports across requests within the Worker CPU limit and resume after a killed step; a changed re-upload under a published key is refused.
- Base's default seed and source import kit erase a person named in other people's imported records at seed scale, across requests, and when they never became a native record; an interrupted erasure is finished by a cron sweep within about 10 minutes.

### Upgrade notes

- Existing OIDC provider links show **not linked** until the next successful sign-in through each provider, because older stores have no verified token-exchange observation for them.
- The default seed's erasure queue message is now `{ redact, chain }` instead of `{ redact, operator, continuation }`; a message still queued in the old shape when you deploy is refused, so let the erasure queue drain first. Default-seed migrations 0021 to 0023 add the import-step, stream-source and erasure-progress tables, and its cron trigger sweeps erasures every 10 minutes.
- A seed adopting `rer demo` adds `src/demo.ts` (exporting an idempotent `seedDemo`), copies Base's `modules/demo/` and wraps its Worker entry's default export in `withDemo` as the entry's first import, and makes three `vite.config` changes: the state path reads `RER_STATE_DIR`, the dev entry's vars pass `RER_DEMO` and `RER_DEMO_EXPIRES`, and `demoSockets()` comes first in `plugins`; add `.rer/demo/` to `.gitignore`. `export/DEMO.md` has the steps.
- A private registry's auth must be in `~/.npmrc` (or the registry config your package manager reads from `HOME`): dependency installs now get only an allowlisted environment, so a token passed as an environment variable no longer reaches them.
- A seed with custom recovery code that checks the deploy migration ledger is exactly Wrangler's three columns uses `migrationLedgerShape` instead; the old check refuses ledgers from 0.2.2 on (`MIGRATION_MISMATCH`).

## 0.2.2

- `rer deploy` claims the hosted owner, exits cleanly when it finishes, changes and removes secrets safely, and removes the resources it created when you ask it to.
- Local restore runs the seed's own restore-validation policies, so a seed no longer needs its own patch or adapter for them.
- Hosted exports stay portable: the deploy kit's migration ledger is kept out of seed archives, compound D1 migrations such as triggers apply, and an archive or import target with uncertain migration history is refused.
- Package-mode guidance in the exported docs names the commands a package-mode seed actually runs, and the local-run docs describe the sign-in outbox.
- `rer release --help` and the job-queue help print their usage.
- `rer describe` reports the effects a seed declares for each command instead of generic account effects.
- Linked OIDC providers report health from the token exchange, stay healthy when one authorization code is rejected, and send failures to the configured sign-in path.
- The run-site privacy check catches registered secrets inside prefixed base64 and accepts constant text that a client island imports.
- Fresh rer launches provision pnpm, prefer the provisioned pnpm, keep state under your HOME, and clean up their probe processes.
- Base can export a seed Verify workflow with source freshness checks for manual adoption.
- Base's default seed and source import kit erase a person in bounded steps after retiring their imported custody; this kit is outside the rer npm package.

## 0.2.1

- `rer release keygen` prepares publisher keys and anchor entries; `rer release sign` writes a detached signature for a completed tagged release.
- `rer release receipt` verifies signed artifacts against local anchors offline, using the shared verifier and vectors exported for reuse.
- Tagged releases record the annotated tag object, public commit and public tree needed to sign their artifacts.
- Package-mode conversion removes obsolete vendored-copy checks, component selections and packaging globs, and rewrites test launches to the installed rer entry with foreground development.
- Hosted-output and hydration checks run when invoked through pnpm's package symlinks.
- Run sites support seed-declared browser client islands, with bundled scripts and styles checked during the build.
- Run-site privacy checks match complete owner identifiers and accept examples already committed in source; `rer dev` warns on a run-site privacy refusal while `rer build --site` still refuses.
- `rer preview --detach` starts a background preview, refreshes stale build output after source changes and serves scheduled trigger routes.
- `rer dev --foreground --help` shows the command's help.
- Deploy failures name the failed step and error code, show redacted provider output and list resources created during that attempt.
- Sign-in pages hide the email form when mail is unavailable and expose typed handler options.
- Dev badge and sign-in outbox controls have larger click targets.
- The Lobby stays script-free; `RER_OPEN` exchanges the development key on `/__dev/key` under its own content security policy.
- `rer --version` handles a closed output pipe without an EPIPE stack.
- The publication scan accepts recognised vendor no-reply co-author trailers while continuing to flag personal email addresses.
- Local-run instructions give the stop, export, reset, import and setup order.
- Base provides an optional run-site workflow template for manual adoption.
- Base's source and reference import kit can erase selected personal fields from retained shared records and undo images; this kit is outside the rer npm package.

### Known limitations

the run-site privacy check does not detect deliberately obfuscated secrets, such as base64 concatenated to other text, in client islands

## 0.2.0

What changes for a user since 0.1.1.

### Package mode

- A first-party seed pins `@runeditrun/rer` as an exact devDependency instead of
  carrying `scripts/rer.mjs`, `scripts/base-cli` and `scripts/base-onboarding`.
  `node scripts/export-cli.mjs --to-package SEED_ROOT [--version X]` converts a
  vendored seed (it refuses local edits and lists them).
- `rer check` and `rer describe` in a checkout whose `node_modules` lacks its
  pin install it with the frozen lockfile first, then run the pinned verb, so a
  fresh clone checks with the pinned bytes. `rer check --profile first-party`
  accepts package mode (SC-13) and still accepts vendored mode.
- Named exports for every Base file a seed's adapter, Vite config, build or
  package script imports; nothing needs `internal/`.

### Lobby, homepage variants, setup state

- The Lobby (the pre-claim page) and `GET /setup/state`; a seed supplies its own
  first-run read, and the fonts stylesheet its edition names.
- Homepage variants and a hydration check that follows a redirecting `/`, counts
  cross-origin client scripts and fails an edit case React hydrated too early to test.

### Run sites

- `rer build --site` builds the seed's run site (with its own Vite config and
  CSS) and `rer deploy --site` deploys it. Ownership is proven from the provider
  alone (the latest deployment serves the newest version, which carries the
  kit's annotation), so a fresh CI checkout redeploys; a foreign Worker or
  domain is refused.
- The site Worker is Base-generated: `www.<domain>` answers a 301 to the apex
  (path and query kept) and everything else comes from assets. No zone ruleset
  is read or written.
- The publication scan accepts the run-NAME repository names the owner
  proposed (for example run-lamp under the just-every account) as intended
  public destinations; the earlier names stay valid.

### Local development hardening

- A request with a foreign `Host` gets a plain 421; keyless `/@fs` and any
  path Vite would answer with its 403 "Restricted" page (which lists checkout
  and home paths) get 404. The dev key opens them.
- `rer` fetches the pinned pnpm from the npm registry, checked against its
  integrity hash, when PATH lacks it.
- An explicit `RER_SERVER_LIMIT` caps its own start, higher or lower.
- `rer door`: keys never go through the door, a moved checkout keeps its name,
  a restart hands starts over, a missing folder is a plain page.

### Hosted output

- Built `.html` files are served by the hosted Worker (`staticAssetResponse`),
  including revalidation (`If-None-Match` answers 304). The hosted check
  requests every built file and sends one conditional request per `.html`.
- A deploy secret may carry `verifyStandIn` for the hosted check.
- Packed deploy assets leave out `.assetsignore` and what it names.

### Fixes

- Setup reads the seed's declared settings format and session-secret name.
- Large stores export, and a fresh install recovers a legacy backup.
