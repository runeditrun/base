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
  and asks it before each letter. No answer, a refused key or unusable settings
  never mean "allowed": the letter is held and can be tried again. A stop counts
  as told only after the relay answered, so the schedule repeats it until then.

## What holds

- A stop is only ever added. The same or an older one changes nothing.
- A stop holds unless the tool itself has a later yes on record. That yes stays
  in the tool's own records and is never passed on: `read` still lists the stop.
  The relay does not lift a stop, so a letter through it stays held.
- A day alone counts to its end, so a yes from the same day does not outlast it.
- A held letter names who stopped, when and where (`check`, `message`).
- Erasing a person empties the address and the words. The one-way mark stays, so
  they are still not written to, also when they come back. With a relay, the
  erasure waits until it has heard the stop.
- Export and restore carry `rer_stops` with no extra policy. Restoring an older
  backup with `rer import --journal LATER` also brings the stops heard since.

## Limits

- The mark is a plain SHA-256 of the address, without a secret, because it has to
  match again after a restore under new secrets. Somebody who holds the database
  and guesses an address can check that guess.
- A person who repeats a stop where it already holds is `already`; the second time
  is not kept. If they said yes to another tool in between, take the new stop there
  too. Without the relay, the door's instructions ask the agent for that.
- The relay lifts nothing. A person who wants letters again after a stop needs the
  company to change that at the relay.
- Between the check and the send a stop can still arrive at another tool. The relay,
  where there is one, refuses that letter itself.
- An erasure waits while the relay is unreachable or asks to wait. It does not wait
  for a refused key or unusable settings: those need a person, and the stop still
  holds here. A relay connected later never hears the stops of erased people.
