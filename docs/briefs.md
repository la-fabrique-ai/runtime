# Working with briefs

## Briefs

Work usually starts from documents written elsewhere: the output of a
planning method (a BMad repository: an initiative, its epics, the stories its
`tickets.toml` files list), a folder of notes, a single file, a mockup as a
PDF or an image. forge calls them **briefs**, and never reads their format: a
folder you deposit is a **brief set**, which the Pilot reads with you to make
tickets.

From your machine:

```bash
forge briefs push ~/work/specs/checkout --name checkout   # deposit a folder as the set "checkout"
forge briefs                                              # the sets on the host
forge briefs pull ~/work/specs/checkout --name checkout   # bring back what the Pilot wrote
```

When `forge project` set a briefs folder for the host (a folder of your
working clone, `docs/briefs` offered, or one of its own, and the set's name),
`forge briefs push` and `forge briefs pull` need no argument: they use that
folder and that set, and say so. `--name` still names another set. Without a
folder set, they ask for one, as above. Without the console, `forge init`
writes your first brief there (`first-brief.md`, or `first-brief-2.md` when
that one exists: never over a file), pushes it, and names it to the Pilot.

`push` sends the briefs of the folder that changed since your last push or
pull (or the one `--brief <brief>` names), as an archive over your SSH
connection, without `.git` and without what a `.gitignore` at its root ignores
(in a git work tree, what `git ls-files` lists). A **brief** is an entry of the
set: a file at its root, or a sub-folder with its annexes. The set's name is
`--name`, or the folder's own name in lower case; it is a repository-like name
(`checkout-v2`). A push replaces the content of each brief it sends, exactly
(a file you removed from a sub-folder is removed on the host), says what was
added, changed and removed, and **never removes a brief**: one that is missing
from your folder stays on the host. It writes nothing in your folder: what it
sent, and the version the host gave each brief, is recorded in forge's data on
your machine (`~/.local/share/agent-forge/briefs/<host>/<set>.json`), which
`pull` reads. The host checks every entry before it replaces anything: no
link, no path leaving the set, at most 5,000 files, 25 MiB per file, 200 MiB
per set, paths of at most 400 bytes of letters, digits, spaces, `.`, `_` and
`-`. The store is a folder of the host, `~/.local/share/agent-forge/briefs`
(`project.briefs.dir` moves it), mounted read-only for the Pilot under
`/workspace/briefs/<set>/`: the host alone writes it, a brief the Pilot writes
included.

**Import.** Tell the Pilot which set to import. It reads the set as it is,
proposes the tickets (a title, a few lines of text saying what the story asks
for and where the brief says it, the repository, the brief files it comes
from, and the order to open them in when the briefs name dependencies), and
creates them only once you agree. One story gives one ticket; each is
created from `main` unless the Pilot names another base, and its preparation
is opened at once (`spec`, interview): the brief is the request, so no gesture
"prepares" it. The Pilot reads them one at a time as its queue gives them, and
questions and specs arrive ticket by ticket. A ticket points to its brief
files; it does not copy them. Only a ticket left in `todo` (one made without a
brief, or made before this) is opened with `forge pilot <ticket>`.

**The Pilot writes a brief.** From your conversation (a technical task you
describe, a story you update together), the Pilot can write a Markdown file
into a set, a new one or one you deposited. `forge briefs pull` brings what it
wrote back to your folder (see **Pulling** below). Commit it where you want. A
push never removes a file the Pilot wrote that you have not pulled yet: it
stops and names it.

**The version of a brief.** Each brief has a number that the host gives: it
goes up by one at each accepted write that changes the brief, whether it comes
from a push, the Pilot or Le Studio. It is never written by hand, nor in the
brief's name or text. Your machine keeps the version it last saw (a push, or a
pull that left its folder holding what the host holds of that brief). A push
sends that number with the brief, and **the host refuses the push when it
holds another version of that brief** (another machine or the Pilot changed it
since you last saw it), unless the content is the same: the message names the
brief, and the remedy is `forge briefs pull`. The host decides, under a lock,
so two pushes at once let one through and refuse the other; nothing of a
refused push is written, the other briefs of that push included. A set that an
earlier forge deposited needs no step: its briefs are version 0, which a
record of that push says it saw. A machine from before versions has its push
refused by a host that has them (`briefs-receive`, which replaced the whole set,
is no longer taken), and a host from before versions is told by forge that it
must be updated: neither ever replaces a set it cannot see.

**Where each brief stands.** `forge briefs` lists the sets of the host and,
for the folder `forge project` set, each of its briefs with where it stands
and both versions (`version 3 here, 4 on the host`): *up to date*, *changed
here* (a push sends it), *changed on the host* (a pull brings it), *changed on
both sides*, *absent here* (the host has it; a pull brings it when its version
is one you have not seen), or *no longer on the host* (removed there; a push
of that brief, `--brief`, puts it back). A host that gives no version tells
nothing of its side.

**Pulling.** `forge briefs pull` brings back what the host holds of each brief
that changed there since this machine saw it (what the Pilot wrote, what
another machine pushed), the whole brief: the files it holds, and the removal
of a file it dropped from a brief you had not touched (said, and only done after a
yes: without one the file stays, and the brief still reads as changed on the host). A brief **changed on
both sides is never overwritten**: the pull says so, leaves your files, names
the way to see the host's version (`forge briefs show <set>/<path>`) and the
two ways out (`forge briefs push --brief <brief> --force` to keep yours; move
your files, then pull again, to take the host's), and exits 1; the other
briefs are still brought back. Nothing is merged. Your folder is never written
through a link. A pull from a host that gives no versions only brings what the
Pilot wrote, and leaves a brief with a file you changed.

**Forcing a push.** `forge briefs push --force` replaces what the host holds of
a brief you have not seen. It first says which briefs it replaces, with their
versions and the tickets that come from them (under way or not), and asks: a
no, or no answer, sends nothing. After a yes the briefs go as seen at the
version the host holds now, so that the host still refuses if it changed again
meanwhile; the files the Pilot wrote in those briefs and nobody pulled are
replaced too. A ticket under way that comes from a replaced brief stops, as
for any change below.

**Options at the sending.** `forge briefs push --approve-spec --approve-plan --launch` ticks, for **every ticket created from the briefs this push carries**, the options of [the preparation](preparation.md): approve the spec, approve the split, launch. They are a parameter of the push, never a line of a brief: a brief that says `launch: true` ticks nothing, and the Pilot cannot write them (they are kept by the host under `.forge/options/<set>.json`, with who sent and when, and `write-brief` refuses every path under `.forge`). A push gives exactly the options of the briefs it sends: without a flag, it unticks them; the other briefs of the set keep theirs. A ticket that cites several briefs gets an option only if each of them has it. They are applied when the Pilot creates the tickets (`create-tickets`), and an option holds for a ticket as it does when you tick it there: one version, then it unticks itself, except launch. **Chain.** `forge briefs push --chain` (host capability `briefs.chain`; a host without it refuses the push) sets the chain option of [the tickets](tickets.md) the same way: a parameter of the push, kept next to the options in the same file, set on each ticket the Pilot creates from those briefs, only when every brief the ticket cites has it. A brief that says `chain: true` sets nothing. A base that does not keep the chain option applies none, and the orchestrator's log says so. A ticket already created keeps what it has; tick or untick on the ticket (`forge ticket <id> option`). The host must have the capability `briefs.options`; without it the push with an option is refused, never sent without. What an option lets through is an agent's text that nobody read: the tickets and the review report say it. The options file is written readable by the orchestrator's group, like the rest of the briefs store, whatever the host's umask (a file written by an earlier version as owner-only is rewritten readable by the next push of its set). If the orchestrator cannot read it, the ticket gets no option, never a ticked one, and the orchestrator's log says so (`create-tickets <id>: the options file … cannot be read`). An option holds for **the text that was sent**. With the options of a brief, the host keeps the fingerprint (SHA-256) of the brief as it received it: the file itself, or, for a folder brief, all its files. When the Pilot creates a ticket, the orchestrator computes the fingerprint of the brief in the briefs folder itself, never reads the one in the Pilot's link, and applies the options only if the two are equal. A brief the Pilot rewrote since the push (`write-brief`) gives no option; the ticket is prepared by your gestures, and the orchestrator's log says why (`create-tickets <id>: … is not the text that was sent with its options`). An entry written by an earlier version has no fingerprint and is read as no option: push again to set them. When in doubt (file unreadable, fingerprint missing, brief not found) there is no option. Push again after a rewrite to give the options to the new text. An option holds **once**: the tickets created by the first `create-tickets` that cites the brief (all of them, when one call creates several) get it, then the host retires it from the options file (the orchestrator reads the briefs folder read-only and asks the host to do it; the Pilot has no way to write or give back an option). A ticket created later from the same brief gets nothing and is prepared by your gestures; push again to give the options once more. If the host cannot retire them, no option is applied and the orchestrator's log says so. A replayed `create-tickets` (the ticket is already there) applies none. **The options ticked in the console** (the host's `briefs.options-set`, before « Create the tickets ») hold for the **request**, not for its first call: the Pilot may create the tickets of the brief in several calls, and each ticket of them gets the options, with who ticked them and when. The first call marks the entry spent (with its time) instead of removing it; the calls that follow, for the same text, find it so and apply the options too, for 30 minutes from that first spend, for any ticket that cites the brief (a later call does not lengthen it, and the host alone decides, never a text of an agent). After that, or as soon as the brief is rewritten or sent again, the entry is gone, and a ticket created later gets nothing. The options of a `forge briefs push` are unchanged: spent at the first call. **An option that could not be put on a ticket is said, on the ticket** (T-251.2): for each ticket created from a brief whose options were ticked, when one of them is not applied, the orchestrator writes a note in the ticket's journal (`forge ticket <id>`, and the card of the options of the brief in the console): `[forge options] not applied: <options> (<reason>)`, then a fixed sentence. The reason is one of four: `spent` (spent by another request, or the request it was ticked for is over), `rewritten` (the brief was rewritten since it was ticked), `not-retired` (the host could not retire the entry, so nothing is applied) or `not-kept` (the ticket base keeps no options). Never a text of the host, of an agent or of a brief. A ticket with no ticked option has no line, and an option that was applied has none. The tickets created before this are not touched. An option lets through an agent's text that nobody read (the spec, the plan): that is its meaning; it only bounds which brief, which text and how many tickets it applies to.

**Asking for the tickets of a brief.** On the page of a deposited brief with no ticket, the console's "Create the tickets" gesture (host capability `briefs.requests`, [reading](reading.md)) sends the Pilot one fixed line through its queue: it names the brief (set and name, checked again by the host), and carries the optional "word for the Pilot" after the mark `human note:`, cleaned to one line and refused above 300 characters. No text of the brief goes into it. The gesture is your agreement: the Pilot reads the brief and its attachments, creates the tickets (`create-tickets`) without asking again, then proposes them and names them to you; it may ask you a question in its terminal. Your word is a precision (a point to settle, a cut you want), never an approval, a launch or an answer: the spec, the plan and the launch stay your gestures. A request still in the queue can be withdrawn; the options ticked before are applied to the created tickets as described above.

**A brief that changes.** Deposit the folder again after a change: forge
compares the files each ticket comes from (only for the briefs the push
carries), keeps their previous version, and **opens a change** on every ticket
that points to them and is not `done` or `cancelled` (host capability
`ticket.brief-change`). Nothing is stopped:

- a ticket that has started keeps its missions, which finish normally, but its
  transitions are held, as for [a change of the spec or the plan after the
  launch](tickets.md#change-the-spec-or-the-plan-after-the-launch): no
  sub-task is handed out, the QA does not start, nothing is shipped;
- a ticket that has not started stays at its step, and nothing automatic plays
  on it (no approval by an option, no launch) until you have decided; **but a
  ticket with no version of the spec yet is not held**: a note tells the Pilot
  that the brief is up to date, and nothing waits for you;
- both are **yours**, with the reason that the brief changed (`changing.file`
  is `brief`, `changing.revision` the number of the change), and the
  orchestrator leaves a note `[forge brief] change <n>` on the ticket.

The push lists the tickets it touched (`held`), and the Pilot gets one line. The
Pilot reads the before and the after and tells you, on the ticket, what the
change touches. **You decide, by a gesture** (`ticket.decide-brief`, the loop
of `forge`, or `forge call ticket.decide-brief`):

- **continue**: the change has no effect, the transitions resume, nothing else
  changes;
- **ask a new version** of the spec or of the plan (`ticket.request-change`, or
  `ticket.decide-brief` with `decision: change`, with your text): the change
  becomes that request; the Pilot deposits the version and you approve it, and
  the fate of each sub-task comes with the plan;
- **cancel** the ticket (it asks first; the executor working on it is
  released, its branches stay in the team mirror).

A change with no object lifts itself: when the spec and the plan, written
after the last time the brief was sent, are approved by a gesture of yours
(not by an option) and no sub-task had started, the next turn of the
orchestrator lifts the change and leaves a note. A brief sent again renews the
time of the open change. `continue` and `cancel` take no `gesture`; one sent
with them is ignored.

The text of a changed brief reaches no mission: only an approved version of the
spec or of the plan does. A brief changed while a change of the spec or the
plan is already open adds a note and does not replace that change. A ticket
base whose adapter does not keep the mark gets the note only (`noted`): nothing
is held, and nothing is stopped either.

**Remove a brief.** A push never removes one; `forge briefs remove
<set>/<brief>` does, after a yes that says its version, its files and the
tickets that come from it. The host refuses when a ticket under way comes from
that brief (and the Studio's set); other briefs of the set are not concerned.
Its number goes up, and your own copy stays where it is.

**A ticket and its brief's version.** Each brief file a ticket comes from is
linked with the version the host gave its brief when the link took the file's
hash: `forge ticket <id>` says `(from version 3)`, and `ticket.read` gives
`version` (absent for a link made before versions). A change that moves the
file's hash moves the version with it; a change to another file of the same
brief does not.

**Remove a set.** `forge briefs remove <set>` (or **Remove it from the
host** in a set's menu in `forge`) removes a set from the host, after a yes.
It says first how many files the Pilot wrote there that you have not pulled:
they go too. The host refuses the set kept in step with Le Studio
(`project.briefs.studio`), and a set that a ticket under way (neither `done`
nor `cancelled`) comes from, naming the tickets: their missions hold a copy of
its files. When the tickets cannot be read (the control container stopped), it
refuses too. A ticket that [resumes a cancelled one](tickets.md#resume-a-cancelled-ticket) carries the same briefs (the same links). A finished or cancelled ticket keeps its links, to files then
absent (`forge ticket` shows them missing); the folders of past changes stay.
Your folder and forge's record of what you pushed are the only things on your
machine: the folder stays, the record goes, so a later push of that name
starts afresh.

**In a mission.** A developer and a QA get their ticket's brief files,
attachments included, read-only under `/etc/forge/mission/briefs/` (at most
50 MiB per ticket): a QA checks a screen against its mockup. The image renders
PDF pages (`poppler-utils`).

## The set Le Studio keeps in step

When `project.briefs.studio` names a folder of the Studio's specifications,
the orchestrator keeps one set in step with it, in both directions. A file of
that set is the document the Studio returns in its exchange format: a header of
`studio-` lines between two `---` lines, then the text.

```
---
studio-id: 5b0c…
studio-type: brief
studio-title: PRD
studio-revision: 2026-12-25T09:12:44.120Z
studio-updated: 2026-12-25T09:12:44.120Z
studio-backlog: PLAN
studio-path: Brief/PRD
---
# PRD
…
```

- **The `studio-` lines are read-only**, for you, the Pilot and the agents:
  they reflect the Studio. Edit the text under the header. A header erased,
  damaged or changed by hand is written again at the next pass, from the
  Studio; it creates no duplicate. A block between two `---` lines is a header
  only when one of its lines is a `studio-<key>: <value>` line: a text that
  opens on a Markdown rule, or your own front matter, is all text. A line of
  prose slipped into the header is text too, with what follows it: forge reads
  a damaged header as the Studio does, so both judge the same text.
- **Only `studio-` lines enter a header**, and the columns of a database
  ([below](#the-columns-of-a-studio-database)). forge writes the header the Studio
  returns only when each key is `studio-…`, each value is one line of 1,024
  bytes at most without control or hidden characters, and the whole header
  holds in 8,192 bytes. Anything else is a problem of that document, named by
  `forge tickets`, and the file is left as it is.
- **A change is judged on the text**, not on the header. A pass that only
  writes a header (the first one after an upgrade adds it to every file of the
  set) is not a change of the brief: its version does not move, no ticket is
  stopped, the Pilot is told nothing, and the tickets and the options sent
  with the brief follow the file. A changed text does all of that, as before.
  So does a write over a header that was not one of the Studio's (a foreign
  line in it, a hidden character): what it removes was readable, so it counts.
- **A file is known by its path**, never by its `studio-id`. A copy of a file,
  header included, is a new document in the Studio and gets its own header
  back. A file you create without a header is all text; it becomes a brief in
  the Studio and gets its header at the same pass.
- **Changed on both sides** since the last pass, a document is written on
  neither: `forge tickets` names it until the two texts are equal.
- **A diagram** of the Studio has no text: it is never written into the set.
- **Only the types forge reads are synced**: `page`, `brief`, `prd`, `adr`,
  `compte-rendu`, and a document of a Studio that gives no type. A document of
  another type (a database, a file, a type a later Studio adds) is neither
  read nor written as a brief (a file is received as said below), and stops nothing; the documents placed under it are
  synced, in a folder of its title. A new file you add to that folder goes to
  a Studio folder of the same title, not under the document. A file already
  synced whose document takes such a type is kept as it is, on both sides,
  until forge reads that type again: `forge tickets` names it. It still goes
  away when the document is trashed or leaves the folder, as any brief. A file
  you create at the path of such a document is not sent to the Studio: rename
  one of the two. A received file does not hold a name: `screen.png.md` beside
  `screen.png` is sent.
- **A Studio that returns no `document`** for a type forge reads (a
  diagram aside) is too old: the pass writes nothing on either side and says so, with no fallback.

**The files of that folder.** A PDF, a PNG or a JPEG the Studio keeps beside
the briefs (4 MiB at most) is received in the set, so that an agent can open
what a brief cites:

- **Where it lands**: at the path the brief's relative link names, the titles of
  the folders above it then its name (`captures/screen.png`). A file kept in a
  base lands in the folder of that base's title. A link that leaves the synced
  folder (`../…`) is left as it is, and its file is not received; when
  that file is renamed or moved, the brief takes its new path all the same. A folder or a
  base whose title cannot be a path of the set (an accent) is refused as for a
  brief: `forge tickets` names each file concerned.
- **One way, from the Studio to the set.** A file you, the Pilot or a push put in
  the set is never sent to the Studio, and never replaced or removed by it:
  when the Studio has a file for the same path, `forge tickets` says so and
  yours stays. The same holds for a received file you changed since. A received
  file you deleted comes back.
- **What is followed**: the file's identifier and its fingerprint (`sha256`). A
  new version, a rename and a move are followed, a file put in the Studio's
  trash leaves the set, and an unchanged file is not downloaded again. A rename
  or a move also changes the path the Studio serves in the briefs that cite the
  file: they are read again, and that counts as a change of those briefs.
- **What is checked**, by the orchestrator then again by the host before it
  writes: the path, the size, the fingerprint, and the type, read in the bytes
  and not only in the name. A file is never opened beyond that: what a PDF or an
  image says is a text from outside, like a brief's.
- **A refused file stops nothing else.** `forge tickets` names it with the
  reason; it is tried again when it changes, or after ten minutes. A pass
  downloads at most 20 files, the next one goes on.
- A received file counts in its brief's version and stops the tickets that hold
  it when it changes, as a changed text does. The Pilot is told a line only when
  tickets are touched.
- An agent may cite a file as `./screen.png`; the Studio gives back
  `screen.png`. The host takes the Studio's writing without seeing a change of
  the brief, as for a header.

**Pushing and pulling that set.** A header the host wrote and your folder does
not hold yet never stands in your way. A push is judged on the text: a file
whose text is the host's, under an older header or none, changes nothing (the
host keeps its file, no version moves, no ticket stops), and a file whose text
you changed is accepted at once, as one change of the brief; the next pass
puts the Studio's header back. `forge briefs pull` (and `forge start`) brings
the headers to your folder when you have not changed the brief there. A text
that arrived from the Studio, or that the Pilot wrote, is another matter: it is
a new version of the brief, to pull first, as for any set.

### The columns of a Studio database

A document filed in a database of the Studio ("base") is a brief like any other: its file sits in a folder named after
the database. (A file you create in that folder becomes a brief in a Studio folder of the same name, not a row: rows are
made in the Studio.) Its column values come in the header, after the
line `studio-properties-revision`, one line per column under the name the column has in the Studio:

```
studio-base: {"id":"0b24…","title":"Needs"}
studio-properties-revision: 2026-12-26T09:00:00.000Z
Priority: High
Channels: ["Web","Mobile"]
Note: 
---
```

- **They are read-only**, like the `studio-` lines. A column line changed by hand writes nothing and is put back at the
  next pass. To write a value, use the command below.
- **Keep the `---` line that closes the header.** Without it, forge and the Studio cannot tell the column lines from your
  text: the next pass sends them to the Studio as the first lines of the text. Remove them there or in the file.
- **They are for reading, not for parsing.** A name and a value lose their control and hidden characters
  (the command takes the name as the file shows it; of two columns that then read the same, the file keeps the first, and the command refuses that name and shows both), and a value is cut at 6,144 bytes
  (it then ends with `…`); when all the columns together pass 64 KiB, every value is cut shorter, by the same bound, and
  the last columns are left out if that is not enough. The text under the header is never touched. The whole values are
  in the Studio.
- **A changed column does not move the version of the brief.** The brief is the whole folder, so the whole database: a
  push of one row is not refused because another row's column moved, and the Pilot gets no line for it unless a ticket comes from that file. A push that
  carries older column lines over the same text changes nothing. Agents read these lines, though, and someone wrote
  them: a ticket that comes from that very file gets a change to decide on, and the options sent with the brief no longer
  hold: an option never covers a column value you did not send, so a push whose columns are older than the host's keeps none
  for that brief, its text changed or not, and says so. `forge briefs pull` brings back the new columns of the rows you did not edit, and leaves the row you did. The first pass after the upgrade, which adds the columns to the rows already synced, does the same once.
  In any other set, and over a file the Pilot wrote and nobody pulled, column lines count as text.
- **When they are refreshed.** At the first pass that comes a minute after the last change of the values. The Studio takes
  300 requests a minute for one token, so forge reads again at most 100 documents a minute whose text did not change, and
  100 documents a minute that it does not hold yet; a changed text is not held back. A database of 2,000 rows takes about
  twenty minutes. The Studio's list of documents must also hold in 1 MiB, some 2,000 to 3,000 rows by the length of their
  titles: past that, the sync of the briefs stops and says so. Renaming a column or a database's option, or a computed column whose result moves, does not
  refresh a file until the next change of that row: the Studio does not announce it.
- **A Studio from before the databases** answers without columns, and forge works as before.

**Write values.** From your machine:

```bash
forge briefs set-columns specs/Needs/Export.md '{"Priority":"High","Budget":1250.5,"Owner":null}'
```

Without the JSON, the command reads it from stdin (`forge briefs set-columns specs/Needs/Export.md < values.json`): use
that for a name or a value with a quote. Column names and values come from the Studio: never paste into a shell a command
that someone else composed with them.

The values are a JSON object, one key per column, under its exact name; `null` clears a value, and a column you do not
name keeps its own. The forms are the Studio's: a choice by its label, a list of labels, a date `"2026-12-26"`,
a person `{"id": "…"}`. The orchestrator reads the current values, then sends yours with their revision;
if someone writes in between, it reads and sends again, three times at most. The command then names each column whose value
it replaced, with the value that was there; it says nothing of the kind when nothing was lost. To write only over the values
you have read, give their revision, the `studio-properties-revision` of your file: `--expect 2026-12-26T09:00:00.000Z`. If
they changed since, nothing is written. A name or a value the Studio refuses writes nothing: the
command says each reason and the columns of the database, once, and nothing is sent again later. The file follows at a
later pass. Only you have this command: the Pilot and the executors have no verb for it. It needs the host capability
`briefs.columns`.

## What a brief is in a set

A brief is an *entry* of a set, not the set: a file at the set's root, or a folder of the root with its main
text and annexes. The set only groups. Nothing is declared: the shape of the folder says it.

The main text of a folder is, among the files at the folder's own root (never those of its sub-folders):
`brief.md`, else `README.md` (case does not matter), else the only Markdown file there. With several Markdown
files and neither name, or none, or a file that is not text, the folder has no recognised main text: it is
still an entry, with its files, and `forge briefs entries` says so. The other files are annexes: read, never
cut into tickets. A ticket counts for the entry it cites (a path in a folder counts for the folder).

`forge briefs entries <set>` lists a set's entries and where each stands, for whoever has no console.

**What the Pilot does with it.** For a folder, the Pilot cuts the main text
into tickets and reads the annexes with it: never one ticket per annex. For a
folder with no recognised main text it reads the files and asks you where the
text is. The console lists the entries, grouped by project, then by set, with their
state ([the Briefs page](console.md)).

## A brief written with the Pilot: the draft

A new brief written with the Pilot starts as a draft kept by the host in `.forge/drafts/<id>/` of the briefs folder (outside every set). It has a title, a text in the format of a brief, a state (`writing`, `asking`, `ready`), a revision and the instants of its creation and last write. It is not a brief: no list of briefs, link of a ticket or mission counts it. The Pilot writes it, says it waits (`asking`) or has finished (`ready`); only you deposit it (the deposit turns it into an ordinary brief of a set, by the route of `forge briefs push`, refused if the revision moved or a brief has the same name) or delete it. A draft left alone is never removed. The Pilot's verbs are in [the commands](commands.md#the-pilots-verbs-for-a-brief-draft); yours (list, read, deposit, delete) are in [Reading](reading.md#a-brief-draft-draftslist-draftsread-draftsdeposit-draftsdelete).

**Depositing.** You deposit the revision you read. If the Pilot has written the draft since, the deposit is refused as `stale`, nothing is written and the new version comes back for you to read again. The brief is named from the title (lower-case letters, digits and dashes, `.md`, at most 60 characters before the extension), at the root of a set (`briefs` unless you name another). A brief of the same name with another text refuses the deposit: nothing is overwritten, and the Pilot changes the title or you pick another set. The deposited brief is an ordinary one: not marked as written by the Pilot, no option ticked (you tick them on its page). The draft then disappears; if a cut came between the two, depositing again recognises the brief already written and only removes the draft. **Deleting** asks first: a first call tells what goes, a second does it, and a no changes nothing. The secret check covers the title and the text, when the Pilot writes and again at the deposit; attachments are not part of a draft yet.
