# Creating a ticket from a screen — design

Follows `2026-12-04-console-preparation-design.md` (lot 4 of
la-fabrique-ai/runtime#240), which left two things out: creating a ticket
from a screen, and making `forge cancel` and `forge retry` answer as the
gestures of a screen do.

## 1. Intent

A screen leads a ticket from its first line to its delivery. After lot 4 it
prepares one, but cannot create it: a ticket comes from a brief the Pilot
imports in its terminal, or from the ticket manager. The acceptance of lot 4
showed it: to get a ticket to prepare, a brief was deposited and the Pilot was
asked, in its terminal, to create one.

**Goals.**

- `forge ticket new` creates a `todo` ticket from a title and a text, without
  the Pilot.
- The gesture can be sent twice without creating two tickets.
- `forge cancel` and `forge retry` answer with `--json` as every gesture of a
  screen does.

**Non-goals.**

- Linking the new ticket to brief files, choosing its priority, several
  repositories for one ticket.
- Changing a ticket's title or text after its creation, deleting a ticket.
- Creating and opening in one gesture: `forge prepare` follows.

**Anti-goals.** A ticket created twice by a screen that retried. A ticket
created by a session: the gesture is the human's, on the reserved channel.

## 2. Approaches

1. **Through the gate of lot 4 (chosen).** `new`, `cancel` and `retry` join
   the gestures `forge team gesture` takes: the request in JSON on standard
   input, the answer `{version, ticket, already, …}`, the codes of a refusal,
   `--by`. One path for everything a screen writes.
2. **A host command of its own, `forge team ticket-new`**, as `forge team
   cancel` was before lot 4. It would write again the JSON reading, the codes
   and the answer: two paths for one thing.
3. **Through the Pilot**, by its verb `create-ticket`. It needs a live session,
   and a gesture of the human would go through an agent.

How a creation sent twice is recognised was the maintainer's choice: by a
gesture identifier kept on the ticket, not by "the same title and text".

## 3. What the ticket manager keeps

**Decision 96: a ticket keeps the gesture that created it.** A ticket gains
two fields, both `null` for a ticket not created by a screen:

- `gesture`: the identifier the screen gave (1 to 64 characters of
  `[A-Za-z0-9._-]`, as a comment's);
- `createdBy`: the name the screen gave, a label (decision 91).

`createTicket` takes `gesture` and `by`, both optional; `getTicket` and
`listTickets` give the two fields. The protocol keeps its 23 operations. The
Markdown base writes them as header lines of `ticket.md`, absent in a ticket
from before (decision 80 stands: a base in use is read without a change by
hand). `docs/connector.md` and the conformance suite follow.

The rule of lot 4 holds unchanged: a gesture that adds carries `--gesture`.
Two different creations with the same identifier are one: the screen gives a
new identifier for a new ticket.

## 4. The gesture

`forge ticket new --title <title> --body-file <file> --gesture <id>
[--repository <name>] [--base <branch>] [--by <name>] [--json] [--host <name>]`

- `--title`: one line, bounded as a ticket's title is on the channel.
- `--body-file`: the request, bounded as a text is on the channel; never an
  argument.
- `--repository`: a repository the project declares. Required when the project
  declares several; when it declares one, the host's command fills it.
- `--base`: the branch the ticket starts from; without it, the repository's
  default branch.

On the reserved channel, a verb `new` (`title`, `text`, `gesture`,
`repository`, and optional `base`, `by`):

1. a ticket that already carries this `gesture`, whatever its status: nothing
   is created, the answer is `"already": true` with its identifier;
2. the base is checked with the host as an import checks it: a repository that
   is not declared, an empty one, or a branch the origin mirror does not have
   is refused, with the sentence that says what to do;
3. the ticket is created `todo`, priority 0, with its `gesture` and
   `createdBy`.

The answer: `{"version": 1, "ticket": "<the new id>", "already": false,
"phase": null, "wake": false, "pilot": null}`. Nobody is woken: a `todo`
ticket waits for `forge prepare` or `forge pilot`, either of them.

**Decision 97: creations pass one after the other.** The verbs of one ticket
already pass in turn (lot 4). `new` has no ticket yet: every `new` passes
through one lane of its own, so that two sendings of the same gesture never
both read "no such ticket".

A refusal here has no code of its own: it is `failed`, with its sentence.

## 5. `forge cancel` and `forge retry`

Both are already safe to send twice on the channel: a cancelled ticket stays
cancelled, and a retry with nothing waiting says so. What they lack is the
answer of a gesture.

**Decision 98: without the new options, nothing changes.** `forge cancel
<ticket>` and `forge retry <ticket>` as they are today keep their words and
their exit codes. With `--json` or `--by`, they go through `forge team
gesture`, as `forge answer` does since lot 4:

- `forge cancel <ticket> --yes --json`: `--yes` is required with `--json` (a
  screen asked its own question). `"already": true` for a ticket already
  cancelled. A `done` ticket is refused with the code `phase`.
- `forge retry <ticket> --json`: the answer carries `cleared`, the number of
  waits forgotten; `"already": true` when there was none.

`--by` is taken and not kept: neither gesture writes a record with a place for
it.

## 6. What a screen reads

Additive in version 1 of `docs/reading.md`: `createdBy` on a ticket, in
`forge tickets --json` and `forge ticket <id> --json`; absent from an older
host. `gesture` is not read: it serves the replay only.

## 7. Security

- `new` exists on the reserved channel only: the Pilot keeps its own verbs
  (`create-tickets`, `create-ticket`) and gains none.
- The title and the text reach the host on standard input, bounded and checked
  as the channel checks them; nothing is typed in a session.
- The base is checked by the host before anything is created, as today.

## 8. Delivery

One pull request: the two fields and the Markdown base, the verb, the three
commands, `docs/connector.md`, `docs/reading.md`, `docs/commands.md`,
`docs/tickets.md`, `CLAUDE.md`.

Left to the builder: the header lines of the Markdown base, the wording of
messages, where the host's command reads the project's repositories, and the
tests (light, as the project asks: one creation, its replay, two sendings
crossed, a refused base, `cancel --json` on a cancelled and on a `done`
ticket).
