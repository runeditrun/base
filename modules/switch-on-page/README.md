# One page before you switch on

For the agent of a company that is about to turn sending on. HappyToHelp, Mango and Orbit each have their own
"Before you switch on" page. This command joins what their `read` tools answer into one HTML file for the owner.
It calls no tool, uses no network and sends nothing. **The page is never permission to send.** Only the owner's own
decision, made in each tool, is.

It is a module of Base because it belongs to no single tool. Like the other source modules here it has no
dependencies: copy this folder or run it from a checkout with Node 22.

## 1. Fill each tool first

Record what you would have done and load what the company's scripts sent, as each tool's agent guide says. Use the
same number of days in HappyToHelp and Mango. Write the same need in the same words everywhere, so that the owner
reads it once. One tool is enough for a page. It says which part of the company is missing.

## 2. Save the answers

Finish recording, then save each answer whole as its own `.json` file, in a folder only this account can open
(`mkdir -m 700`). These are customers' words: keep them out of repositories, shared folders and chat.

| Call | Access | Pages |
| --- | --- | --- |
| `happytohelp.switch_on.read` `{"days":14}`, and again with `"view":"not_looked"` | `happytohelp.conversations.read` | Repeat with `page` set to `next_page` until it is null |
| `happytohelp.conversations.list` `{}` | `happytohelp.conversations.list` and `happytohelp.people.read` | Repeat with `cursor` set to `next_cursor` until every `conversation_id` above is there, or it is null |
| `mango.switchon.read` `{"days":14}` | `campaigns:read` | One answer |
| `mango.switchon.record` with your whole `needs_from_owner` list and nothing else | `campaigns:write` | One answer. It replaces the list in Mango |
| `orbit.switch_on.read` `{}` | `prospects:read`, for a full operator | One answer, the first 1,000 planned emails |
| `orbit.switch_on.read` with the customers' addresses in `emails` | the same | 100 addresses a call |

The ticket list says who wrote, which HappyToHelp's switch-on read does not. Asking Orbit about those addresses is
what finds a customer your scripts also wrote to. The Mango list is not in Mango's read. Without these three the page
still works, and says what it could not check.

## 3. Make the page

```sh
node modules/switch-on-page/cli.mjs --out PRIVATE_FOLDER --timezone Australia/Sydney ANSWERS/*.json
```

It writes `before-you-switch-on-DATE-TIME.html`, readable by this account alone, and prints counts only. It never
replaces a file. If it refuses an answer, save that answer again: do not edit it. Keep the page on the company's own
computer and open it there. Do not mail it or publish it. Delete the saved answers once the page is made, and the page
once the owner has decided, or when a customer on it asks to be erased. The tools cannot erase this copy.

## 4. Tell the owner

Say where the file is, how many people would have heard from the company more than once, how many messages could not
be checked, and the first thing you need. Never call an unknown clear. Then wait for the owner.

## How it counts

- Two messages to one person within 24 hours have met, which is Mango's own rule. A reply also meets any other answer
  to the same customer message, and a prospect email meets any earlier mail Orbit knows of from outside Orbit.
- A person is one address. Tickets without an address count one by one, and the page says so.
- Each reply and prospect email is counted once: it met something, it cannot be checked, or nothing else was found.
  One that cannot be checked is listed under its first reason.
- Mango does not say who a letter reaches, so letters stand apart. A reply or email within a day of one is not known.
- Script mail in Mango's log and in Orbit's can be the same mail, so the two are never added.

## An example

`node modules/switch-on-page/example/make.mjs FOLDER` writes the answers for an invented tea shop with 300 customer
messages. Use them as the answers in step 3.
