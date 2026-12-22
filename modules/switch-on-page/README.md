# One page before you switch on

For the agent of a company that is about to turn sending on. This command joins what you already have into one HTML file
for the owner: what would have gone out, what really happened, who would have heard twice, and what you need. It takes
the saved "Before you switch on" answers of HappyToHelp, Mango and Orbit, and your own notes on messages no tool holds.
One of these is enough. It calls no tool, uses no network and sends nothing. **The page is never permission to send.**
Only the owner's own decision, made in each tool, is.

It is a module of Base because it belongs to no single tool. It has no dependencies: copy this folder or run it from a
checkout with Node 22.

## The shortest path: HappyToHelp and your own notes

You need one access, `happytohelp.conversations.read`, and nothing else has to be ready.

1. **Save HappyToHelp's answer.** Call `happytohelp.switch_on.read` with `{"days":90}`, or fewer days. Repeat with
   `page` set to `next_page` until it is null. Save each answer whole as its own `.json` file, in a folder only this
   account can open (`mkdir -m 700`). Messages you have not recorded there are counted as not looked at. Do not wait to
   record them all.
2. **Write down what HappyToHelp does not hold**, if there is any: tickets still in an old desk, mail to prospects,
   letters to subscribers. Use the evidence file of the public skill
   [compare-replies](https://github.com/runeditrun/agent-harness/tree/main/skills/compare-replies). `python3 -I
   skills/compare-replies/compare.py template` prints an empty one, and its `SKILL.md` says what each field means. Ten
   recent messages are already useful. Put the customer's address in `from` and a prospect's in `mine.to`. For a list,
   give its size in `mine.people`.
3. **Make the page.** Leave the notes out if you have none.

   ```sh
   node modules/switch-on-page/cli.mjs --out PRIVATE_FOLDER --timezone Australia/Sydney ANSWERS/*.json NOTES.json
   ```

   It writes `before-you-switch-on-DATE-TIME.html`, readable by this account alone, and prints counts only. It never
   replaces a file. If it refuses a tool's answer, save that answer again: do not edit it. If it refuses your notes, it
   names every field to correct.
4. **Tell the owner** where the file is, how many messages you would have answered, how many people would have heard from
   the company more than once, how many messages could not be checked, and the first thing you need. Never call an
   unknown clear. Then wait for the owner.

These are customers' words. Keep the answers, the notes and the page out of repositories, shared folders and chat, and
do not mail or publish the page. Delete the saved answers once the page is made. Delete the page once the owner has
decided, or when a customer on it asks to be erased. The tools cannot erase this copy.

**Without `happytohelp.people.read`** the page has the same totals, the same replies and the same second answers. It
loses only who wrote. Customers have no name. One person with two tickets can count twice, so the page says "up to". A
reply within a day of a prospect mail counts as not known, because nobody can say whether it is the same person. Do not
wait for this access. If you have it, add the ticket list below.

## More tools, more answers

Finish recording in each tool, as its agent guide says, then save what you have. Use the same number of days in
HappyToHelp and Mango. Write the same need in the same words everywhere, so that the owner reads it once.

| Call | Access | Pages |
| --- | --- | --- |
| `happytohelp.switch_on.read` with `"view":"not_looked"` too, so the owner can read what you have not looked at | `happytohelp.conversations.read` | Repeat with `page` set to `next_page` until it is null |
| `happytohelp.conversations.list` `{}`, which says who wrote | `happytohelp.conversations.list` and `happytohelp.people.read` | Repeat with `cursor` set to `next_cursor` until every `conversation_id` above is there, or it is null |
| `mango.switchon.read` `{"days":14}` | `campaigns:read` | One answer |
| `mango.switchon.record` with your whole `needs_from_owner` list and nothing else | `campaigns:write` | One answer. It replaces the list in Mango |
| `orbit.switch_on.read` `{}` | `prospects:read`, for a full operator | One answer, the first 1,000 planned emails |
| `orbit.switch_on.read` with the customers' addresses in `emails` | the same | 100 addresses a call |

Asking Orbit about the addresses in the ticket list and in your notes is what finds a customer your scripts also wrote
to. The Mango list is not in Mango's read. Without any of these the page still works, and says what it could not check.

## How it counts

- Two messages to one person within 24 hours have met, which is Mango's own rule. A reply also meets any other answer
  to the same customer message, and an email Orbit planned meets any earlier mail Orbit knows of from outside Orbit.
- A person is one address. Messages without an address count one by one, and the page says so.
- Each message to one person is counted once: it met something, it cannot be checked, or nothing else was found. One
  that cannot be checked is listed under its first reason.
- Nobody can say here who a letter to a list reaches, so letters stand apart and `mine.people` is never a number of
  people met. A message to one person within a day of a letter is not known.
- Script mail in Mango's log and in Orbit's can be the same mail, so the two are never added.

Your notes keep the meaning the skill gives them:

- `collides` `yes` has met something. `unknown` cannot be checked, whatever else is loaded. `no` rules out what had
  already been sent, but not another message on this page that would have gone out, or did, to the same address within a
  day, nor a planned letter. A `yes` or `no` with neither `collides_why` nor `scripts_read` counts as unknown.
- A message is the same as one in HappyToHelp only where its `source` or `desk` says HappyToHelp, `thread` is the
  `conversation_id` and `turn` is the `message_id`. It then counts once, as HappyToHelp has it. A message that only looks
  the same counts in both places, and the page says how many there are. The same goes for a prospect who is also in
  Orbit's plan, and a letter within a day of one in Mango.
- A test is in the numbers, and the page says how many there are. So is a draft written after reading the real answer.

## Examples

Nobody in them is real. Use the files they write as the answers in step 3.

- `node modules/switch-on-page/example/small.mjs FOLDER`: HappyToHelp alone, with 100 messages in 90 days, and `notes.json`.
- `node modules/switch-on-page/example/make.mjs FOLDER`: all three tools, for a tea shop with 300 customer messages.
