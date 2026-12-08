# Briefs kept in step with Le Studio — design

A brief set of the host and a folder of a Studio backlog's specifications
hold the same Markdown documents: what is written on one side reaches the
other. Checked against the Studio's REST API v1 (`docs/api-v1.md` of the
`studio` repository, `main` at 722f9f1).

## 1. Intent

The ticket bridge already brings a Studio epic's tasks to the Markdown base
and sends local tickets back. The documents those tickets come from do not
follow: the product people write their brief, PRD and UX in the Studio's
**Spécifications**, and the human copies them into a folder to
`forge briefs push` them; what the Pilot writes (`write-brief`) comes back to
the human's machine by `forge briefs pull`, never to the Studio.

**Goals.**

- A document written or changed in the Studio folder reaches the brief set
  once its author has stopped typing, and stops the tickets that come from it,
  as a push does.
- A Markdown file that enters or changes in the set (a push, the Pilot)
  reaches the Studio folder.
- A document changed on both sides since the last pass is written on neither:
  the human chooses.
- The human's own folder stays in the loop: a push never overwrites what the
  Studio wrote and was not pulled, as it never overwrites what the Pilot wrote.

**Non-goals.**

- Files that are not Markdown (PDF, images, mockups): the Studio holds only
  Markdown text, and its API has no attachment. They stay in the set only.
- A link between a Studio task and the specification documents of its ticket:
  the API exposes none.
- Merging two versions of a document. The Studio's `revision` refuses a stale
  write; forge does not merge text.
- More than one folder per host, more than one set per folder.
- Live editing: the sync is a poll, not an event feed (the Studio sends none).

**Anti-goals.** A Studio text written in the brief store by anyone but the
host. A brief stopped every time the Studio autosaves. A Studio document
trashed or overwritten without the human's choice when both sides changed.

## 2. What the Studio API offers (checked)

| Need | API v1 | Notes |
| --- | --- | --- |
| The tree | `GET /backlogs/{key}/specs` | every node in tree order: `id`, `parentId`, `kind`, `title`, `path`, `updatedAt`; one request |
| A document | `GET /specs/{id}` | `content` (Markdown) and `revision` |
| A node by its path | `GET /backlogs/{key}/specs/lookup?path=` | 409 when siblings share the title |
| Create | `POST /backlogs/{key}/specs` | `{ kind, title, content?, parentId? \| parentPath? }`, `Idempotency-Key` replayed as for items |
| Change | `PATCH /specs/{id}` | `content` needs the `revision` read; a stale one is 409 with `currentRevision`, nothing changed |
| Remove | `DELETE /specs/{id}` | to the trash with its subtree; `POST /specs/{id}/restore` brings it back |
| Move, rename | `POST /specs/{id}/move`, `PATCH title` | |
| Bounds | | a document at most 800 KB of UTF-8, a title 1 to 200 characters, a body 1 MB |
| Permission | | read: `browse_backlog`; write: `edit_items` and a `write` token |
| Budget | | 300 requests a minute per token, shared with the ticket bridge |

The Studio editor autosaves (`components/specs/spec-document-editor.tsx`):
every pause writes a new `revision`. This is the reason for decision 102.

## 3. Words

- **The folder**: one folder of the backlog's specification tree, named by its
  path of titles (`Brief`), or the root.
- **The set**: one brief set of the host (`checkout`).
- **A pair**: a document of the folder and a `.md` file of the set that the
  sync holds as the same, by the Studio node `id` and the set path.
- **The record**: for each pair, what the last pass left on both sides: the
  node `id`, its `revision`, the file's hash.

## 4. Approaches

1. **The orchestrator syncs, the host writes (chosen).** The orchestrator
   already holds the Studio token and polls the Studio for tickets; it reads
   the set through its read-only mount, writes the Studio, and asks the host
   to write the set by a verb of the API reserved to the control, as for
   `brief-write`. The host keeps every check of the store and records the
   change, as for a push.
2. **The human's machine syncs**, between its folder and the Studio, around
   `forge briefs push` and `pull`. No new verb on the host, but nothing moves
   while the laptop is closed, and the Pilot's writes reach the Studio only
   after a pull.
3. **The host syncs, outside the control.** The token would live a second
   time on the host's side, and the host would poll: a second poller of the
   same Studio, sharing the budget with the first without knowing it.

## 5. Design

### 5.1 Configuration

**Decision 101: the brief sync rides on the ticket bridge's connection.** It
uses the origin, the backlog and the token of `project.tickets.studio`; it is
declared next to the set:

```json
"briefs": {
  "studio": { "folder": "Brief", "set": "checkout" }
}
```

`folder` is a path of titles (`""` for the root), `set` a set name. Without
`project.tickets.studio` the member is refused (an adapter base has no
bridge). `forge connect studio` asks for it after the epic: the folders of the
backlog are listed, then the set (the host's briefs set retained by
`forge project` is offered); run again, it changes or removes it. A read-only
token refuses it.

### 5.2 Which documents pair with which files

- A document of the folder, at path `A/B/Title` under it, pairs with the file
  `A/B/Title.md` of the set. The folders on the way become directories; an
  empty Studio folder makes nothing.
- Only `.md` files of the set go to the Studio; the title is the file's name
  without `.md`. Other files are not sent and not reported per file:
  `forge briefs` says how many stay in the set only.
- A Studio title that is not a path segment the set accepts (a `/`, a
  character outside letters, digits, space, `.`, `_`, `-`, a path over 400
  bytes) does not pair: one problem names it, and nothing else of it moves.
- Siblings that share a title do not pair either, with one problem.
- A `.md` file over 800 KB is not sent, with one problem.
- The record holds pairs by node `id`: a document renamed or moved in the
  Studio keeps its pair, and its file moves in the set (the old path counts as
  removed for the tickets that point to it). A file renamed in the set is a
  removal and an addition: the old document goes to the trash, a new one is
  created.

### 5.3 A pass

The orchestrator makes a pass every minute, after the ticket bridge's, and on
a 429 waits `Retry-After` for both. A pass reads the tree (one request), the
set (`listSet`, no request) and the record, then for each pair:

| Studio since the record | Set since the record | The pass |
| --- | --- | --- |
| unchanged | unchanged | nothing |
| changed, **settled** | unchanged | reads the document, asks the host to write the file |
| changed, not settled | any | nothing yet |
| unchanged | changed | `PATCH` with the recorded `revision` |
| changed, settled | changed | **conflict**: nothing written (§5.5) |
| new document, settled, not empty | — | asks the host to create the file |
| — | new `.md` file | `POST` with an idempotency key kept before sending |
| trashed or left the folder | unchanged | asks the host to remove the file |
| unchanged | file removed | `DELETE` (to the trash) |

**Decision 102: a Studio document crosses only once it has settled.** Settled
means its `updatedAt` is at least one minute old (five at first, shortened so a change reaches the set within about two minutes). An empty document never
crosses. The set side has no delay: a push and a Pilot's write are
deliberate.

A `PATCH` answered 409 means the Studio changed under the pass: the pair is
read again at the next pass. A creation whose answer is lost is replayed with
the same key and body, kept in the orchestrator's state before sending, as
`.studio-exports/` does for tickets. "Changed" on the Studio side compares the
document's `revision` (read only when `updatedAt` moved) with the record; on
the set side, the file's hash.

### 5.4 Writing the set: the verb `brief-sync`

A verb of the host's API, reserved to the control, next to `brief-write`:
`{ set, path, text | null, expect }`.

- `expect` is the hash the orchestrator last saw for the path (`null` for a
  file that should not exist). The host writes only if the file still has it:
  a push that came in between is never overwritten, the verb answers `moved`
  and the next pass sees the new file.
- `text` goes through the checks of `brief-write` (path, size, set bounds);
  `null` removes the file.
- The host records the change as a push does (`recordChange`): the tickets
  holding the file keep its previous version and are stopped by the
  orchestrator with `[forge brief] change <n>`, and the Pilot gets its line.
  A file no ticket holds stops nothing.
- The file is **marked** as written on the host and not pulled, as a Pilot's
  file is: `forge briefs pull` brings it back to the human's folder, and a
  push that would replace or remove it stops and names it. The marks gain the
  writer (`pilot` or `studio`) so `pull` can say which.

**Decision 103: what the Studio writes in a set stops tickets as a push does,
and protects itself from a push as a Pilot's file does.**

### 5.5 Both sides changed

**Decision 104: a document changed on both sides since the last pass is
written on neither side until the human chooses.** The pass leaves both as
they are, keeps them out of later passes, and reports one problem per
document (`forge tickets`, `forge briefs`), with both versions readable from
the human's machine:

```bash
forge briefs conflicts                       # the documents waiting for a choice
forge briefs resolve checkout PRD.md --keep studio
forge briefs resolve checkout PRD.md --keep set
```

`--keep studio` writes the Studio text in the set (a `brief-sync`, which stops
tickets as above); `--keep set` sends the file to the Studio with the
`revision` just read. The choice is a gesture of the reserved channel; it
refuses a choice made on versions that changed since they were shown
(`stale`). When the two texts become equal again (the human copied one into
the other), the conflict clears by itself.

The first pass after connecting treats each document present on both sides
with different texts as a conflict, never as a copy.

### 5.6 State

The record and the pending creations live in the orchestrator's state
directory (`/var/lib/forge-orch/state/studio-briefs.json`), which survives the
control's recreation. Removing `project.briefs.studio` forgets them; nothing
is deleted on either side.

## 6. Security

- **The people who can edit the backlog's specifications become authors of
  briefs.** The Pilot and the missions read briefs; a Studio document reaches
  them as a pushed file does. `docs/briefs.md` says it, and `forge connect
  studio` says it when the folder is chosen.
- The Studio never writes in the store: the host does, after the checks of
  `brief-write` and a compare-and-swap on the hash. A title becomes a path
  only through `isBriefPath`; no link is followed.
- What leaves for the Studio is the set's `.md` files, Pilot's files included,
  to people who can read the backlog. Nothing else: no ticket, no mission
  file, no path outside the set.
- The token stays where it is (the control, 0600 to forge-orch). The human's
  machine never holds it; `forge briefs resolve` goes through the reserved
  channel.
- Studio text shown on the human's machine (`conflicts`) passes through
  `printableText`; titles in problems are cut at 100 characters.

## 7. Tests

Light, with a fake Studio (`send` as in the ticket bridge): a document that
settles and crosses, one that has not settled, a set change sent with its
revision and a 409, a conflict that stops both sides and its resolution, a
lost creation replayed. On the host: `brief-sync` refused on a moved hash, and
a push refused over an unpulled Studio file.

## 8. Delivery

1. `brief-sync` on the host, the marks' writer, `pull` and `push` aware of it.
2. The pass in the orchestrator, the record, the problems.
3. `forge connect studio` (the folder), `forge briefs conflicts` and
   `resolve`, `forge briefs` showing the sync.
4. `docs/project.md`, `docs/briefs.md`, `docs/commands.md`, `CLAUDE.md`.

## 9. Left to the builder

The poll interval within a minute of the bridge's, the wording of problems,
how `conflicts` shows two versions (a diff or both files written to a temp
folder), and how the trash of a whole Studio folder is reported.

## 10. Calls made while writing (to check)

Validated by the maintainer (6 December 2026): one set per Studio folder,
`.md` only, a settle delay, a stop when both sides changed. Chosen while
writing:

- the sync rides on `project.tickets.studio` instead of its own connection
  (decision 101);
- one minute to settle (five at first), fixed rather than configured;
- a rename in the set is a removal and an addition, not a move;
- a Studio document crossing stops tickets exactly as a push (decision 103),
  including a typo fix;
- the first pass never copies over a difference: it makes conflicts.
