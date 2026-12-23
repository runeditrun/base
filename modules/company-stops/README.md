# Company stops

When somebody tells one of a company's tools "do not write to me", every tool of
that company stops writing letters to them. Bills, receipts, sign-in codes,
appointments and orders always go. [ADOPTING.md](ADOPTING.md) lists the lines a
tool needs; the reference is `default-seed/src/core/features/people/stops.server.ts`.

| File | Holds |
| --- | --- |
| `shape.ts` | The two agent calls, their fields, and how an address and a time are read. |
| `store.ts` | The stops this tool heard (`schema/0001_company_stops.sql`, table `rer_stops`). |
| `letters.ts` | The check before a letter leaves, and what the relay is told. |
| `relay.ts` | The client of the company's mail relay. |
| `tools.ts` | `<tool>.stops.read` and `<tool>.stops.take` for the agent door. |

## How stops travel

- **Without the relay** an agent carries them: one `<tool>.stops.take` for each
  tool, with the stops it has and `since`, brings and fetches in the same call.
- **With the relay** (`MAIL_PROVIDER=rer`) the tool tells it every stop it hears
  and asks it before each letter. No answer, a refused key, unusable settings or an
  answer with one name in it that cannot be read or was not asked about never mean
  "allowed": the letter is held and can be tried again. A stop counts as told only
  after the relay took it, so the schedule repeats it until then. An address the relay
  cannot use holds up nobody else's stop and stays in `notTold`, for the owner to see.
- **A list of letters** asks the relay ahead, up to 1,000 people in a call: 3 calls for
  2,500 people instead of 2,500. `check` still runs before each letter and uses that
  answer for 15 minutes, or what `maxAge` says. After that it asks again, for the next
  1,000 at once. When the relay fails, the rest of the list is held for a minute without a call.
- **With relay settings that can never work** (no key, no https address) letters are
  held, and `carried` is false: the agent is told to carry the stops, as without a relay.

## What holds

- A stop is only ever added. The same or an older one changes nothing (`already`).
- A later stop is kept and passed on, by `read` and to the relay, also where one
  already holds: another tool that had a yes in between then stops writing too.
- A stop holds unless the tool itself has a later yes on record for letters like the
  one that is leaving. That yes stays
  in the tool's own records and is never passed on: `read` still lists the stop.
  The relay does not lift a stop, so a letter through it stays held.
- A day alone counts to its end, so a yes from the same day does not outlast it.
- A held letter names who stopped, when and where (`check`, `message`).
- Erasing a person empties the address and the words. The one-way mark stays, so
  they are still not written to, also when they come back. With a relay, the
  erasure waits until it has heard the stop.
- Somebody erased without a stop leaves a mark that is no stop: it holds nothing and
  is not listed. When their stop comes later, it is kept without their address.
- Export and restore carry `rer_stops` with no extra policy. Restoring an older
  backup with `rer import --journal LATER` also brings the stops heard since.

## Limits

- The mark is a plain SHA-256 of the address, without a secret, because it has to
  match again after a restore under new secrets. Everybody who was erased leaves one.
  Somebody who holds the database and guesses an address can check that guess.
- A day alone that is today counts up to now, because nobody says a stop in the
  future. Giving the same one again on that day is therefore a later stop. What
  `read` returns has its time, so handing that on changes nothing.
- A later stop for an erased person is kept as their mark alone until the tool knows
  them again (`known`, or a yes on record). `read` counts it in `address_unknown`;
  whoever gave it still has the address. The relay is told in the same call. When it
  does not answer just then, it hears that stop only when somebody gives it again.
- The relay lifts nothing. A person who wants letters again after a stop needs the
  company to change that at the relay.
- Between the check and the send a stop can still arrive at another tool, for a list as
  long as `maxAge`. The relay, where there is one, refuses that letter itself. A stop
  this tool hears counts at once.
- What `ahead` learned lives in memory. A new request or queue message asks for itself.
- An erasure waits while the relay is unreachable or asks to wait. It does not wait
  for a refused key, unusable settings, an answer that cannot be read or an address the
  relay cannot use: those need a person, and the stop still holds here. Then
  `toldBeforeErasure` says so, and `notTold` keeps counting that stop. A relay connected later never hears the stops of erased people.
