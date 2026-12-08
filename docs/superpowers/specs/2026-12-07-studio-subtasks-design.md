# Sub-tasks reach Le Studio — design

A ticket that is a Studio task (imported from the epic, or exported to it)
shows its split in the Studio: each sub-task becomes a `soustache` under the
task and follows its progress. Checked against the Studio's REST API v1
(`docs/api-v1.md` of the `studio` repository, `main` at 722f9f1).

## 1. Intent

The bridge publishes a ticket's phases, questions and answers as comments on
its task, and moves the task's category. The split the Pilot and the human
made, and the fixes QA adds, stay in forge: a product person reading the
backlog sees a task in progress, never what it is made of nor how far it has
gone.

**Goals.**

- Each sub-task of an open Studio-linked ticket becomes one `soustache` of
  the ticket's task, once, even after a lost answer or a lost journal.
- Its Studio category follows its forge status, forward only, as the task's
  does.
- A fix created by QA or review appears as a new sub-task; a sub-task
  cancelled after it reached the Studio is closed there and says so.

**Non-goals.**

- The reverse direction: a `soustache` created, edited or moved in the Studio
  changes nothing in forge (the split belongs to the ticket's spec).
- Editing a sub-task already in the Studio when its forge title or text
  changes later.
- Comments, runs, reports or QA defects on the sub-task: the ticket's
  comments already carry the phases, and execution logs never leave forge.
- Sub-tasks of a ticket that was already `done` or `cancelled` when first
  observed (as for the ticket's own history, decision 105).

**Anti-goals.** Two `soustache` items for one sub-task. A Studio category
moved backwards. A sub-task file of the Markdown base rewritten by the
bridge (the orchestrator writes those files; the bridge only reads them).

## 2. What the Studio API offers (checked)

| Need | API v1 | Notes |
| --- | --- | --- |
| Create | `POST /items` | `{ backlogKey, type: "soustache", parentKey, title, description?, statusId?, kind? }`, `Idempotency-Key` replayed (200, `replayed: true`, current state) |
| A task's children | `GET /items/{key}` | `children: [{ id, key, title, statusId }]` |
| Statuses | `GET /backlogs/{key}/statuses` | `category` of each status, in backlog order |
| Transition | `PATCH /items/{key}` | `{ statusId }` |
| Comment | `POST /items/{key}/comments` | no idempotency key |

The hierarchy (`lib/tree/hierarchy.ts`) puts a `soustache` under a `tache`.
Open sub-tasks only block closing a sprint, never a task's transition. The
import lists `type=tache` only: a `soustache` never comes back as a ticket.

## 3. Design

### 3.1 Which sub-tasks, which fields

For every publication target (a ticket with a Studio identity), on each
publication pass:

- a sub-task with no Studio identity is created while the ticket is open
  (neither `done` nor `cancelled`). A `cancelled` sub-task that never reached
  the Studio is not created;
- the title is `<sub-task id> · <title>` (the Pilot's one-line title, or the
  first non-empty line of the text for an older sub-task), through the
  comment secret filter: a withheld title is the bare id. At most 200
  characters;
- the description is the sub-task text, through the same filter, at most
  20,000 characters; a fix starts with `Correctif de <id>.`;
- a fix is `kind: "bug"`;
- the initial status is the first status of its category (below), in backlog
  order, so a sub-task already `done` arrives closed.

The id prefix makes the item readable next to forge and lets the bridge find
its own items again (3.3).

### 3.2 Status

| Forge sub-task | Studio category |
| --- | --- |
| `ready` | `todo` |
| `in-dev` | `in_progress` |
| `done`, `cancelled` | `done` |

The category only moves forward (decision 106): a sub-task sent back `ready`
after a question stays `in_progress` in the Studio, as the task does. A
refused transition (403, 409, 422) is kept and not retried until the forge
status asks for a further category; `forge tickets` shows it for that pass.
A `cancelled` sub-task that reached the Studio gets one comment once closed:
`Forge · <id> · Annulée dans forge`, signed with a final marker that the
bridge looks for before posting, as for the task's comments.

### 3.3 Identity and recovery

The Studio identity of a sub-task (its UUID and key), the creation command
in flight (body and `Idempotency-Key`), the last category confirmed and a
refused category live in the ticket's publication journal
(`.studio-outbox/…/events.sqlite`, table `subtasks`), not in
`subtasks/<n>.md` (decision 107): the bridge never writes a file the
orchestrator writes.

- The command and its key are saved before the POST; after a lost answer the
  same command goes again and the Studio replays the same item.
- A sub-task with no identity and no command in flight first looks among the
  task's children for exactly one whose title starts with `<id> · `: a lost
  journal adopts the items it created instead of creating them again.
- A 409 on the creation (the item was deleted, the key stays consumed)
  reports the sub-task and creates nothing; removing the sub-task's row from
  the journal (or the whole journal) lets a new key create it again.
- A known `soustache` missing from the task's children (deleted or moved) is
  reported and left alone.

### 3.4 When the bridge reads

A ticket is due when a sub-task needs a creation, a transition or the
cancellation comment, by comparing the Markdown files with the journal: an
idle ticket costs no request. A due ticket costs one read of the backlog
statuses and one of the task (the task's identity checked as for comments),
then at most 20 writes per ticket and pass. Errors follow the publisher's
rules: a 401 or a token without write scope pauses all publication, a rate
limit pauses both directions, another failure is retried after 20 seconds,
doubling up to one hour, and appears in `forge tickets` with code
`studio-import`. The sub-task sync runs under the ticket's delivery lock.

## 4. Decisions

- **105** — Sub-tasks of a ticket closed before the bridge first sees them
  stay local, like the closed ticket's questions and answers.
- **106** — A sub-task's Studio category only moves forward, the rule of the
  task: a human's move in the Studio is never undone.
- **107** — The sub-task's Studio identity lives in the ticket's publication
  journal; a lost journal is rebuilt from the `<id> · ` title prefix of the
  task's children.

## 5. Tests

- An open ticket with three sub-tasks (`ready`, `in-dev`, `done`) creates
  three `soustache` items with their categories, once over two passes.
- A lost answer replays the same command; a lost journal adopts the existing
  children; a closed ticket creates nothing.
- A sub-task moving `ready` → `in-dev` → `done` advances the Studio, a move
  back does not; a cancelled one is closed and commented once.
