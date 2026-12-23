# Adopt company stops in a tool

Only a tool that writes letters to people needs this. A tool that sends none takes
nothing and loses nothing.

## 1. Copy the module and add the migration

Copy `modules/company-stops/` beside the tool's `modules/agent-door/` and record it
in `base-copies.json` like the other Base copies. Add the body of
`schema/0001_company_stops.sql` under the tool's next unused migration number. It
adds one table and one index, reads and changes no existing row, and can run again
(reference: `default-seed/migrations/core/0054_company_stops.sql`).
A tool that goes back to its earlier code keeps this file and the table: a deploy
refuses a database that holds a migration the checkout lacks.

A tool that already keeps stops in a table of its own copies them once, in a later
data migration or the first schedule, by giving its rows to `take`: `email`, the
time they said it, and where. The same rows again change nothing, so a copy that broke
off is simply repeated; a later time for the same address is a new stop and is kept.
A row that holds only the tool's own digest of an address cannot be copied that way:
keep the old table and give the module a look into it with
[`own`](#records-only-the-tool-can-read). The marks agents hold from the old table
start over once; nothing is lost or counted twice.

## 2. Say what is the tool's own

```ts
import { createCompanyStops } from '../modules/company-stops/index.ts'

export const companyStops = (env: Env) => createCompanyStops<Mail>({
  db: env.DB, tool: 'desk', name: 'Desk',
  // Who gets a letter with this mail. Nobody for a bill, receipt, code, order, appointment or team mail.
  letter: mail => mail.kind === 'transactional' ? [] : mail.to,
  // The latest yes this tool has on record for each address: to letters like this mail, or to any letter when no mail is given.
  yes: (emails, mail) => latestYes(env.DB, emails, mail?.list),
  // Leave this out where mail is not really sent (demo, local copy).
  relay: env,
})
```

`yes` returns a time with its zone for each address that has one. A yes opens only the
letters it was given for: somebody who stopped and then signed up to one newsletter gets
that newsletter and nothing else, so look at `mail`. A tool that records no yes leaves
`yes` out, and a stop holds for good. `known`, optional,
lists every address the tool has: a stop kept as a one-way mark is then named again
once that person is back.

Somebody who said stop and later writes to the company themselves can be answered.
For that one answer, let `yes(emails, mail)` give the time they wrote: `check` compares
it with their latest stop, here and at the relay, so a stop after their message still
holds the answer. A relay lifts no stop, so behind one the letter stays held, and
`held[0].at` gives the day of the latest stop. When the person wrote after that day,
the tool may send the answer as their own mail (`transactional`). Without `at` nobody
knows the day, and it does not go.

### Statements in the batch of a stop

Leave `record` out unless the tool changes rows of its own with a stop, or must check
in the same batch that the caller still may.

```ts
record: async (stops, caller) => ({
  // Runs first. A failing statement undoes the whole batch, and `take` throws.
  before: caller && 'door' in caller ? [prepareBearerWrite(caller, "SELECT json_extract('[]','$[this access has ended') WHERE NOT")] : [],
  // Runs after the stops are stored. `erased`: do not write the address down. `yes_at`: the tool's own later yes, which stays.
  after: stops.filter(stop => !stop.erased && !stop.yes_at).map(stop => unsubscribe(env.DB, stop)),
})
```

An agent call hands over the door's context, so `prepareBearerWrite` works there. A page
hands over what the tool likes: `take(stops, undefined, caller)`, typed by
`createCompanyStops<Mail, Caller>`. A stop learned from the relay has no caller.
`record` is asked only when a stop is stored, not for one that already holds.

### Records only the tool can read

Leave `own` out unless the tool holds stops or erased people under salted digests, or
in another form `take` cannot copy.

```ts
own: {
  // Addresses come as `stopAddress` writes them. Answer for those the tool knows, leave out the others.
  // `{ stop: { at, said_to } }`: they said stop. Without `at` no yes outlasts it. `{ erased: true }`: their record was erased.
  find: emails => findByDigest(env, emails),
  // How many of these stops have no address to tell.
  unknown: () => countDigests(env.DB),
}
```

`check` holds a letter for such a stop as for any other. When the same stop is given
with its address, `take` stores it, so the relay and the other tools hear of it. For
somebody the tool erased it stores the mark alone. `read` from the start adds `unknown`
to `address_unknown`. A stop given again without its address being kept is counted there
twice, by the tool and by the module. The relay and the other tools do not hear of a
stop that only `own` knows.

## 3. Wire it

| Where | Line |
| --- | --- |
| Agent door | `tools: [...own, ...stops.tools({ clauses, allow: ctx => requireStaff(ctx.person) })]`, `instructions: stops.round` (with words of its own, a tool reads `stops.carried`), and the two tools with a journey step each in `agent-surface.json` |
| Every place a mail leaves | `const held = await companyStops(env).check(mail)`; send only when it is empty, otherwise show `held[0].message`. Check again right before a queued or approved mail leaves. |
| A newsletter or another list | Keep one `const stops = companyStops(env)` for the list and call `await stops.ahead(addresses, { maxAge })` once, then `stops.check(mail)` for each letter. An answer other than null says why the relay could not be asked: send the list later |
| Who on a list gets no letter | `check(mail)` with everybody in it (`to`): one look into the table, one call to `yes`, and the relay is asked about up to 1,000 people at once. `check(mail, { relay: false })` asks nobody outside, for a page or before a yes is recorded, and never for a mail that leaves (reference: `GET /api/people/letters`) |
| Where a person or a page says stop | `await companyStops(env).take([{ email, at, said_to }])`, also when one already holds: the later time reaches the other tools |
| Schedule | `await companyStops(env).tell()` |
| A page the owner reads | `await companyStops(env).notTold()`: how many stops wait for the relay, which addresses it cannot use, and how many belong to erased people. The other tools do not know these stops (reference: `stopsNotTold` on `/app/people`) |
| Erasure, before anything is recorded | `const untold = await companyStops(env).toldBeforeErasure([email])`; with `untold.wait` answer 409 with `untold.message`. Without it, erase and put `untold.message` in the erasure's answer: the relay does not know that stop, and waiting would not change it |
| Erasure declaration | `retain: [{ table: 'rer_stops', reason }]`, and in `statements`: `...await eraseStops(db, [email])`, for everybody who is erased, also without a stop |

A tool whose own mail transport shows the relay's answer finds the codes in
`RELAY_STOPS`: after one of them, call `check(mail)` again and it says who and when.

`<tool>.stops.read` and `<tool>.stops.take` are both `standard`, also where the answer
lists people. Without the relay this round is what makes a stop hold in every tool. If a
policy that asks for a yes to personal reads held it, the other tools would go on
writing to somebody who said stop until the owner had answered, every day again. What
an agent sees is an address, when that person said stop and where. It sees that only
with the scope `stops:read` or `stops:write`, for a person `allow` lets through, and
each call is in the audit. The measure is the number of people the call gives and gets,
so a company that wants a limit can set one.
