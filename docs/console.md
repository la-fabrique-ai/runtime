# The console

The console is a Herdr App screen for following a forge ticket from the
original request to its pull requests. The ticket lives on the host. The
console reads it through the forge CLI on your machine.

## Install and open the console

Start with Node.js 24 or newer, an installed forge host and Herdr App on your
machine (macOS or Linux). `forge init` sets the console up at its end, after a
yes, and opens it: a separate Herdr App installation, `~/.mc1` by default,
with a copy of your Herdr App — the `Herdr.app` bundle on macOS, the
`herdr-app` binary (from `~/.local/bin` or your PATH) on Linux —, an `env.sh`
that sets `HERDR_APP_HOME` to its `home` folder, and a regular file named
`.mission-control` in that home, which identifies the separate installation
(the installer writes nowhere else). Your own Herdr App is never touched. To
come back to it later, after closing everything, run `forge start`: it
starts the VM, the team and the Pilot when they are not running, syncs Le
Studio when the project has a bridge, then opens the console. To open only the
console, from the root of this checkout:

```sh
./workstation/console/launch.sh
```

For another location, export `CONSOLE_INSTALL` before running `forge init`
or the launcher.

While the console it starts is open, the launcher runs `forge sync --watch 10s`
in the background for each host that `forge hosts` lists: a pass every ten
seconds, which reads the pull requests of every ticket that has any (whatever its state) and tells the host which are merged. A
pull request merged on GitHub then moves its ticket within about ten seconds,
without a manual `forge sync`. The watch never forwards your SSH agent, so it
does not fetch a repository without a deploy key (a repository with one is
refreshed by the host itself): it writes to `sync-<host>.log` in the
installation which repositories it leaves, why, and that a deploy key refreshes
them. A project's page says the same, with a **Rafraîchir maintenant** button
that runs `forge sync` for the host (your agent forwarded in a connection of
its own, as when you type it: a hardware key asks for a touch). One watch runs per
installation (`sync.pid`): launching a console that is already open starts it
if none runs. The watch survives Herdr restarting itself after an update, and
stops once no Herdr of the installation runs.

At each start, the launcher runs the installer (`workstation/console/install.ts`)
first, so the screens follow this checkout. The installer strips the
TypeScript from the screen and its terminal bar. It writes `main.js` and
`mod.json` into each of `mods/console/` and `mods/console-bar/` under the app
home. It also writes `layouts/console.json`, whose theme is set (dark,
whatever the system's appearance), and points to `workstation/console/engine.sh` in
this checkout: keep the checkout in place. It then makes the console's layout
the one Herdr opens on (`layout` in the home's `shared.json`, the other keys kept: see
[The two consoles](#the-two-consoles) for which) and, for the old console, asks it to open on the Pilot's page
(`console.start`, cleared once the
Pilot's terminal is known): until then the page says it is opening the Pilot,
and gives the project's page back after 30 seconds without its terminal. When the
console is already open, the launcher tells it through its socket instead
(`layout.switch`, then, for the old console, the command `console.pilot`), since the running app
writes its own state over the installer's. The standard `forge install` command installs the
forge status bar.

## The two consoles

The installation holds two consoles, side by side, on **the same engine** (one engine folder, one engine
process, one path to the forge): the **old console** (`workstation/console/screen/`, module and layout
`console`), the tool of every day, and the **new console** (`workstation/console/screen-next/`, module and layout
`console-next`), rebuilt page by page from the maintainer's mockups. The new one answers « qu'est-ce qui
m'attend ? » first; when it has replaced the old one, the old one will be removed whole. The installer writes both
modules (`mods/console/`, `mods/console-next/`, each with its own `code.json`, the stamp of the code it was made
from) and both layouts; what the old console installs is unchanged.

**The host's alerts in the old console** (T-225). The yellow notes above the lists (memory, disk, a pause that lasts, the host's monitoring not read for N minutes), prefixed with the host's name, are fed by the engine. When the host announces `status.host-alerts` the engine takes them from the `status` reading it already makes for each command (no reading of its own, never one more per 6-second turn of the lists) (the list of such a host carries none, T-225.4: the engine shows the control's problems followed by the host's alerts); a host without the capability keeps the list's lines. The new console shows them on its « Hôtes » page (next paragraph).

- **Which opens.** The layout the app opens on is **the last one chosen** of the two: Herdr keeps it as `layout` in
  `shared.json`, however it was chosen (the switch of either console, or by hand), and neither the installer nor
  `launch.sh` replaces it any more. A new installation, or a value that is neither of the two, gets **the old
  console**.
- **Changing the default.** The home of the installation (`~/.mc1` by default) may hold a file `default-layout`
  whose only content is `console-next`: a new installation then opens on the new console. It changes nothing for
  an installation that already has a chosen layout, and any other content gives the old console.
- **The Pilot's page at start.** `console.start: pilot` is written only when the old console is the one opened:
  written for the new console, it would make the old one jump to the Pilot when it is opened after the new one, so
  an installer that opens the new console clears it. `launch.sh` on a console that is already open switches to the
  chosen layout and sends `console.pilot` for the old one only; `install.ts --layout` prints that layout (nothing is
  installed).
- **The switch.** The new console has an entry **Ancienne console**, which asks the app for `layout.switch` on
  `console`. Before it, the new console may write the shared key `next.openOld` (the keys of the new console all
  start with `next.`; it never reads or writes a `console.*` key, which are the old console's): a page of the old
  console (`pilot`, `issues`, `team`, `notebook`, `briefs`, `project`: `{host, page}`) or a ticket (`{host, ticket}`), each on
  the host alias the new console shows, from a closed list, never a text an agent wrote. With no host to show, no target is
  written and the old console opens as it was. The old console reads this key (see « The target left for the old console »
  below). The entry that switches the other way (**Nouvelle console**, in the old console) comes with the page « À vous ».
- **The engine is shared, and started once.** Only the copy of the new console that draws the page asks the engine
  to start; a second start is harmless (the engine that finds another alive leaves). The new console has its own
  client of the engine's file protocol (`screen-next/engine/`); the names of a request and its answer, the version and
  two delays are written once, in `shared/src/console-engine/files.ts`, which `engine/spool.ts` reads too;
  `tests/console-next-engine-link.test.ts` checks the token and runs both sides over one folder. When its code is older
  than the clone's (`mods/console-next/code.json`), the new console says so.

### The shell of the new console

The new console is **one block** of its layout (no fixed width), so the width of the window decides everything. From
left to right: the **rail of the hosts** (a mark, one item per host with its initials, a pastille with what waits for
you on it, its name, the one shown lit, and the **Hôtes** button at the bottom, which opens the old console); the
**project's menu** (À vous with its count, Tickets, Équipe, Carnet, Briefs, Pilote, Projet); the page column (the
shared header, the page, a band for messages). « À vous », « Tickets », « Briefs », « Équipe », « Carnet » and « Projet » are pages of the new console (below), and **every other entry opens its page of the old console**, marked by a small
arrow (the same closed list as the switch, on the host the new console shows: the key `next.openOld`, which the old console reads: see « The target left for the old console » below).

- **What the counts are.** The count of a host, of « À vous » and of the header is the number of tickets whose
  state is « à vous », read with `issues.list` for each host. The state is the host's (`ticketState`) when it gives one; a host that gives
  neither `stage` nor `state` gets **the console's own fallback** (`stateOf`, `shared/src/console-engine/ticket-state.ts`, the one rule of the
  counts, « À vous », the pills and the engine's search): « à vous » when forge says the ticket waits (`waits`) or a problem keeps it from moving,
  as the old console's inbox does, with the `waits` word as the reason (the table of reasons knows it, else the generic « À regarder »); a state
  « sans attente » when the status word gives the step; else **unknown**. Unknown is never read as « nothing waits »: « À vous » says the state of
  N tickets is unknown instead of « Rien ne vous attend », the header adds it to its line, the pastille shows « n+ » (at least n wait) or a grey « ? »
  when none is known to wait, and the page « Tickets » gives the line a pill « Inconnu ». With `ticketState` the fallback does not play; the header also says how
  many of them the human holds back (`paused`, `launch`) and since when the oldest waits. The Carnet shows the
  **observations waiting for a consolidation** (`pending` of `notebook.read`, read at most every 30 s); the
  « entrées à lire » of the mockup has no source and is not shown. The lists are read again every 6 s (a tick of
  3 s, every second tick); while the page « Tickets » is shown, the frame's list of open tickets is not read at all: it is derived, as each whole list
  arrives, from the whole list that page reads (the tickets whose `phase` is neither `done` nor `cancelled`), so one list a turn leaves for the host.
  Nothing needed a new engine datum.
- **Nothing jumps.** A block that waits keeps its place and size (grey shapes, a pastille that holds its size); a
  refresh keeps what is shown until the new data arrive, and a read that fails keeps it, marked old; a host that
  cannot be read says so and leaves the others as they are; a host that arrives is added after the ones shown.
- **Widths.** Exact at 1440 px and at 960 px, a blend between. From 1200 px the page's right column is beside the
  list; under it, below it, and a row's gestures go below its text. Under 960 px the menu keeps its icons. The Pilot's panel (340 px) is
  beside the page from 1360 px (the page keeps about 740 px or more); under it, it is **over** the page, at its right and as high as the page, which
  keeps its whole width underneath: closing the panel replaces nothing. **The page counts the width it has left** (T-258): with the panel
  beside, the page's choices (the column beside or below the list, a row's gestures, a document's outline, the cards, the title budget) are made on
  the window's width less the panel's (`widthsFor(width, panelOpen)`, `pageWidth`), with the same thresholds (960, 1200); the menu and the rail follow the
  window; opening or closing the panel beside the page redraws (`widthsKey`). The
  first drawing asks the window (`viewport_size()`), then `on_size_change` keeps the width.
  **A sub-task's title shrinks, its pill and menu do not** (T-258): in « Suivi »'s cards and lines the title sits in a cell that may shrink (`min_w_0`)
  and wraps in the width that is left; the pill and the « ⋯ » menu keep their own width, so a long title never goes under them, with the panel beside the
  page or not. The title is cut on the screen only, never in the data. Under 1 360 px the panel is over the page: what it hides is hidden, not overlapped.
- **The band of messages** (T-167 puts « console ancienne » and « Pilote à relancer » there): a band of fixed height
  at the bottom of the page column, always there. A message is set with `store.setMessage(id, text)` and removed with
  `store.clearMessage(id)`; the band shows the first one set. The only message today is « code older than the clone's ».

### « À vous » in the new console

The page answers « what is waiting for me? ». It has a list on the left and « Pendant ce temps » on the right (below the list
under 1200 px, where a row's gestures also go below its text).

- **The rows.** One per ticket whose state is « à vous » (the host's `ticketState`, else the fallback above), in two groups: **what the forge asks** and
  **what you hold back** (the reasons `paused` and `launch`, as `shared`'s `HELD_BY_HUMAN` says). The oldest first the
  first time they are shown (`stateSince`; a ticket with no date after the dated ones, « depuis : inconnu »); afterwards the
  order shown holds and a row that arrives is added after the others of its group, so a button under the cursor never moves.
  A wait of three days or more is in red. **« Écran non regardé »** (T-233.2) is written in red on the stage line of a row when the host marks the ticket (`screenUnseen` of `tickets.list`, capability `ticket.screens`): it changes a screen and the QA did not look at it. A host without the capability gives no mark, and nothing is shown in its place, not even a sentence about what is missing.
- **What is asked comes from the reason.** A table of the known reasons (`screen-next/you/reasons.ts`) gives, for a reason
  code of the host, the verb in words, a colour of meaning, an icon, the group and the gestures it may carry. A reason the
  table does not know gives a generic row that only opens the ticket. A title or a context sentence is shown as a datum:
  it decides no wording, no colour, no gesture (`tests/console-next-you-boundary.test.ts`).
- **The sentence of context** is read per ticket « à vous »: the engine's `issues.show` (one `ticket.read` and one `status`, no list: T-207.1) of the **12 oldest** of the shown
  host (a bound), each read again when its reason or date changes or after 60 s, two at a time. It is the first open
  question or the version note, or numbers (the version, the number of sub-tasks, of open pull requests). Its place is
  reserved at two lines, grey while the detail is read, empty at the same height when the detail says nothing. The
  tickets beyond the bound have a row with no sentence and only the gestures that open.
- **The gestures** are the ones the host offers for the ticket (the `offers` of the detail read): one it does not offer is
  not shown. **Done here: « Donner le départ »** (`plan.start`) **and « Reprendre »** (`tickets.resume`), each naming the ticket
  and the plan version the row shows; the ticket is read again right before, and nothing goes if it no longer offers the gesture
  or if the version is no longer the one shown. One gesture at a time; an outcome not known is read back before the next. As
  in the old console, the launch has no confirmation question. **The others open the page of the ticket on the tab where
  the gesture is done**: « Répondre » on « Questions », « Lire et valider » on « Spec » (a spec to approve) or « Plan », « Demander un changement » on
  the tab of the file of the reason (« Spec », or « Plan » for a plan and for a ticket to launch), « Relire » on « Revue » when the ticket has one,
  else on « QA » (a held ticket, a refused review), « Ouvrir les pull requests » on « Suivi » (the stack block, « Ouvrir sur GitHub »: the page
  has no merge). A tab the ticket does not have shows « Suivi ». **Two stay in the old console**: « Voir tourner » (the page cannot run the
  preview command) and « En parler au Pilote » (the Pilot's page is another ticket's). Approving a spec or a plan is not done in the row.
- **The header** says the count and the oldest wait, and carries **« Déposer un brief »**: the system's folder picker, then
  `briefs.push` with the folder as given. A folder name the host refuses gives a step of naming; the deposit goes through
  the ledger of writes (one at a time, an unknown outcome read back before the next); a deposit whose notice to the Pilot did
  not go says « Pilote non prévenu ».
- **« Pendant ce temps »** (reads): the **executors** with their mission (`team.list`, every 15 s), the **queue of missions**
  (no count: the lists give the sub-tasks that are `ready`, which holds those that wait for an executor and those held by
  the sub-task below, so a number drawn from it would be false), the **Pilot** (« Libre » at rest or done, « au travail », any
  other state said as it is), the **notebook** (observations waiting). Each block opens its page of the old console. The
  block of the Pilot writes a line: the conversation is named by `pilot.messages` right before, `pilot.send` carries it; one
  send at a time; an unknown outcome is read back first; a text typed for an earlier conversation waits for the human's
  consent; the closed refusals are told. Without a Pilot that takes a message, the block offers the Pilot of the old console.
- **States.** Nothing waiting says so; reading shows grey rows of the size of a row; a host that cannot be read is told on
  its page and leaves the rail, the other hosts and the column as they are; no host sends to the old console (the first
  launch is made there).

### The page of a ticket in the new console (T-171)

A click on the text of a row of « À vous », its « Ouvrir le ticket » gesture, or the line under « Tickets » in the menu (the ticket last opened on
this host, kept in the shared key `next.ticket`) opens the page of the ticket. The other gestures of a row (« Lire et valider », « Répondre »…)
open the same page on the tab where they are done (above). The page is built in four pieces: the **frame**, « Suivi », the waits and the changed
plan, then the other tabs and the Pilot's panel (below).

- **The rule: the screen shows what exists.** What the host gives or does is shown; what it does not is not, and is not invented (see « What the
  page does not have » below).
- **Which ticket opens.** Any ticket the page « Tickets » lists opens, a done or a cancelled one too, and the page opens first at start as well. The
  frame's list is read without `all` (the host leaves out the finished), so the page takes its line from that list when the ticket is in it, else from
  **the ticket's detail** (`issues.show`, already read on opening and every 6 s; an old one counts). That line has no sub-task counts, so they come from
  the lines of its mission, or are not given (nothing is counted as zero). Its stage and state pills read the host's words, else the same fallback as the
  counts (the stage from the status word, the state from `waits` and the problems). The page says « Ce ticket n'est pas dans la liste de l'hôte » only when the
  host answered « not found » to the read of the ticket (the engine tells it apart by the protocol's own code); any other failed read shows its cause
  and is read again at the next 6 s. The gestures of a finished or cancelled ticket are those the host lists, nothing more.
  `issues.show` reads no `tickets.list`: its effective priority comes from the last list the engine read for `issues.list` (at most 60 s old; else
  the ticket's own priority, completed at the next read), and the new page does not even show it (the old console does).
- **The header.** Above the title, pills: the **stage** (the host's `ticketStage`; from its status word for an older host), the **state when it asks
  something** (« À vous », « Attend n tickets », « Replacement », « En pause »), and the **priority**, which opens a list of the five levels
  and is changed by `tickets.priority` (always offered, the engine's action; the host's adapter may refuse, and its sentence is said). Then the
  title and a line: the number, the **brief it comes from** (`briefs` of the host's reading, as the entry's name), the **sensitivity in the host's word**
  (`sensitivity`, only when it gives one; never a level this screen invents), « T-47 attend ce ticket » (calculated from the list's `dependsOn`),
  and, only when the host offers `ticket.decide-brief`, « décider du brief changé ». Two buttons at every width, **« Pilote »** and **« Plus »**,
  and a third only for the stage's gesture: **« Voir tourner »** (review and pull request, **only after a QA whose last pass is `ok`** and when the
  host gives the preview command; it opens the ticket in the old console, where the run is done) and **« Demander des correctifs »** (review and
  pull request; it opens the Pilot's panel on the ticket and **creates nothing**).
- **« Plus ».** A list drawn here (Herdr has no menu component) that opens under its button, takes the keyboard (down, up, home, end, enter,
  escape; a press outside closes it) and moves nothing. Its entries, in the brief's order and groups: **faire passer maintenant**, **attendre un
  ticket**, **approuver seul** (spec, plan, départ) — **mettre en pause** or **reprendre**, **demander un changement** (or **retirer le changement
  demandé** while one is open), **décider du brief changé**, **replacer la pile** — **annuler le ticket**, apart. **An entry the host does not
  offer is not shown.** The engine relays the host's `actions` as `MissionDetail.gestures`; « attendre un ticket » needs an unlaunched, open
  ticket; « approuver seul » only a ticket in preparation, for an option not set, and says it counts for the **next version** only (the screen
  never ticks an option by itself: it asks first). A gesture that asks first (cancel, go now, approve alone, wait, ask a change, decide the brief,
  withdraw, replace) opens a panel in the page's flow: **« Non » sends nothing**; the ticket is read again before « Oui » and nothing goes if
  the host no longer offers the gesture; a change goes with the version the panel named and is refused if the host offers another one now; one
  gesture at a time, an unknown outcome read back first. « Faire passer maintenant » first asks the host what it would do (the read without
  `confirm`) and shows its words before the « Oui ».
- **One line of nine tabs** (T-226; the thread of steps is gone): Suivi, Besoin, Questions, Spec, Plan, Développement, QA, Revue, Pull request. No tab for
  the Pilot (a panel). Each step tab carries **its state**, worked out from the host's `stage` and `state` (`ticket/tabs.ts`, never from a text): a green
  tick (done), a yellow dot (waits for the human), a blue dot (under way), an empty ring (to come). « Suivi » has no state; **« Questions » is yellow
  with the count of what is open, at any stage** (a question of an executor during the development counts), and has no step state. A finished or
  cancelled ticket ticks what is done and the header still says the state. The note beside the label is the version (« v1 »), « 1 sur 3 » for the
  development, the round of the QA; a zero is never shown. **« Revue » and « Pull request » are always there**; one still to come says in a line what it
  will show.
- **Which tab opens**: a link that names one (a line of « À vous », « Ouvrir » of a brief) wins; else **the first yellow tab, in the order of the line**;
  else the tab kept from an earlier visit (`next.tabs`, per ticket); else « Suivi ». It is settled once per visit, when the detail first arrives
  (the store, never a drawing), and a tab the human clicks is not taken back.
- **At 960 px the line never wraps**: it scrolls sideways (`overflow_x_scroll` with a `ScrollHandle`, made in `init()`), the open tab is brought into view
  with `ScrollHandle.scroll_to_item(index)` (one request per ticket and tab, `ticket/tabs-scroll.ts`; Herdr App reveals the child with the smallest scroll
  and consumes the request once after layout), and the long labels shorten (« Dév. », « PR »).
- **The main button** (T-226.3), at the top right of the header, is the one gesture the step in progress waits for from the human, whatever tab is open:
  « Répondre » (opens « Questions »), « Approuver la spec », « Approuver le plan », « Relire » (opens « Revue »); nothing waits, no button
  (`ticket/main-gesture.ts`). It exists only for what the host offers (`gestures`: the approval of a version, the answer, the reason `review`); a
  text an agent wrote (a note, a question, a spec) never makes it appear. The approvals approve at once, without opening the document; the arrow's menu
  holds « Approuver et lancer » (the plan: approve then start if the host offers it; the spec: the options « plan » and « départ », then the approval) and
  « Demander un changement », each only when the host offers it. The gesture goes with the version drawn, the ticket read again just before the send:
  a version that changed is not approved and the page says so. The button keeps its width from one step to the next, is inactive while a gesture is
  under way, and a second click sends nothing. « Pilote » and « Plus » stay to its right; the options of the ticket stay in « Plus ». **On « Spec » and
  « Plan »**, a yellow banner above the text carries the same gestures (« Demander un changement », « Approuver et lancer », « Approuver »), with the same
  version check. No new gesture towards the host.
- **The reads around a write** (T-247.2): a write gesture of the page reads the ticket **at most once before** and **once after**. The reading before
  is the one the page already holds when it is fresh (read less than 5 s ago, by a read that began after the ticket's last write ended: `FRESH_MS`), and
  is read once when it is not; the version it holds is always the one sent, and the host refuses an old one. The reading after is the engine's: the reply of
  a write that reads the ticket back carries it (`read`, the ticket as a read of the page gives it, cleaned by the same function), and the page takes it
  without reading again. A reply with none (a verb that reads nothing back, an outcome read back) is followed by one read. The two-step « Approuver et
  donner le départ » reads nothing between its two writes (the reply of the first says whether the start is offered). Changing a priority changes the
  line when the host has said yes, and the lists of the hosts are read behind, without holding the button.
- **What the page shows when a write returns** (T-247.3): the button is grey only while the write is under way. Nothing is shown as done before the host
  answered; a refusal (the host's, or a version that is no longer current) leaves the page as it was and says why in one line. For the four gestures whose
  result is certain once the host said yes (a comment, a pause or a resume, an answer to a question), a reply without a reading shows that result at once on
  the page's reading (never used as the base of the next gesture); the reading that follows runs behind, greys nothing, and confirms or corrects it.
  Other gestures (« Approuver » included) show what the engine read back.
- **The Pilot's panel** opens and closes by the button, keeps its state from one page to the next (`next.pilotPanel`) and says on which ticket it is
  open (« Ouvert sur T-36 »; nothing says the Pilot reads it). Its conversation is described under T-171.4 below.
  **A message of the Pilot is shown formatted** (T-257): paragraphs, lists, bold, italic, inline code and code blocks, by the same reading and the same
  blocks as the documents of the tabs Need, Spec and Plan (a compact drawing: no reading width, no outline), never a second one. A message of the human
  stays plain text (its `**` stay `**`), and so do the host's own notices. A long message keeps its line breaks and stays in its bubble: a very long word
  is cut, and a wide code block scrolls sideways inside its own block. **The only link is a ticket's key**: `T-<n>` in the form the console expects,
  and only when that ticket is in the list the console holds, opens that ticket (as every other ticket link does). Everything else stays text: a
  sub-task (`T-12.3`), a branch, a path, an address (`https://…`, even in a Markdown link or image: the address is shown, never opened or loaded), an
  unknown key, a tag or HTML, a bold word that looks like a button. Nothing in a message sends, approves or launches anything. The Pilot's page itself
  (header, queue column) shows no message; its terminal is a window, not drawn by the console. From 1360 px it takes its 340 px from the page; under 1360 px it is drawn over the page (the same on the page « Tickets »).
- **Reading and widths.** The frame (the tabs, with their state from the list) is drawn at once; the header's pills, title and line are grey shapes of their
  size until the list is read; a detail that arrives moves nothing; a read that fails keeps what was shown, marked old. The same two widths as the rest
  of the shell: at 960 px the line of tabs scrolls sideways and the buttons keep their place.
- **« Ouvrir dans l'ancienne console »** is a quiet link at the end of the header's line, outside the « Plus » menu: it opens this ticket in the
  old console (the target key above, on the host of the ticket) for what the page does not take over (the Pilot's terminal, the preparation, the gestures of a terminal).
- **What the engine gives for it (nothing needed a new field of the host).** `MissionDetail.gestures` (every gesture of `actions`, with the version
  a spec or plan gesture names, and for a sub-task the consequences the host lists), `MissionDetail.versions` (the revisions of the preparation and
  how the last was approved: `approval` `gesture` or `automatic` — an approval made by the option of the ticket is said as such, never as « approuvée
  par vous »), `IssueSummary.briefs` and `sensitivity` (from `tickets` and `ticket.read`, cleaned), and the actions `tickets.withdrawChange`
  (`ticket.withdraw-change`), `tickets.decideBrief` (`ticket.decide-brief`, `continue` only) and `tickets.revision` (`ticket.revision`, read only; an
  older version's text, cleaned). A host that gives none of it gives the page as it can: no entry, no version, no button, nothing broken.
- **What the page does not have** (the host does not know it; each is a brief of its own): the number of commits of a sub-task, the CI and the
  approval of a pull request, a journal with the moment of the departure or of a priority change, the date, author and stage of a question, the
  whole QA dossier, the files in conflict of a replacement, a replacement sub-task, a terminal of an executor, a sensitivity level the host does not
  give. « Faire passer maintenant » and the option « enchaîner » are offered because the host now lists `ticket.pass` and `ticket.chain`.

#### « Suivi », the first tab (T-171.2)

The tab opens on **a block that says what the ticket waits for**, then **the plan in cards** (T-228.1), then « Vos gestes et l'équipe » with « Commenter » (the detailed sub-tasks and
their reports are in « Développement », T-226). While the list or the detail is read, grey shapes of
the size of what is coming hold the places.

- **The head block: one per reason the host calculates** (`stateReason`, a closed code). The code alone chooses the title, the colour (the table of the
  reasons of « À vous », extended) and the gestures; **a text an agent or the host wrote** (a question, the note of a version, a problem's sentence) is
  shown **apart, as a quote**, and changes no label, no gesture and no colour of alert. A gesture is shown **only when the host offers it**
  (`MissionDetail.gestures`).
  - *a question* (the Pilot's, or an executor's request): its text, the answers it proposes, a zone of answer and **« Répondre »** when the host offers
    `request.answer` (the Pilot's question goes with its revision, `questions.reply`; an executor's request with its id, `requests.answer`), **« En
    parler au Pilote »** (opens the Pilot's panel on the ticket);
  - *a spec or a plan to approve*: what the version proposes (its note, a quote), **« Lire »** (opens the tab), **« Approuver la spec v2 »** which **names
    the version the host offered and goes with it** (`spec.validate`, `plan.launch`: the host refuses a version that is no longer the last, the page reads
    the ticket again and says the version changed), **« Demander un changement »** only when the host offers it (not while a change is open), and the
    reminder of the option « approuver seul » when it is set (**for the next version only**; the screen never ticks or unticks it — it is set by « Plus »).
    For a plan changed after the launch the block adds what approving does, in the words of the forge's own table (`planChange`);
  - *the start*: the versions it names, each with how it was approved, and **« Donner le départ »** when the host offers `ticket.launch`;
  - **the approval in two parts** (T-216), the same on this block and on the tabs « Spec » and « Plan », for a version not launched yet (a plan changed after
    the launch keeps the plain « Approuver »). At the plan the main part is **« Approuver et donner le départ »**: it approves the version shown, reads the
    ticket again, then sends the start only if the host offers it now (the host offers the approval or the start, never both). A small arrow at its right opens
    a menu (the component of « Plus »: one menu in the screen) with **« Approuver seulement »**, which sends the approval alone. At the spec the main part stays
    **« Approuver la spec »** and the menu offers **« Approuver, plan et départ sans moi »**: it ticks the two options of the ticket (approve the plan, launch)
    for the next version, checks they are ticked, then approves the spec; forge approves and starts the plan the Pilot files next, as with the options ticked by
    hand. The screen ticks an option only by this click. One busy state covers both sends (the buttons are inactive); the main part has the width of the
    longest label of any step, so nothing moves from one step to the next and the open menu moves nothing. If the second gesture fails, the page says what
    is done and what is left (« Plan approuvé, le départ reste à donner. » and the button becomes « Donner le départ »; at the spec, the options are ticked and
    the approval refused), and nothing is undone. A ticket held by a dependency has no label of its own: the reason of its wait stays in the waits block, and a
    start refused for it is the case above. No new gesture of the host;
  - *the pause*: since when, who, what is kept, **« Reprendre »**; *the review*: « Lire le compte rendu » when there is one; *the merge*; *a refused review*
    and *a held ticket* (the defects of the last QA round, quoted); *a problem* (the host's sentences, quoted, **« Réessayer »** when offered); *a change
    open* (who asked, on what; **« Retirer le changement »** and **« Décider du brief changé »** only when offered);
  - *a reason the screen does not know* (a newer host): the forge's phrase, quoted, **no gesture of ours**;
  - *nothing waits for the human*: what the forge does (works, waits for tickets, for an executor, replaces the stack, is done or cancelled).
- **The plan in cards** (T-228.1, `ticket/plan-cards.ts`, `shell/follow-plan.ts`): one card per sub-task in the order the host lists them (the order they
  stack), an arrow between two cards of a line, **three cards to a line at most** (the fourth goes to the next line; `PER_LINE`). A card has the number and
  the sub-task it stacks on (the one before it in its repository), the state in a pill that keeps its place on the right, the title (an agent's text, shown as
  text: it wraps and never goes under the pill), the repository, the executor and the duration; its gestures are on a line of their own at the foot.
  **« Compte rendu »** (only when the forge filed one) opens « Développement » on that sub-task with its report open: the reports stay in that tab, so no
  tab ever has two lists. At 960 px « Vos gestes et l'équipe » goes under the plan. In the list of « Développement » too, the title and the line of details
  take the width the pill and the buttons leave: no text goes under a button or a pill, at both widths.
- **The menu of a sub-task** (T-228.2, `shell/subtask-menu.ts`): on a card of « Suivi » and on a line of « Développement », a **« ⋯ »** button opens a menu
  under it (placed absolutely, it moves nothing; Up/Down, Enter, Escape, and a press outside closes it). Its line today is **« Annuler la sous-tâche »**, which
  left the line of the sub-task: it is shown only when the host lists it in `actions`, and a sub-task without it has no « ⋯ ». Choosing it sends nothing: it opens
  the same panel as before (what is lost, the reason), « Non » sends nothing, and « Oui » sends once (a second press during the send does nothing). No new
  gesture towards the host. A sub-task's title is a text: it never makes a line or a button.
- **Sub-tasks, one line each** (in « Développement »): number and title, repository, executor, **duration** (the sum of the runs the host ended, plus the one still open), state,
  **« Compte rendu »** (the report the forge filed under the sub-task: a note of the forge whose first line is `[forge report] <sub-task>`; **a text of a
  person or a peer with that line is not one**; a report no sub-task is named by stays in the comments), **« ⋯ »** (its menu holds « Annuler la sous-tâche », when the host
  lists it). It opens a panel that **names what the host says is lost** (the sub-tasks stacked on it, its pull request, its partial work) and asks the
  reason; **« Non » sends nothing**. A fix or a resolution of a replacement is a sub-task like the others, with what the host says of it (`resolves`).
  There is no count of commits (the host does not give it); nothing on the page says so.
- **« Vos gestes et l'équipe »** is built **only from what the engine can date**: the versions (written, approved — **« approuvée par l'option du ticket,
  sans lecture »** when the host says it was the option, « approuvée par vous » only for a gesture; the thread of steps says « sans lecture » too), the
  options with who and when, the pause, the change asked, the « pass now », the QA passes, the reports and the comments. A line without a readable date
  is not written. It does not contain the moment of the launch, of a priority change, of an answer, a replacement's own
  notes (the host dates none of them); no line under the list says so.
- **« Commenter »** (`tickets.comment`, when the host offers it): read by the agent at its next mission; nothing stops. Sent once, with an id made for this
  send. At the **pull-request stage and in the replacement**, « Suivi » keeps the head block alone: no journal, no « Commenter » (the
  mock-ups of those two steps).
- **What the engine reads more** (nothing new from the host): `MissionDetail.subtaskLines` (the sub-tasks with executor, duration and filed report),
  `MissionDetail.marks` (who and when of the pause, the change asked, the « pass now ») and `LastVersion.writtenAt`.

#### The waits between tickets and the plan changed after the start (T-171.3)

- **What the ticket waits for** (a ticket that waits for no one has no such block): one line per awaited ticket (`dependsOn`): which one, its step and the
  count of its sub-tasks as the list gives them, how far it is awaited (its merge, or its QA when the host decided to start from its branch,
  `startsFrom`), « À vous » when that ticket itself asks the human. When nothing waits for the human the block **is** the head of « Suivi » (the pill
  « Attend 2 tickets » is the host's own calculation; « depuis … » only when `stateSince` is given); otherwise it sits under the head block.
- **What the host does is said as it does it**: « part de la branche de T-41 dès sa QA réussie » (one awaited ticket, same repository, option « enchaîner »
  set), « … quand elle est livrée à votre revue » (option not set), « attend la fusion de tous » (several waits: `startsFrom` is empty). No threshold per
  line; the former « enchaîner » checkbox is gone. The state of the option is shown under the line that lends the branch, with its implication. It is read
  from the host's offer (`ticket.chain`, which says what the verb would set); without the offer the screen says the command to run, `forge ticket <id>
  chain on|off`. With the offer, the button reads the host's effect first, then sends with the confirmation.
- **The cross** (« ne plus attendre », asks first: if it was the last wait, the ticket starts) and **« Attendre un autre ticket »** are shown only where the
  host accepts them: a ticket not launched, or a wait for a cancelled ticket (the human's exception); « Attendre un ticket » of « Plus » is the first wait.
- **« Le plus loin aujourd'hui »** is calculated from the step of each awaited ticket by the order of `stage-state.ts`, and told only when that order
  decides (two awaited tickets at the same step: nothing is said). No time threshold; no « CI verte » (the host does not give a CI: a ticket in pull
  request is said « en pull request »).
- **Not shown, because the host cannot do it** (a brief of its own would be needed): a threshold chosen per line; one line lending its branch while the
  others wait for their merge; adding, removing or changing a wait on a launched ticket.
- **The plan changed after the start**: the head block is « Plan changé · version N »: what changes (the forge's sentences, `PlanChange.summary`), what
  happens while the human reads (no new sub-task starts, the one running finishes), what the agreement stops (`PlanChange.stopped`), and the Pilot's note as a
  quote. The gestures: approve the version named, read the plan, « Retirer le changement » (in place of « Demander un changement », which the host does not
  offer while a change is open), talk to the Pilot. Under it, **the fate of each sub-task if the human approves**: kept, to redo, added, removed. The fate
  is the closed code of the forge's calculation (T-164, `PlanChange.items[].code`); the sentence comes from the code and from whether the mission runs
  (« à refaire »: its mission is stopped, it restarts from the same commits, no commit is erased); a title never changes any of it.

#### « Développement » (T-226)

The sub-tasks, one line each, and their reports (« Compte rendu »), moved from « Suivi »: one list per tab. When the plan the human is about to approve
changed, the same place shows the fate of each sub-task instead. « Pull request » shows a line that sends to « Suivi », where the stack of pull
requests stays (no second list), or, before the pull-request stage, what it will show.

#### The other tabs, the stack of pull requests and the Pilot's panel (T-171.4)

- **Besoin, Spec and Plan are documents** (`ticket/document.ts`, drawn by `shell/document-view.ts`): headings, paragraphs, lists, tables, code
  and quotes, in one sober column. They are drawn by a small renderer of the module and **not** by `TextView.markdown`: that view opens the links it
  finds and may load images, and these texts are an agent's. What the native view renders of tables and lists was not established here (no capture
  reaches it). In the renderer **no link of an agent's text is clickable** (a link is its words, an address is plain text), **no image is loaded** (its
  alt text is shown), and marks are read into spans (`Span` in `ticket/document.ts`: code in a small box, strong, emphasis; plain words otherwise). **A backtick of the Markdown is never shown**, even alone or unclosed (an unclosed run is dropped, its words stay), and a ticket's title in the header goes through the same inline reading (the lists, the Pilot's queue, the dependency cards and the waits show it as plain words, `titleText`). HTML in the text is text. Not covered, left as readable text: nested emphasis inside strong, footnotes, task-list boxes, setext headings, a table without a separator line, hard line breaks (a paragraph is one run). Level 4 to 6 headings are drawn as level 3. **Reading width and outline**: the text keeps a reading width of about 760 px; the headings (levels 2 and 3, else level 1) are listed on its right as « SOMMAIRE » from 961 px up and the list goes away at 960 px and under (`outlineBeside`, `state/widths.ts`); a document with no heading has no list; the list is not clickable: Herdr App's `ScrollHandle.scroll_to_item` only reveals a direct child of a scroll area, and a heading is nested in the document inside the ticket page's single scroll area, so nothing can scroll to it (the list shows the document's shape, without links). **A document is shown whole**: no line, paragraph or table cell is cut, however long. The inline patterns (links, images, emphasis) read the text in pieces of
  500 characters, cut at a space, so a hostile text costs time in proportion to its size; a link cut between two pieces stays visible as plain text (its address
  included, never clickable). The one bound left is the number of blocks drawn (600): the last block then says how many lines are not shown and that the whole
  text is read with `forge ticket <id> --spec` (`--split` for the plan) or in the old console. The engine says its own cut the same way: an older version past
  262,144 characters ends with a line of text that says how much is missing. « Revue » is not one of these documents: only
  the points of its « À regarder de près » block go through `parseDocument`. The text is the engine's and cleaned there; the screen shapes it, it does not clean it.
- **The version.** The spec and the plan show **the version the host numbers** (`versions`) and how it was approved (« approuvée par l'option du
  ticket, sans lecture » when the option did it, « approuvée par vous » only for a gesture); a version the host does not number is **not named** (never
  « v1 » by default). With two or more versions a row of versions lets the human **read an older one** (`ticket.revision`, read only: it changes nothing,
  and no gesture acts on it; a version the host cannot give is said unreadable, never shown as read). The choice is not kept. The gestures of the step
  are the host's offers on the current version: « Approuver la spec v2 » (named, sent with that version; refused and re-read if it changed), « Demander
  un changement », « En parler au Pilote ». The approval is the button in two parts (see « Suivi »). **« Plan » carries « Donner le départ »** (`ticket.launch`)
  when the host offers it (at the step « Prêt »), as « Suivi » does; « Spec » has none. The option that acts on the next version is said where it acts.
- **QA** is the QA's folder (T-180.1), as the mock-up draws it: at the head the **verdict** (from the pass's `verdict` field, never from a text; « QA
  réussie au 2ᵉ tour »: the pass count is the host's), how many sub-tasks and files (the files are the walkthrough's, counted once) on how many
  repositories, the commit of the walkthrough, the **sensitivity** (the host's own word, `sensitivity`) and « Ouvrir la visite guidée » (it opens the
  « Revue » tab, which exists when the host gives a walkthrough or a review report, and is off with its reason otherwise). Under it, **blocks that
  exist only when the QA wrote them** (`Nothing.` counts as not written): the **summary**; **À essayer par vous** (each test with what to do and what to
  expect, and a box); **À regarder de près** (the points of « Needs your attention » of the review report); **the QA's rounds** (each pass of the host:
  its verdict, its defects, the fixes created for them; a defect is marked « corrigé » only when the held ticket's last round says its fix is delivered);
  **the delivery notes**; **the gap with the frame**; **the pull-request texts the QA proposes**, folded (nothing here sends them); **the captures** (the
  thumbnails of the cache, or why there are none; a host that does not announce them is said). **When the ticket changes a screen** (captures were taken, or the QA
  says it could not: `no-tool`, `failed`) the block goes to the **head of the page, under the verdict**, with larger thumbnails; otherwise it stays in the right-hand
  column. **A click opens a capture in large**, over the ticket's page: the image at its own size (the box scrolls both ways when the window is smaller), its caption,
  its sub-task, its width and its place (`n sur N`), with « Précédente » and « Suivante » (also ← and →) to go to the others without closing it. **Échap** (or
  « Fermer », or leaving the tab) closes it and changes no state of the ticket: what is open is kept in memory only, never written, never sent. A capture whose
  image the host has not given yet cannot be opened. The caption is an agent's text, drawn as text; the image is a file of the engine's cache, never a path an
  agent gave, and nothing is fetched from a distance. **Beside the mock-up (T-233.2).** When the QA names the brief's mock-up of the screen (the field `mockup` of a capture, T-232), the
  large view shows the capture and the mock-up **side by side**, each in a box of its own that scrolls. The link is **the name the QA declared, never a path**: the engine looks for
  it among the ticket's own brief files (`briefs` of the ticket, `<set>/<entry>[/…]`, the last segment equal to the name, an image's name) and the screen reads the file with the
  action that already reads a brief file, `briefs.pageFile`, when the capture is opened (never while the screen is drawn; `qa-store.ts` keeps it in memory, a read that failed is asked
  again at the next opening). No new verb, no new action. Without a name, with a name that is none of the ticket's brief files (or that the host did not keep), when the host gives no
  image (`briefs.images` not announced, an image the engine refuses) or while it is read, the capture is shown alone and nothing says what is missing. **« Écran non regardé »** is also
  a red pill in the verdict's band at the head of the tab, when the host gives the mark. A held ticket keeps the old console's « dernier tour » block.
  Two columns at 1200 px and more, one under it (nothing overlaps at 960 px). **The boxes are yours alone**: they are kept on this machine, in the key
  `next.qaChecks`, by ticket and for the dossier they were ticked on (the commit the tests were written at, and what the tests say: a new dossier starts
  empty). They go to no host, decide no gesture and are no proof of a review. Every text of the folder is an agent's, cleaned by the engine and drawn as data:
  none decides a label, a colour, the sensitivity or a gesture. The engine hands it over as `mission.qaFolder` (`engine/qa-folder.ts`), built from the
  `dossier`, `tour` and `qa` fields `ticket.read` already carries: no field, verb or capability is added. **Not shown, no host data, and not said**: the line of the QA's
  security pass (the reading of the ticket does not carry it).
- **Questions** lists every question and answer, the Pilot's and the executors', open ones first, as cards the width of the page (T-227). **The question is read whole**
  (the tab bounds only a hostile size, far above any question), as the agent's text in plain blocks: a fenced block of the text (` ``` ` or `~~~`) is a block of
  its own in a fixed-width font, never a line made one by its look; no link is followed, no image loaded, no button made by the text. The context follows,
  quieter. **It answers**: under an open question, its options as radio rows (the host's order): **the recommended answer (the first proposal) is already
  picked**, and **Autre réponse** opens a field the width of the card (the field is made before the drawing, as in « Suivi »: picking creates no state while
  drawing). Picking sends nothing; only **Répondre** sends, with the picked proposal as it is or the field's text. It is the same gesture as the head of
  « Suivi » (`questions.reply` with the question's revision, `requests.answer` for an executor's request; no new verb) with the same guards: a question already
  answered, a revision that changed or an offer the host withdrew sends nothing, and the screen reads again. There is **one draft per question**, shared with the
  head of « Suivi », and every draft is emptied when another ticket opens. One send at a time. Open questions keep the order they were first shown in. **Pills**:
  « vous attend » on an open question, who asks (the Pilot, or the executor and its sub-task, as the list a question comes from says), and the type and the step
  **only when the host gives them**: it gives neither today (`ticket.read` carries no such field, and none is added), so none is drawn and no sentence says
  they are missing. The answered questions are **folded** under « Déjà répondues · n », until clicked. The tab is yellow while a question waits.
- **Revue fetches its branches by itself** (T-238.2). Opening the tab calls `code.fetch` once per opening; the tab says « Récupère les branches de <ticket>… »
  in place of the diff, on grey shapes that hold the place (nothing moves when the code arrives), while the row of steps and the list of « Fichiers » stay
  readable, during the fetch and after a failure. **« Récupérer de nouveau »** (at the top right of the tab, off while a fetch is out) calls `code.fetch` once more;
  nothing else does: not a refresh of the ticket, not a change of step, not coming back to the tab without having left it. What the console writes in the clone is
  only the review references of the team and, for a clone that never fetched from the team, the declaration of that source (see « Reading the code »). A failure
  is one of the engine's closed reasons, said in words with its gesture, never git's text or the host's: **connection closed** → « Rouvrir » (the Hosts page's
  gesture; the console never reopens by itself, and a closed connection fetches nothing and asks for no signature; once reopened, « Récupérer de nouveau » fetches);
  **no clone set, or a folder that is no longer a clone** → « Ouvrir le réglage du projet »; **the host does not say the team of the repository** → said, with no
  gesture, and the last resort, `forge fetch <ticket>` in a terminal; **too long, or failed** → « Récupérer de nouveau » (the clone's own references are still read,
  and the last resort is named when it repeats).
- **Revue** (T-180.3) exists when the host gives a walkthrough (`tour`) or a review report. It is **the walkthrough, code first**: at the head the notes
  (an incomplete walkthrough, steps started again, a ticket that moved since the QA, a fetch that did not go through); then **the steps in a carousel on
  ONE line**: a pill per step (its number, its title, a dot in the colour of the host's sensitivity, a tick once seen). When the pills do not fit the width
  the row **slides inside a window and never wraps**: the step in hand at the centre with the one before and the one after in view, an arrow at each end
  that slides the row without changing the step (off when there is nothing more on that side), « 3 sur 7 », and changing the step (a pill, or the foot)
  centres the row again. **No step is ever put in a menu, a « … » or a second line**, at 1440 px as at 960 px. The widths of the pills are estimated
  (`ticket/carousel.ts`); the window clips what an estimate gets wrong. Under the steps, the **banner** of the step in hand (title, sensitivity, sub-tasks,
  number of files; what the step does; why this sensitivity), foldable to its first line, the choice kept from one step to the next. Then **the code over the
  full width**: the files of the step one under the other, each foldable (the first is open), with its path and its added and removed lines. **« Côte à côte »**
  is two halves of the same row, so the two sides scroll together and a long line makes both halves as tall; **« Unifié »** is one column (the default under
  1200 px). A long line folds; the page never scrolls sideways. Only open files are drawn and 300 lines of each at a time: « Afficher N lignes de plus » says
  what is hidden and draws it on a click (Herdr offers virtual lists, `list` and `uniform_list`, but they own their scrolling in a box of fixed height, which
  does not go inside a page that scrolls; paging the rows of the open files keeps the page light without a second scroll area). Opening the tab
  **fetches the branches first** (`code.fetch`, said while it runs, the places held by grey shapes) and then asks one `code.read` per sub-task of the step in hand,
  with the step's files only; the diff shown is that of the QA's commit: if the top of the stack is not there (`atTour: false`) the tab says so at its head
  and shows nothing under the QA's notes until « Relire ce qui est là » is pressed. A project with **no clone set** on this machine (or a clone that never
  fetched this team) says so, with a button to the project's setting, and the QA's folder stays readable. **Without a walkthrough** the tab opens on the
  ticket's files, one block per sub-task, and says so. The step **« Divers »** is the one forge makes for what no step covers; an incomplete walkthrough is
  said at the head and blocks neither the reading nor the delivery. The foot is always in view: the previous step, « Marquer comme vue, étape suivante »,
  « N étapes vues sur M », and on the right the decisions of [Reading and delivering](#reading-and-delivering-in-the-new-console) below. **The steps seen** are kept on this machine, in the key `next.tourSeen`, by ticket and by the commit of the
  walkthrough (the walkthrough's own state on the host holds no per-step mark): a walkthrough redone at another commit starts them again and says so. They go to
  no host, decide no gesture, and are no proof of a review. The step in hand, the files opened and the slide of the row are kept across refreshes of the ticket.
  The steps come from `mission.qaFolder.visit` (`engine/qa-folder.ts`, from the `tour` of `ticket.read`: no field, verb or capability is added); every text is
  cleaned there and drawn as data. The full review report is no longer drawn here (its « Needs your attention » points are in « QA »).
- **Reading and delivering in the new console** (T-180.4). A switch **« Visite / Fichiers »** sits at the top of « Revue » (« Visite » is off, with its reason,
  when the ticket has no walkthrough: the tab then opens on « Fichiers » and says so). **« Fichiers »** lists every file the ticket changes (the same
  `code.read`, with no step's file list), **by repository then by sub-task**, each with the numbers of the steps that name it (« hors visite » when none); a
  **filter by name** keeps the files whose path contains the typed text (case ignored; it is plain text: no pattern is ever built from it, and it is kept by
  ticket on this machine only for the session); a click opens the diff of the file in the same code view (split or unified, same width, loading and bounds), a
  second click closes it. A file that is binary, generated, too big or over a bound is **named, never cut in silence**; a list longer than 200 files of a
  sub-task says how many are not listed. The steps seen and the boxes ticked of « QA » decide none of the gestures below.
  - **« Livrer… »** opens **a terminal on `forge ship <ticket> --host <host>`** (the `deliveryCommands.ship` the engine writes) and nothing more: the console
    neither signs nor pushes, and passes `forge ship` only the ticket's key and the host's alias, **never a text an agent wrote** (title, description, branch
    name). The terminal is where the human reads and changes the text of each pull request and where the key signs. The button says so before the click, and
    is on only for a ticket the human reviews (`human-review`), with a current page, when the host gave the command; it is off, with the reason, otherwise.
    **The click starts the command again when the previous one is over** (T-246.1), and never beside one that runs. The terminal's fixed script writes a marker
    into a file of this machine (`start`, then `exit <code>` when the command comes back, before the shell is left open); the engine reads it (`marker.read`,
    a few bytes, nothing but an integer) and the console never reads the text of the terminal. While the command **runs**, the click shows its terminal and
    starts nothing; once it is **over** (the code is written) the click starts it in a **new terminal**: the old one, whose shell is still open, is neither
    closed nor typed in (writing a command into an open shell would join text into a shell line and mix with what the human types), so its output stays
    readable. When it cannot be told (**unknown**: an unreadable marker, a beginning without an end, a terminal with no marker), the click starts nothing
    while a terminal of the launch is alive: it shows it and says to close it and click again; with no terminal known at all it starts nothing either.
    Once Herdr no longer lists the terminal of the launch as live, its command cannot be going on, and the next click starts it. A console restarted finds the terminal again by the address the engine kept with the marker, asked of
    Herdr's list of terminals (live or not); a launch whose address is lost stays unknown. A double click starts once. The same holds for the gestures of the Hosts
    and Project pages that keep their terminal (update, install, remove, attach, `forge project`); « Relancer » and « Accepter » always start afresh.
  - **« Demander des correctifs »** is the gesture the host offers today: the Pilot's conversation (the panel opens on the ticket; the free text, its
    confirmation and the text kept when the host refuses are the Pilot panel's). The host has no verb of its own for it. After it, the ticket goes back to
    development when the Pilot deposits the fixes, and the page shows it at its next reading.
  - **A ticket whose last refusal the human accepted** is no longer held: the host reads it as a review (`held` false, reason `review`), so the page offers **« Livrer… »**
    and, while the host's `offered` still lists `relaunch`, **« Relancer… »**, and never « Accepter malgré le refus… ». The head block of the ticket carries the mark
    **« accepté malgré le refus »** with who, when, and how many defects went to the notebook (`acceptedRefusal`, read from the host's `accepted`; the engine gives the
    count, never a defect's text). A new refusal holds the ticket again. A host from before still says « held »: the console shows what the host says and recomputes nothing.
  - **« Relancer… »** (after three refusals) and **« Accepter malgré le refus… »** are shown **only on a held ticket and only when the host's `offered` lists
    them** (the engine copies the two words it knows into `heldOffers`; any other word is dropped). The host has no protocol verb for them: they are the commands
    `forge ticket <id> relaunch` and `forge ticket <id> accept`, so each opens a terminal on its command (the argv is written by the engine, like `ship`'s).
    « Accepter » first asks **on the page, naming the defects** that would be accepted (security ones first and apart; the host's own reading of the last round),
    and a **no does nothing**; a yes only opens the terminal, where `forge ticket accept` names them again and asks for the final yes. « Relancer » reads
    the instruction typed in the terminal.
  No label, gesture or colour comes from a text of an agent: they come from the host's fields.
  *Not here*: « Voir tourner » keeps the place the page gives it (header and « Plus », opening the old console where the run is done). A real host and a real
  terminal were not exercised from the checkout that wrote this.
- **The pull-request stage** (« Suivi », under the head block): the stack **from the base upward**, each pull request with what the engine knows (its
  state, the branch it goes into, its number; « Diff » and « GitHub » only where the host gave a link, and only an `https` link opens). « Ce qui est venu
  de GitHub » shows **only the `[github …]` notes of peers**, as quotes, and is **not shown without any**. **Not shown, no host data**: the CI, the
  approval, the processed comments, « main a avancé ».
- **The replacement** (« Suivi », under the head block): the stack is put back on its base before the QA; the block lists the sub-tasks done (by the
  program or by an agent, with the host's line as a quote), the current one (and its executor), and the ones next. **Not shown, no host data**: the
  files in conflict, the number of commits of the base, a replacement sub-task.
- **The Pilot's panel** shows the conversation (`pilot.messages`): the session's state in the host's closed words (« Libre » for idle, « Au travail » for
  working, the others as they are), the last messages as plain text, and a zone to write. It writes through the guards of « À vous » (one send at a time
  across both fields, a send whose outcome is unknown read back first, a text typed for an earlier conversation never sent without the human's consent,
  closed refusals told), each field with its own draft. « Demander des correctifs » opens it on the ticket with an empty zone and **creates nothing**.
  The toggle **« Terminal »** opens the page « Pilote » of this console, whose body is the Pilot's terminal in a window over the page (T-200).
- **The sample tickets** of the test console (`sample/data.ts`) gain one ticket of each state: a question (T-4), a plan to approve (T-5), a wait for
  another ticket (T-6), pull requests (T-7), a replacement (T-8), and a slow one (T-9, its detail comes after a minute). A ticket's page and each of its tabs are
  reached with no click (`next.openAt`): `sh workstation/console/shot.sh console next-ticket-development`.

### The page « Équipe » in the new console (T-202)

The entry « Équipe » of the menu opens a page of the new console (`team/page-model.ts`, `store/team-page-store.ts`, `shell/team-page.ts`, `shell/executor-card.ts`); it no longer opens the old console. The page is
the one shown at start when the shared key `next.page` is `team`. It **only reads**: it has no button, no menu and writes nothing. It reads nothing of its own either: the team is the `team.list` the
shell already reads every 15 s (`store/you-store.ts`) and the titles come from the list of tickets the frame already reads.

- **A card per executor** (the control is the Pilot's, not an executor), three to a row from 1200 px and two under it, all of the same height: nothing moves when a text arrives. The card says the name, a
  **badge** (`travaille`, `libre`, `écarté`, `refait`; `absent` when the host says the machine is not there) and **always what the executor is busy with**: its sub-task (« T-7.2 · title of its ticket »,
  the kind of mission), the CI of forge of a ticket (the ticket is read from the branch name `agent/T-<n>.<m>`, and only from that form: any other name opens no ticket), its preparation, or its
  rebuilding (the step, or « à refaire, attend son tour » behind another). A free executor says it is prepared, with the version (the first seven characters of the fingerprint) and how long ago.
  A card of an executor that works on a ticket opens that ticket: a click anywhere on the card.
- **An executor set aside or redone** says why (the host's closed reason: two missions lost in a row, or one lost after its rebuilding), what the forge does for it (it redoes it as soon as it is free;
  redone, it has not finished a mission since; set aside for the human, it gets no mission) and, for the one the forge redoes (the two losses of a set-aside executor are set aside on their tickets, `docs/tickets.md`), that its lost missions do not count against their sub-tasks. A preparation that failed reads as set
  aside. What the host does not say is not said: where the mission went is not in what the host sends, so the card does not name it.
- **What is left out, never made up.** « Depuis quand » is said only when the host gives a date for it (a set-aside, a rebuilding, a preparation); a mission and a CI run carry none. The title of a
  sub-task is not in the list: the card names the sub-task and the title of its ticket, and no title when the ticket is not in the list.
- **The places are kept.** A card that changes state keeps its place; one that arrives comes after the others, one that left is dropped (`state/stable-order.ts`). Before the team is read the page
  draws grey cards of the same size; an unreadable team is said; a reading that failed after a good one keeps the cards and says it is old (the line is always there, empty when the reading is fresh).
- **Pause and resume stay in the terminal** (`forge team pause|resume <executor>`, see `docs/commands.md`): the page has no « Plus » menu and no gesture.

#### The queue, « Par priorité » (T-202)

Under the cards, **« La file »** lists the tickets in progress and waiting (done and cancelled ones are not in it), from the list of tickets the frame already reads (`team/queue-model.ts` orders and
explains, `team/queue-list.ts` turns it into rows, `shell/queue-list.ts` draws them). It reads and writes nothing more. The two-position switch « Par priorité » / « Dépendances » is on the right of the title (`shell/segmented.ts`, taken out of the « Revue » tab); its choice is kept by the shared key `next.teamView` (`store/team-page-store.ts`; a value of another form reads as « Par priorité »). The view « Dépendances » is below.

- **The order.** What runs comes first (« En cours »); then the waiting tickets (« En attente, par priorité »), by effective priority (the most urgent first, none last) then by ticket number. No creation date is read, so
  « oldest » is the lowest number. The rank counts from 1 in the waiting section.
- **A row**: the rank, the key, the priority as a pill (not shown for the usual one), the title cut to one line, a line saying **what holds the ticket**, and a pill on the right: `en cours`, `à vous`,
  `retenu`, `prochain`, or `attend`. The line says: another ticket and the status it has reached (« retenu : attend T-196 · en revue »), a free executor, the update of the repository, a paused executor,
  or the gesture the human is asked for (the reason's words of « À vous »). A running ticket says its **stage** first, in the words of the list of tickets (`Développement`, `QA`, `Revue`, `Pull request`…; none for a stage the console does not know), then its sub-tasks done, then the executors working on it, or « aucun exécuteur dessus pour l'instant » when the read shows none (a fact of the read, never a cause: the host gives no reason such as « waiting for the CI »). A ticket that waits for the human says its stage before the gesture. The stage, the state and its reason are already in the list of tickets the frame reads: no field or call is added. The same line is drawn by `team/queue-list.ts` (`lineOf`) in both views, in a slot that holds its place.
- **Dashed and yellow.** A row held by another ticket is dashed; one that waits for the human is yellow. **`prochain`** is the first waiting ticket that only waits for a free executor: it says where the line
  stands, not an order of departure (a held ticket higher in the list goes first once it is freed; the note under the list says so).
- **One banner.** When a gesture of the human holds tickets (directly or through others), a single banner above the list names the gesture that holds the most (a tie: the lowest ticket number), how many
  tickets stand behind it and a button that opens its ticket. No gesture holding anyone: no banner. **It has a place only when it is drawn**: with no banner the list starts right under « La file » (no empty band is held
  above it), and the banner comes with the read that gives the rows (`team/queue-layout.ts` gives the places, and a test proves that none is held without it). The line « lecture ancienne » is drawn
  only when the reading is old, on the same rule.
- **Nothing jumps.** The order shown is kept from one read to the next (`team/queue-order.ts`, `state/stable-order.ts`): a ticket that arrives comes after the others, one that left is dropped, and a ticket whose
  priority or section changed is a real change, so the order is the model's again. Opening the page starts the order afresh.
- **960 px.** Same sections; the state pill goes under the title (a third line), rows are a little taller and all alike, and nothing scrolls sideways.
- **Nothing in the queue**: one line says so. **Omitted, never made up**: a line the host gives nothing for stays empty; the status of a dependency is data of the host, cut; a title is cut to 90 characters.
- A row, and the banner's button, open the ticket's page. The page has no « Plus » menu: pause and resume stay in the terminal.

#### The view « Dépendances » (T-203)

The same tickets, in **five bands stacked from top to bottom** (T-252). The band of a ticket comes from the host's closed state, reason, dependencies and priority, never from a title:

1. **« À vous »**: every ticket whose closed state is « you » (the same source as the pill « vous » of the queue: review, pull request, a question, an approval, a launch, a pause, a problem). The forge is done; only the
   human's gesture is left. **It never folds** and does not count toward the fold bound. A ticket « À vous » that waits for another ticket stays here: its gesture is possible now. Each card says the **gesture asked**
   (the closed word of the page « À vous », « Relire », « Fusionner »…) and **how many tickets wait behind it**, directly or not; the order is the most held first, then priority, then number.
2. **« En cours »**: only what an agent works on (state running or replacement). The host gives « running » to any ticket nothing else holds, so a ticket still being prepared (stage request to plan) with no executor
   on it (`working` empty) is **not** running: it is « Plus loin » (or « À vous » when it waits for the human, « Attendent un ticket » when it waits for one). A ticket that waits for another ticket is never in « En cours ».
3. **« Partent ensuite »**: only the tickets that wait for a free executor, with no gesture to give first. A ticket whose state the host does not give is « Plus loin », never here.
4. **« Attendent un ticket »** and 5. **« Plus loin »**: a ticket is one band lower than the lowest of those it waits for, among the tickets of the queue (a dependency done and satisfied does not count; a chain deeper than the fifth band is
   drawn in the fifth, in order of depth). A ticket « À vous » counts as « Partent ensuite » for those that wait for it: what a gesture of the human unlocks stays in « Attendent un ticket », in yellow.

`team/bands-model.ts`
computes the bands (pure, no Herdr), `team/deps-view.ts` the cards, `shell/deps-view.ts` draws them. The cards of the executors are the same as in « Par priorité ». **The banner of « Par priorité » is not drawn in this view**: the band says
the same, with the gesture and the count on each card, the heaviest first. It stays in « Par priorité », where there is no band to say it. A ticket whose Pilot is preparing it (`pilot.state` working) stays in « En cours », like one an executor works on.

- **Five bands, always drawn**, each with its count (« · 0 » when empty), so none appears or leaves. The most urgent is on the left, then ticket number; at equal priority a ticket stands under the one it waits for.
  Cards have a fixed width and height (the text is not measured: the title is cut) and wrap inside their band; the page scrolls down only. At 960 px the cards are narrower (three to a row), same drawing.
- **A card**: the key, the priority as a pill, the title (cut to 60 characters, text of an agent), its sub-tasks as small bars (done green, in progress violet, to come grey; at most 14), and a line saying where it
  stands or **what holds it** (the same words as « Par priorité »). A card opens its ticket on click.
- **Past ten waiting tickets** (« À vous » and « En cours » do not count) the far bands fold into one line with their count (« N tickets plus loin »), lowest band first; a click opens it. What is opened belongs to the page and is not kept from one opening to the next.
- **Nothing jumps.** A band keeps the order it showed (`state/stable-order.ts`); a card changes band only when its ticket changes situation.

**No lines are drawn between cards: the fallback of the brief.** Herdr App's types offer a path (`PathBuilder`, `window.paint_path`), but no code of this repository uses it, no API gives the place of an element after its layout
and text is not measured; curves would rest on a model of positions checked only by a capture on the real app. **Curves are a ticket of their own**, after a trial of `paint_path` on the real app. In their place, a
**held card has a coloured strip on its left**, a dashed edge, and says **the ticket it waits for** (« attend T-196 », with « +n » when it waits for several). A line never seems to join two tickets it does not join.

- **Yellow** is what waits for the human's gesture; the **chain behind such a ticket** (all the tickets that wait for it, directly or not) has its strip dashed in yellow.
- **Passing the pointer over a card lights its neighbours**, the tickets it waits for and those that wait for it, directly (never further): fill and edge. The state is the page's (`TeamPageStore.hover`, redraw by the
  same notification as the other stores). A click opens the ticket; there is no click that only lights, so a machine with no hover (touch) does not see the neighbours: the line on the card still says what holds it.
- **A key that is not a plain ticket key** (`T-12`) given by the host as a dependency is never said and opens nothing; a title is only cut.
- **Not seen / not proven here**: the lit neighbours (hover) and the click are not reached by `shot.sh`; the page at a real 1440 px (the capture window is at most 1280 px wide); a real host with many dependencies.

### The page « Tickets » in the new console (T-178)

The menu's « Tickets » opens the project's whole list, **done and cancelled tickets included** (`screen-next/tickets/`, `shell/tickets-*.ts`,
`store/tickets-store.ts`). The page is the one shown at start when the shared key `next.page` is `tickets`.

- **What it reads.** `issues.list` with `all: true` (an optional field of the engine's action, sent only by this page, while it is shown, every 6 s):
  the engine then asks the host's `tickets.list` for **every status** (the verb's own `statuses`); without `all` the call is the host's default, which
  leaves out the done and the cancelled, and the captures cache is pruned on the open tickets of the answer (all of it without `all`, the tickets whose `phase` is not `done` or `cancelled` with it). The frame's own open list (the pastilles, « À vous ») is read only off this page; on it, it comes from this list, with the same 6 s of age at most, and a failed read keeps the earlier one, marked old. Nothing is added to the host, the connector or the protocol. Two identical reads asked at the same moment (two screens, the frame and a page) send one request: the engine joins a read to one already under way, never a gesture, and never the reading a store does before a gesture (`issues.show` with `fresh: true`), see `docs/reading.md`. The
  engine carries two more values of the host's list line, already given there: `updatedAt` (the last change, kept only when it is a date) and the count of
  `prs` (`pullRequests`).
- **Every line opens**, finished or cancelled (the page's own detail read stands in for the frame's list, see « Which ticket opens »).
- **A line** (the whole line opens the ticket's page; « Retour » comes back here): the number, the title, the priority when it is urgent, high or low
  (normal and none say nothing), then the brief it comes from (the set's name, « sans brief » when the host says there is none, nothing for an older host
  that does not say) and one sentence, then two pills of a fixed width, the stage and the state (the stage is the host's, else the one the status word
  gives; the state is the host's, else the fallback, « Inconnu » when even that does not tell). A done or cancelled ticket has the one pill; the other's place
  stays empty. All lines of a width have the same height; the title and the sentence are cut by « … » (under 1200 px the sentence may take two lines, cut
  without a mark). **The sentence says only what the host gives**: what a ticket « à vous » asks (its reason) and since when; the sub-tasks done; what a
  waiting ticket waits for; for a done or cancelled one, **the date of its last change** and its pull requests count. The list gives **no merge date, no stage
  of cancellation**: the page never says « fusionné le » nor « annulé à l'étape », it says « dernier changement le ».
- **The order.** What waits for the human, then what runs (« Replacement » with it), then what waits, then the done and cancelled together; the newest first
  inside each (by last change, else by number). « Les plus anciens » reverses inside the groups; « Par priorité » puts urgent first, none last. The order
  holds: a ticket arriving, or changing state, is placed after the rows shown until a filter, sort or brief is chosen.
- **The filters**: Tous, À vous (with « En pause »), En cours (with « Replacement »), Attend, Terminés, Annulés, each with its count, and a **Brief** filter on
  the sets the tickets come from; the counts follow the brief. The page shows 20 tickets and « Afficher 20 tickets de plus » adds the next ones under them.
- **States.** Reading: six grey lines and the pills in their width. A list that cannot be read says so; a later failed read keeps the list, marked old. Three
  empty lists: no ticket in the project, no result for the filter (« Retirer le filtre »), no result for the search (« Effacer la recherche »; reachable with
  the search).
- « Pilote » opens the Pilot's panel here too.
- **« Nouveau ticket »** (T-178.3). The button in the header (and « Nouveau ticket » of the empty project) opens a small form under the controls, in the page's own
  flow: a **title** and **two lines of need**, « Créer le ticket » and « Annuler ». It creates a ticket **without a brief** through the host's `ticket.new`, by the
  engine and the protocol only, on the human's channel: the screen asks the engine's action `tickets.new` (`title`, `text`, `gesture`; an id made for this send), the
  engine sends the verb once with those three fields and nothing else (no repository, no base, no brief), and answers the new ticket's key; the page of that ticket
  then opens (« Retour » comes back to the list). No file is written and no command is run. The old console has no such gesture (only `forge guide`'s new-ticket
  does, which the form follows: a title and a text); the bounds are the verb's (`shared/src/workstation-api/verbs.ts`): a title of 1 to 200 characters, a need of 1 to
  65 536, a gesture id of `A-Z a-z 0-9 . _ -`, checked by the screen and again by the engine. **An empty title, or an empty need, sends nothing** (the form says so).
  **A refusal of the host is shown as it said it, under the fields, and the typed text stays**; so does an outcome the host did not confirm, and pressing
  « Créer le ticket » again sends the **same gesture**, to which the host answers « already » instead of creating a second ticket (another text is another gesture). A
  project that declares several repositories is refused by the host, which says so: the form shows that sentence; it offers no repository field. The text typed is
  the human's data: it is written in no log and in no notice of the console. Nothing is added to the host's protocol, the connector or the commands.
- **The search** (T-178.2). A field at the top of the list; typing asks the engine after **150 ms of silence** (not at each key). The engine's new action
  `issues.search` (`text`, optional `filter` and `brief`; `host`) answers with the tickets found **in the order of relevance**, each with the passages found
  (to mark them), the number of tickets the project has, and **the count of each filter** (the filter itself is not applied to the counts). Nothing is added to the
  host, the connector or the protocol: the engine answers from the list it read for the page (`tickets.list`, every status), or reads it once when it has none
  or an old one (over 20 s); the daemon keeps that list between requests (this is unchanged by T-207.1, which keeps a second, separate list for the page of a ticket); a connector that can search could answer in its place without the screen changing.
  - **Fields.** The search looks in **three fields only**: the ticket's number, its title (the heaviest) and the name of the brief it comes from. These are the only
    fields given to the library, a closed list in `engine/ticket-search.ts`: never the spec, the plan, the reports, the description, the comments or the sub-tasks'
    names. A number typed (« 38 », « T-38 ») puts that ticket first.
  - **Tolerant.** « exprot csv » finds « Export CSV des commandes », « facture » finds « factures »; accents, case and the order of the words do not matter. The
    ranking is **Fuse.js** (a dependency of the workstation project, exact version in `workstation/package.json`, Apache-2.0, no dependency of its own, no install
    script), with a threshold of 0.35 and the title weighing 3, the number 2 and the brief 1; several words match any of them, the tickets holding more of them first.
    The settings are judged on those cases (`tests/console-search-engine.test.ts`).
  - **The text typed is data.** It is cut at 80 characters, handed to the library as a plain pattern, never evaluated, never a path or an option, never in a
    regular expression, the library's extended syntax is off (« ! ^ ' | » are letters), and it is written to no log. The passages marked are text, never markup.
  - **On screen.** While the answer is not there the list stays; an answer that arrives after a more recent request is dropped; the sort reads « Pertinence »;
    under the filters the phrase says « 5 tickets sur 41 ressemblent à « exprot csv » »; the filter and the search combine (a filter chosen asks again at once);
    « Effacer » (or an emptied field) gives back the list as it was, in its order. A title is cut at the start instead of the end when a passage would fall in the
    cut part (the room is an estimate of the width, Herdr measures no text for us). A search with no result says so, with « Effacer la recherche ».
  - **Time.** The engine's search of 400 tickets takes about 16 ms (65 ms for 2000), plus about 6 to 20 ms for the round trip between the screen and the engine,
    measured on the sample engine; the brief's budget is 300 ms. The round trip on a real host (`workstation/console/measure.sh`) needs an SSH alias and was not run.
- **Titles are data.** The filter, the pills, the colours and the order come from the host's closed words and numbers, never from a title or a brief's name
  (`tests/console-next-tickets-boundary.test.ts`).

#### Reading the code: what the engine runs, and what it never runs (T-180.2)

The review tab of the new console reads a ticket's code from **the clone this machine has set for the repository** (`forge project`, `clones` of the host's entry in `hosts.json`), through two actions of the engine. No verb, command or capability of the protocol was added: the ticket (its sub-tasks, their branches, its base, the walkthrough's commit) comes from the `ticket.read` the engine already makes.

- **`code.fetch`** brings the branches of the ticket's stack into the clone, as `forge fetch <ticket>` does, with no terminal: `refs/remotes/forge-<team>/agent/<sub-task>` from the team mirror and `refs/remotes/origin/<base>` from `origin` (the base as `ticket.read` gives it, a branch name such as `main`; `origin/main` is accepted and means the same reference), **review references only**. The branch checked out, the working tree, the index and `.git/config` are not touched; nothing is pushed. It uses the team remote of the clone (its address must be exactly `<host alias>:team-<team>`) and the clone's GitHub `origin`. A clone that never fetched from the team gets its remote declared by the engine, with what `forge fetch` writes for it and nothing else (the address, the program that serves the mirror, no tags, no tag pruning, the remote's own fetch line); the team name is the one the host's project gives for the clone's `origin` (what `forge team for-repo` answers, read from `project.read`: no verb is added), checked against the team-name rule of `forge fetch` before any call to git, and an address already there is never changed. This is the only write the engine makes in the clone's configuration; it never runs `forge fetch`, which also refreshes `origin`. With the connection to the host closed the engine fetches nothing and asks for no signature: the answer is `connection-closed`. A clone that cannot be prepared (the host does not say the team, or does not know the repository) answers `no-remote` with `why: "team-unknown"` (last resort: `forge fetch <ticket>` in a terminal). A failed fetch is `fetchError: "failed"` or `"timeout"`, a closed list: git's text and the host's are never in the answer. Only the sub-tasks that are `done` are asked for (a branch is published when its sub-task is done); if one branch is missing on the mirror the others are still fetched, one by one. The reply says which branches are there, and whether the top of the stack is the commit the QA validated (`atTour`, false when the ticket moved).
- **`code.read`** gives **one step** of the stack: a sub-task's branch against the branch of the sub-task below it, or against the base (from their merge-base, so a base that moved on does not show as removed lines). Never the whole ticket at once. `files` limits it to the paths of one step of the walkthrough. The reply is a closed shape (`shared/src/console-engine/code-diff.ts`, which the screen may import): the files with their status, counts and lines (added, removed, context, numbered on both sides, the missing last line break marked). `no-clone` (`not-set`, `not-a-clone`) is a named answer, so that the tab sends the human to the project's settings; `not-fetched` says which piece is missing (the branch, the one below, the base): the base is « not in your clone » only when it is a branch name the console accepts and its reference is really absent from the clone; an empty base, or one the console refuses (`HEAD`, a stack base, a name with `..`), says the base is not given or not accepted (`base-unknown`) and no reference is made for it. The branch the ticket starts from (`startsFrom`), when the host gives one, is the base of the first sub-task and comes before the repository's base; if it is not in the clone, the base is not used in its place. When the ticket moved since the QA, `atTour: false` says so and what is there is still given, marked: never under notes written for another commit.
- **Bounds** (`LIMITS` in `engine/git-read.ts`, and in every reply): 60 files and 6 000 lines per request, 2 000 changed lines for one file, 2 000 characters per line, 8 MiB of git output, 20 s a read and 120 s a fetch. A **binary**, a **generated** (lock files, `*.min.js`, `*.map`, `dist/`, `build/`, `node_modules/`, `vendor/`) or a **too big** file, a file past the request's bounds, and a name that cannot be read safely are **listed with their state and never drawn**; a line over the bound is cut and says so (`cut`); `hit` names each bound that was reached. Nothing is cut without being said.
- **A diff is text.** Control characters, C1, bidirectional marks, zero-width and other invisible characters are shown as `⟦U+XXXX⟧` (the line says `marked`); no link, no image, no escape sequence of an agent's file reaches the screen. The cut of a patch into lines is in `shared/` (not the engine) because the screen imports nothing outside its folder but `shared/`: the screen draws the lines, and puts them in two columns itself.

**What runs, and what never does** (`engine/git-read.ts`, a critical file; the repository's contents are a hostile datum):

- git is started with an **argument list, never through a shell**, with an environment built from nothing (no `GIT_*` variable of the maintainer, no pager; the user's and the system's git configuration switched off; `ssh` gets only `HOME`, the agent socket and the user name, for the fetch).
- On the command line, which wins over the clone's own configuration and attributes: `core.hooksPath=/dev/null` (no hook, `reference-transaction` included), `core.fsmonitor=false`, no pager, `diff.external=` with `--no-ext-diff`, `--no-textconv`, `core.attributesFile=/dev/null`, no automatic gc or maintenance, every transport off but `ssh` and `https`. A clean/smudge filter acts only between the working tree and the index; nothing here reads or writes either (diffs go from commit to commit).
- A **ref** is a full `refs/remotes/<remote>/…` name of a fixed shape, and only `agent/<sub-task id>` exactly is accepted for a sub-task's branch; git resolves it to a commit id and is then given **the id**, so it cannot be an option and a tag cannot take its place. A **path** comes from git, goes after `--`, is taken literally (`--literal-pathspecs`) and is refused if it starts with a dash or holds a control character. The fetch address is built from the host alias and the team name, or is the clone's own GitHub `origin`: never a text of an agent.
- The tests (`tests/console-code-boundary.test.ts`) arm a real clone with a hook, a filter, a text conversion, a diff driver, an external diff, a file-system monitor, a pager and a credential helper, each writing a marker, prove by plain git that they are live, and show that fetching and reading run none of them.

### The page « Briefs » in the new console (T-196)

« Briefs » of the menu opens a page of the new console (`opens: here`, `PageKey` `briefs`; the shared key `next.page` takes a third value, `briefs`, and holds one page at a time). The old console's page « Briefs » stays, and stays a target the switch may open (T-193). On this page the header's « Déposer un brief » (the folder picker) is not offered: the page deposits from its own list. The header offers « Pilote », which opens the Pilot's panel as on « Tickets » (beside the page from 1360 px, over it under). The screen is `screen-next/briefs/` (the model, with no Herdr), `store/briefs-store.ts` and `shell/briefs-*.ts`; a deposited line opens the page of that brief (T-197, below).

- **The search and the tabs.** A search field at the top: the screen sends the text, the **engine** searches (`briefs.search`, Fuse.js, three closed fields) and gives the order; during a search the list of before stays until the answer, and a search that fails says so and keeps it. Five tabs with a pastille of fixed width, the list opening on the first: À traiter, En cours, Terminés, Références, Tous; the counts follow the search, are `null` (the place held, nothing drawn) while their side is read, and a tab with no brief stays, at zero. A brief of the host is **to handle** when a ticket of it waits for the human or when it has no ticket, no request under way and no brief citing it; **in progress** when a ticket runs or when its request « Créer les tickets » is queued or running; **done** when its tickets are finished; a **reference** when it has no ticket and other briefs of the same set cite it by file name (`briefs.citations`, computed by the host; a cited brief that has a ticket follows its ticket). A host without that capability, or one that answers « not computed », gives no reference: the briefs stay to handle or by their tickets, and the model says so. « À traiter » shows the block « Sur ce poste » (what a click could send) and the briefs of the host to handle; « Tous » both; the three others only « Déposés », in the order of the blocks (`BLOCKS`: the posted drafts will come first, then this machine's folder against the host, then the host's briefs). A sort by the date of deposit (newest first, the default: the date the page of a brief shows as « déposée le »), by name or by last modification (the host gives one date per file, so the two dates are the same until it gives a date of deposit of its own); without a date from the host (capability `briefs.dates`) the order follows the last ticket of each brief and the block says so. The sort is a menu (« déposés les plus récemment », « par nom », « dernière modification »), dimmed while a search orders by relevance. **Each line of « À traiter » carries its gesture**: « Créer les tickets » on a brief with no ticket (it opens the brief's page, where the word for the Pilot and the options are set before the request is sent), « Ouvrir <ticket> » on a brief a ticket of which waits for the human (it opens that ticket's page); a modified or new brief of this machine is sent from the block above it, by its box and « Déposer la sélection », or alone by the « Envoyer » of its own line. Under « En cours » a request in the queue is said on the line (« demande en file, 2ᵉ »); a reference shows the pill « référence » and « cité par n briefs », has no gesture on the list, and its page lists the briefs that cite it (each opens its own page) and keeps « Créer les tickets ». On « Références », a host that did not compute them says why (older host, or a bound of the host).
- **« Sur ce poste ».** The folder of `briefs.folder` of the shown host (`briefs.local`). New and modified entries are lines with a box, one line per folder with its file count (a file inside a folder is never ticked alone); `current` entries are only counted (« 8 autres déjà à jour »); a `behind` entry is shown and cannot be ticked, with what to do (`forge briefs pull`). **Nothing is ticked when the page opens**, new or modified (a deposit cannot be undone, and it creates work for the Pilot); the ticks stay while the page is open and are not kept from one launch to the next. A box « Tout cocher (les nouveaux) » at the head of the lines ticks the **new** entries only (cleared when they are all ticked already) and never touches a modified one, which is ticked one by one. A **modified** entry, when tickets cite it, its line names the ones a deposit would hold back, with « Voir ce qui change » (`briefs.diff`: this machine's file against the host's current text). « n briefs sélectionnés · rien ne part avant votre clic » (ticked new and modified alike) and **one button**, « Déposer la sélection (n) », which keeps its line and is dimmed (never removed) without a selection or during a deposit, and sends nothing then, however it is pressed. Two gestures send: that button, which sends the ticked briefs **one at a time**, each by its own `briefs.push` with `brief`; and the « Envoyer » of one line, which sends that one brief, ticked or not, and leaves the other ticks alone. Either way, the list then says, brief by brief, what left and what failed with the reason; a brief that failed stays ticked, an outcome that is not known stops the others and is read back (`briefs.local`) before any new deposit. Without a folder set, the block says how to set one (`forge project`) and the rest of the page works; a host that cannot compare, a folder that is missing or a link, and a folder over a bound say so; a read that fails keeps the list of before, marked old.
- **« Déposés ».** A line per brief of the host, all its sets (the set's name is shown only when there are several): the title, under it the file or folder, the version, the files of a folder and what the brief became (`1 en cours, 3 à préparer`), a pastille (« 3 attendent votre geste » in the warm tone; « terminé », « en cours », « sans ticket »: the exclusive category of `shared/src/console-engine/brief-summary.ts`, the rule of « À vous » included) and an arrow. A ticket whose state is not known is counted « d’état inconnu », never « terminé ».
- **Loading.** The blocks and the tabs have their place before they are filled (grey shapes, as « Tickets »); an arriving datum moves nothing (`keepOrder`: what is shown keeps its place, what is new goes after, until the view changes). The folder of this machine is read when the page opens, after a deposit and by « Relire le poste », **never at each refresh**; the host's briefs are read again by themselves (every 6 s, one read at a time, the list of before kept when a read fails).
- **At 960 px.** The tabs wrap onto a second line, the state of a line goes under its title, no button goes under another, and the Pilot's panel is over the page (the rule of T-194).
- **Places for the drafts.** The model keeps its blocks and tabs in ordered lists (`BLOCKS`, `TABS`, `SHOWS` in `briefs/page-model.ts`): a « Brouillons » block and its tab are added to them; nothing of them is visible while they do not exist.
- **Texts are data.** A title, a file name and a ticket's title are drawn as text and decide no tab, count, colour or word (`tests/console-next-briefs-page.test.ts`).

### The page of a deposited brief in the new console (T-197)

A line of « Déposés » opens the page of the brief (the page `brief`, one more page of the page model; it sits over the list of briefs, which keeps its state). The shared key `next.page` then holds `brief:<set>/<entry>` (a name of the root of a set, nothing else: `parsePageKey` ignores any other value), so the console closed on a brief opens on it again. « Retour » puts the list back; the menu's entries leave the page too. It reads the engine actions of « The engine reads a deposited brief » below and adds none.

- **Header.** The title (data), « Pilote » (the panel opens with no brief context: it knows tickets only) and « Plus », whose only line, « Retirer le brief », is offered **only when the host offers the removal** (`removable`). The line under it is `‹ Briefs · name · n files · version N · déposé le …` (the date only when the host gives one). A removal asks first, in the page's flow under the header: it says what leaves (the brief and its files on the host) and what stays (the finished tickets, whose link will read an absent file; this machine's folder); « Non » sends nothing; the host's sentence of a refusal (a ticket not finished, the Studio's set) is shown as it came and the page stays. The confirmation panel is the one of a ticket's gestures (`gesture-panel.ts`), drawn from a form both stores give.
- **The text, whole.** A Markdown file goes through the document renderer of T-194; another text file is **one block of code read whole**, never interpreted. No link of a text is active and no image of it loads. When the entry is a folder a list of its files (« brief.md ▾ », « n sur N ») chooses the file; it opens in absolute position and moves nothing. An image is drawn from the engine's cache (`image(path)`) bounded to 760 × 480 px, never enlarged; any other file shows its name and weight and is never opened.
- **« Tickets de ce brief ».** One line per ticket: key, title (data), the pills of its stage and its state (the words of the other pages), a link to the ticket's page, whose « Retour » comes back to the brief (the back word is the page the ticket was opened from). « Ouvrir la préparation du suivant » opens **the lowest ticket at « demande » that the host offers to prepare**, one at a time; since a ticket created from a brief is opened at its creation, it serves only the tickets left in `todo` (one made without a brief, or made before the change) and is not drawn when none is; it is **dimmed (never removed) while a ticket of the brief has a preparation that has not given its spec** (`interview`, `spec-writing`), whoever opened it, and says which ticket waits; with no ticket to prepare it is not drawn and the card keeps its place. The engine reads the ticket first and sends nothing if the host no longer offers the gesture; its sentence is shown.
- **« Options · pour la version N ».** Three boxes on **the tickets of the brief that can still take an option** (not launched). A box is ticked when all of them have it, partial when some do. Pressing one asks first, naming the tickets and what the option does, then applies `plan.option` to each ticket **one at a time**; a refusal on one ticket says its own sentence and leaves the others done. When nothing can be ticked the card says why (all launched; no ticket yet: the options are laid at the deposit, with the CLI; the host does not say them: nothing is ticked on a guess).
- **« Versions ».** The current version (and its date when given), the versions the tickets come from when they differ (with the open change of brief, decided on the ticket's page), and, when this machine's copy is modified, the alert « Ce poste a une version modifiée, non envoyée » with « Voir ce qui change » (the comparison of the page « Briefs »). **No list of past versions**: the host keeps none.
- **« Créer les tickets » (T-214).** On a brief **without ticket**, on a host that announces the capability of the request, the card of the tickets is the gesture: a line of text, **« Un mot pour le Pilote »** (optional, one line, 300 characters at most, with the count and the mention « n’écrivez pas de secret ») and the button **« Créer les tickets »**, with **no confirmation**: nothing leaves for development without the approvals, and a ticket can be cancelled. The click sends one request through the engine (`briefs.requestTickets`: the brief named by its set and name, the word apart, never a text of the brief); a second click while one is under way, queued or running sends nothing, and the button is not drawn then. The word is kept as typed (the engine cleans it and refuses above 300) and the field is emptied once the request has left. The card of the options is **active before the creation** (« Options · pour les tickets à créer »: « Approuver seul la spec », « Approuver seul le plan », « Lancer sans attendre », « elles se posent sur les tickets à leur création »): the boxes are written on the host before the request leaves, only if a box was touched, and a refused write stops the gesture and says so. Once the request is queued or running the boxes stay, dimmed. The options hold for the whole request: every ticket the Pilot creates from the brief for it, in one call or several within 30 minutes of the first, gets them ([briefs](briefs.md)). **An option that could not be put on a ticket is said** (T-251.2): once the tickets exist, the card of the options adds, in the warm colour, one line per ticket and reason (« T-12 : Lancer sans attendre n’a pas été posée · le brief a été réécrit depuis la case cochée »), and its folded chip says « n non posées ». The page reads it from the notes of each ticket's journal (`ticket.read`, which it already reads for the options): no new field and no capability, so a host that wrote no such note gives none and the card is what it was. Only the orchestrator's notes are read, and only the options and the four reasons of the closed list; the words are the console's own (`words.ts`), never the host's or an agent's.
- **Where the request stands, in the same place.** The card says it in the place of the button, in a body that keeps its height from one state to the next: **in the queue** (« Demande en file, 2e », what it waits for, since when, the word sent between quotes, **« Retirer la demande »**, which the host refuses once the line is typed); **running** (« Le Pilote lit le brief », since when, **« Ouvrir le Pilote »**, which opens the panel); **made** (« 2 tickets créés », since when, « les options ont été posées », then the tickets, each with its stage and a link); **ended with no ticket** (« Le Pilote n’a pas créé de ticket »: its answer is not known to the console, so « Ouvrir le Pilote », and the button comes back). A busy button keeps its place, dimmed. A host too old says so and offers nothing. At 960 px the folded tickets menu **opens by itself** while the brief has no ticket, until the human picks a card; its chip says the state of the request. The screen is `shell/brief-request-card.ts` (the states), `shell/brief-options-before.ts` (the boxes) and `shell/brief-cards.ts`; the model is `briefs/request-card.ts`. The screen calls no program, no network and no file.
- **Seeing the states.** `sh workstation/console/shot.sh console next-brief-<ideas|search|alerts|invoices|refunds|legacy>` (the button, queued, running, ended with no ticket, made, host too old).
- **Widths.** From 1200 px the three cards are a column at the right of the text. Under it they are **three folded menus above the text** (« 4 tickets · 3 à préparer », « Options · 1 sur 3 cochée », « Version 1 · une modifiée sur ce poste »): one opens at a time, in the page's flow under the band, so no button passes under another (one component, `foldCard`). The Pilot's panel is over the page under 1360 px, as on the other pages.
- **Loading.** The title, the line, the cards and the text hold their place as grey shapes, and an arriving datum moves nothing. A refresh (every 8 s) keeps the file chosen, the files already read (read again only when their weight changed) and the folded card open.
- **The test console** shows it with no click: `sh workstation/console/shot.sh console next-brief` (the sample's `exports` folder). `--width 1440` and `--width 960` take it at each width (at 1440 the window is 1280 px wide).
- **Tests.** `tests/console-next-brief-page-model.test.ts` (the file shown, « suivant », the options card, the versions card, the removal offered) and `tests/console-next-brief-page-store.test.ts` (the file kept by a refresh, « suivant », an option asked then applied, a « Non », a refusal in the middle, the removal, the page key).

### The engine reads the briefs folder of this machine (T-196)

The page « Briefs » of the new console (below) is served by new actions of the engine. **`briefs.local` reads files of the maintainer's machine** (`console/engine/briefs-local.ts`, a critical file):

- **Which folder.** The `briefs.folder` of the host in `hosts.json` (`loadHosts` checks it as the commands do: an absolute path and a set name), never a path from the screen, the host or a text. Without one the answer is `no-folder`, with the command that sets it (`forge project --host <host>`); a folder that is missing, not a folder or a link is `folder-missing` (`why`: `absent`, `not-a-folder`, `link`); a host that cannot compare (no `briefs.protocol`) is `host-outdated`. None is an error.
- **How it reads.** The folder is listed by the engine itself, with no `git` and no program. Every entry is `lstat`ed: a link, or anything that is not a regular file, is **neither followed, nor hashed, nor opened** (the entry says `problem: "not-a-file"`); `.git` and `.forge` are left out; the bounds of a push (5 000 files, 25 MiB a file, 200 MiB the set) are checked **before** any file is hashed, and a folder past one answers `too-big` with the bound. A file is opened (for the beginning of its main text, 64 KiB, to find a title) only without following a link and after `fstat` says regular. `.gitignore` rules are not read: if `forge briefs push` would not send what the list shows, the push says so.
- **How it compares.** With `standings` and the record of the last push, the command's own rule: an entry is `new` (the host has no such brief), `modified` (changed here, the host at the version this machine saw), `behind` (the host holds a version this machine has not seen, or both sides changed, or this machine has no record: a push would be refused; `why`: `host-newer`, `both`, `no-record`), or `current` (only counted). A `modified` entry carries `retains`: the unfinished tickets that cite it (null when the host's tickets could not be read, never an empty list then).
- **Texts.** Names, titles and ticket titles leave through `cleanLine` (control and invisible characters removed, bidirectional marks included, bounded to 120 characters): the title of a brief is its first `# ` line, else its name.

| Engine action | Payload | Reply in `data` | Reads |
|---|---|---|---|
| `briefs.local` | `{ host }` | `{ host, status, folder?, set?, entries?, current? }` | the folder of `hosts.json`, `briefs.versions`, `tickets.list` |
| `briefs.deposited` | `{ host }` | `{ host, entries: [{ key, set, name, kind, files, title, version, modified?, tickets, summary }], sets, failed, unread, versions }` | `briefs.list`, `brief.read`, `briefs.versions`, `tickets.list` |
| `briefs.search` | `{ host, text }` | `{ text, local, deposited, counts: { all, toSend, awaits, running, done, none } }` | what the page last read (read first when nothing was) |
| `briefs.diff` | `{ host, brief }` | `{ host, set, brief, files: [{ path, side, kind, hunks?, added?, removed? }], more }` | the folder, `briefs.versions`, `brief.read` |

The page « Briefs » (above) reads `briefs.local` when it opens, after a deposit and on « Relire le poste », `briefs.deposited` every 6 s, `briefs.search` for a typed text and `briefs.diff` for « Voir ce qui change »; only « Déposer la sélection » (one call per ticked brief) and the « Envoyer » of a line (one call for that brief) send, with `briefs.push` and `brief`.

`briefs.push` takes an optional `brief` (one entry of the root of the host's briefs folder, checked as in `briefs.remove`): it runs `forge briefs push --brief <brief> --host <host>`, with no folder and no set, which are the host's in `hosts.json` (`folder` or `name` given with it are refused). The result is the exit code: done; refused with the command's reason when it can be read; `brief_stale`; or an unknown outcome, which is settled by reading `briefs.versions` back and comparing the files with this machine's. Without `brief` the action is what it was. `briefs.tickets` also gives, for each ticket, what the rule of « À vous » reads (`ticketStage`, `ticketState`, `stateReason`, `waits`, `problems` as a count, `phase`, `missionStage`), and the texts of `briefs.file`, `briefs.tickets`, `briefs.entries`, `briefs.versions` and `briefs.remove` are cleaned.

What a brief became (`shared/src/console-engine/brief-summary.ts`): one category, in this order, `awaits` (a ticket that the rule of « À vous » says is the human's, the T-192 fallback included), `running` (a ticket not finished), `done` (at least one, all finished or cancelled), `none`; with the count by stage. A ticket whose place is not known is counted `unknown`: it never makes a brief `done` and never reads as « nothing waits ». The date of a deposited brief is the most recent `modified` of its files when the host gives it (capability `briefs.dates`); otherwise it is absent and the page sorts by the last ticket's number. « Voir ce qui change » compares this machine's text with the host's **current** text (the host keeps no older one): lines compared by the engine, 1 MiB a file, 20 000 lines; a file that is not UTF-8 text is named, not shown; a bound passed is said (`kind`), never cut in silence.

The search is Fuse.js, in `console/engine/briefs-search.ts` beside the page « Tickets »'s, over three closed fields (name, title, numbers and titles of the tickets), the text typed a plain pattern. Rules (T-253), in order: a ticket number typed puts the briefs of that ticket first; the **exact name** of a brief (case, accents, `-` `_` space, `.md` and a trailing folder bar ignored) gives only the briefs bearing it (this machine's entry and the deposited one); otherwise the words that weigh (not `.md`, not a word of one or two letters; none left, nothing found) are looked for **as they are** in the name and the title first (a plain text comparison, `-` `_` and space the same separator), then by fuzzy match where **every** word must look like the brief (typos still tolerated). The entries of this machine follow the same rule, and the counts say what was kept. The pages « Tickets » and « Carnet » already put an exact title first and keep their ranking by words held.


### The engine reads a deposited brief (T-197)

The page of a deposited brief of the new console is served by three more actions. They add no verb to the protocol and no operation to the connector; the one field they rely on is the optional `image` of `brief.read` (capability `briefs.images`, `docs/reading.md`).

| Engine action | Payload | Reply in `data` | Reads |
|---|---|---|---|
| `briefs.page` | `{ host, set, entry }` | `{ host, set, entry, kind, title, files: [{ path, shown, bytes, kind }], main, version, modified?, summary, tickets, unread, unreadTickets, options, next, waiting, versions, local?, removable, support }` | `brief.read` (the set and the main text), `tickets.list`, `ticket.read` of each ticket of the entry (at most 40, four at a time), `briefs.versions`, `briefs.list`, the folder of `hosts.json` |
| `briefs.pageFile` | `{ host, set, entry, path }` | `{ host, set, path, shown, bytes, kind: "text", text }`, or `kind: "image", image, format, width, height`, or `kind: "other", why` | `brief.read` of one file |
| `tickets.prepare` | `{ host, issueKey }` | `{ host, ticket, already, phase, pilot, readBack? }`, and the host's `warnings` | `ticket.read`, then `ticket.prepare` |

- **Names.** `entry` is a name of the root of the set, never a path (no `/`, no `..`, nothing under `.forge`: the rule of `briefs.remove`); `path` is that name or a path inside it. Anything else is refused before the host is asked.
- **Texts.** A brief's title and file names, and a ticket's title, leave through `cleanLine`; a file's text through `cleanText` (control, invisible and bidirectional characters removed), **whole**: the host gives a text up to 1 MiB, and gives none past it. When the host gives no text the answer names the file and its weight and says why (`not-text`, `too-big`, `image-refused`).
- **Images.** The host sends the image as base64 (`briefs.images`). The engine **checks it again**: strict base64, at most 1 MiB, the weight the host announced, a PNG or JPEG **by its content, not its name**, of the announced format and dimensions, at most 4096 px a side (`shared/src/container-api/image-header.ts`, the same function as the host's). Nothing is decoded or resized. It is kept in `<app folder>/briefs/<host>/`, under a name that is a hash of its content and an extension taken from its format, never the file name of the brief, in the bounds of the QA's captures (48 files, 32 MiB, the oldest first); the screen gets a path under the app's folder, or `null`. An image the engine refuses is a file « of another kind » (name and weight). A host that does not announce `briefs.images` gives no image, and `support.images` says so.
- **What the page says of each ticket** comes from the shared rules (`shared/src/console-engine/brief-page.ts`, which the screen applies too): `options` (the three options of the tickets that can still take one: `todo` or `spec`, not launched; all, some, none, nothing left to tick, or not known), `next` (the lowest number at the stage « demande » that the host offers to prepare; `waiting` while a ticket of the brief has a preparation at `interview` or `spec-writing`, whoever opened it; `none` otherwise), `versions` (the versions the tickets come from when they differ from the current one, with their open brief change; the version of a link comes from `ticket.read`'s `briefs`, and is `null` when the host gives none: never guessed). The options are **those of the tickets**: the host keeps a brief's options only until its tickets are created and has no verb that reads them.
- **`tickets.prepare`** reads the ticket first and sends `ticket.prepare` only when its `actions` still offer it; otherwise it sends nothing and answers `stale`. The host's answer is given as it says it (`already`, `phase`, `pilot`, warnings). An answer that does not come is read back: the preparation is there (`readBack`), or the outcome stays unknown, and the verb is never sent twice.
- **Removing.** `briefs.sets` gives `removable` from the `actions` of `briefs.list` (absent from a host that sends none: never read as « not offered »); `briefs.remove` keeps the host's own sentence when it refuses.
- **Critical files:** `console/engine/briefs-page.ts` and `src/services/briefs/image-cache.ts` (`workstation/README.md`); `tests/console-briefs-page-file.test.ts` holds the frontier. The test console serves these actions from `sample/briefs-page.ts` (a folder of five files with an image, tickets of several stages, a brief modified on this machine); « Ouvrir la préparation » stays refused there.
### The page « Pilote » in the new console (T-200)

The menu's « Pilote » opens a page of the new console (`screen-next/pilot/`, `shell/pilot-page.ts`, `store/pilot-page-store.ts`); it no longer leads to the old
console. The page is the one shown at start when the shared key `next.page` is `pilot`. Nothing is added to the host, the connector or the protocol.

- **What it reads.** The host's word on the session, from `pilot.messages` (`none`, `idle`, `working`, `done`, `blocked`, `exited`, `lost`, `unknown`),
  read by the screen every 5 s while the page is shown (the Pilot panel's reading, on top of the 30 s one); the live state of Herdr's `terminals()` (`state`: live or finished) and `agents()` (`status`: working,
  blocked, done, idle), which the screen sees without any subscription (`events.subscribe` is not used: the engine holds no connection to Herdr Core); the
  control's line of `team.list` (`pilotStale`, `pilotRestart`), read every 6 s while the page is shown; and the project's list of tickets already read for
  « À vous ». The model that combines them is pure (`pilot/page-model.ts`) and tested as a state machine.
- **The state.** The host alone says whether a session exists: `none`, `lost` and `exited` are « aucune session ». When one exists, a live terminal sharpens
  the word (its agent working or blocked: « travaille », « bloqué »); a terminal Herdr lists as finished is no session. A word of a newer host is shown as
  « état inconnu », never guessed.
- **The header** has a dot and one line: « libre », « travaille », « bloqué », « aucune session ». For « travaille » the line names the ticket the host marks as
  worked on, else the ticket in front of the queue, with what it awaits (questions, spec or split), when the list says it. The button is « Nouvelle session », or
  « Démarrer le Pilote » when no session runs. The header, the body and the column hold their place with grey shapes until their reading arrives.
- **The banner** (a session that follows old instructions: `pilotStale` or a restart owed in `pilotRestart.pending`) says so and carries « Relancer
  maintenant ». It is up only for a session that exists.
- **The queue (« Sa file »)** is read in the host's list of tickets (the one the frame reads, without `all`; no verb of its own): the lines whose
  `pilot.queued` is true, in the order of `pilot.rank` (computed by the orchestrator, never recomputed here). A finished, cancelled or paused ticket carries no
  `queued`, so it is not in it; it is read with no session running. A line shows its number in the queue, the ticket's key, its title (an agent's text, cleaned
  by the engine, drawn as plain text and cut to 80 characters), what the ticket awaits of the Pilot (`pilot.on`: questions, spec or split, in words) and since
  when (`pilot.since`, as « depuis 3 h »); a line opens the ticket's page of the new console. A list none of whose lines carries `pilot` (a host that does not
  give it) says the queue is not available; the rest of the page goes on. There is no « Brief changé » line: the queue holds tickets only.
- **« Session » (the column).** Each line is left out when the host does not give it, never made up. *Since when*: `pilotRestart.last` of the control's line of
  `team.list`, the host's **last fresh start** (written once the new session started); a resumed session or a restart after a failure does not move it, which
  the line says. *The tool*: `agents.read` → `running["agent-control"]` (`running` is keyed by container; the control's key is `agent-control`), shown as Claude
  Code, Codex or OpenCode; read with `models: false`, every 6 s with the control's line. *Instructions*: « à jour », or « anciennes : à relancer » when
  `pilotStale` or `pilotRestart.pending` says so. With no session, the column says nothing of one. There is no « Raccourcis » block and no « Forge » line.
- **Under 1200 px** (`sideBeside` false) the column is not beside the body: a button « File et session » in the header opens it over the page, at its right,
  and « Fermer » closes it (the body keeps its whole width underneath). Its open state is kept in memory by the page's store and is closed when the page is left.
- **The terminal's address.** The terminal named `agent` of the machine `<host>-control` that Herdr lists as live (`pilot/terminal-address.ts`). The name of
  the machine comes from the host's alias alone, the same rule as the engine's `machineName`, so no mission is read to find it; the old console's
  `pilotAddress` is in its own folder and is not imported.
- **The terminal's window.** The body of the page is the Pilot's real terminal, shown in a **window over the page** (the pattern of « Livrer… »: a column made of
  the `console-bar` mod, with « Revenir à la console », above a block `{ terminal: address }`; `shell/pilot-window.ts`). The page launches nothing and composes no
  command: it reads the address in `terminals()` and opens the window. The window is placed on the body, leaving the page's header, the banner and the column
  visible (`pilot/terminal-window.ts`: the shell's widths and the window's size; under 360 px of room, or with no size known, it falls back to the delivery's 0.8 × 0.8,
  centred). It opens **once for each live terminal when the page is shown**, and again by **« Ouvrir le terminal »** in the body (which is what is seen when the
  window is closed); it closes when the page is left (the terminal keeps running). Herdr does not say that a window was closed by hand, so the page does not guess:
  it never reopens one by itself for the same terminal. The window is not in the layout: it does not follow a resize, and a banner that appears after it opened is
  under it until it is opened again. **The keyboard**: it goes to the terminal while the window is open; « Revenir à la console » in the window's bar closes it, and a click
  outside it gives the keyboard back to the console. No shortcut is promised: none exists. **Not seen**: the window needs a click, `shot.sh` does not reach it; that it
  shows the real session, that one types in it, and where it sits on 1440 and 960 px are to be checked on a real app. The terminal as a block of the layout is T-201.
- **The gestures of the session** are the engine's action `agents.restartPilot {host, cut?}`, on the human's channel, sent only on a click; no verb, no capacity.
  **« Nouvelle session »** (and **« Relancer maintenant »** of the banner, the same gesture): while the Pilot works or is blocked the header says what would be cut
  (« Couper le tour en cours et la conversation du Pilote ? », the lines waiting for the Pilot are kept) and asks with « Oui, nouvelle session » / « Non »; a no sends nothing.
  Otherwise it goes at once; if the host finds the Pilot working after all, it answers `working: true` without cutting and the screen asks, then sends again with `cut`.
  **« Démarrer le Pilote »** (no session runs) is the same action without `cut`: with no session the host starts one (`pilot.start {fresh: true}` finds nothing to
  cut), so no action of its own was added. While a gesture is under way the button reads « En cours… »; a refusal of the host is told in the header's line.
  When the session is up, the window opens on its terminal.
- **The Pilot panel's « Terminal »** (on a ticket's page and on « Tickets ») now opens this page instead of the old console.
  Still leading to the old console: the Pilot box and the gesture « old-pilot » of « À vous » (T-204).

#### The page « Pilote » in blocks: the parts of the module and the tree (T-201.1)
The terminal as a block of the layout starts here, as logic only; the next section (T-201.2) applies the tree.
- **The `part` prop.** The module `console-next` reads `part` from its props: `page` (the default, and anything that is not a known part) draws everything, as before;
  `menu` (the rail and the project's menu), `head` (the page's header and its banner) and `column` (« Sa file » and « Session ») draw one block of the page « Pilote » in blocks.
  Only the copy that draws the page (`page`) has stores, starts the engine and clears `next.openOld`; a part has none of them and redraws at each beat.
- **What the parts share.** The page's copy writes a closed snapshot under `next.pilotPart` (the host, the widths, the rail's and the menu's models, the page's model, the session's
  column, the gestures' state) while the page « Pilote » is the one shown, and `null` otherwise; a part reads it, **bounds the titles again** and draws it as plain text. A value that
  is not of the form, or no value, makes a part draw **nothing**, never an error. A click in a part is written under `next.pilotIntent` as a closed word (`menu`, `host`, `ticket`,
  `toggle-column`, `session`, `restart`, `cut-yes`, `cut-no`, `open-terminal`) with, at most, a menu key, a host alias or a ticket key; the page's copy applies each once, through the
  stores and handlers the page itself uses, and ignores a key it does not offer. An intent left by an earlier run is not played. Both keys are in `shared-keys.ts`, under `next.`.
- **The tree** (`pilot/page-layout.ts`, `pilotPageLayout`) is a pure function of the terminal's address (`pilotTerminalAddress`, from Herdr's `terminals()`), the engine's folder
  and the width: a row of the menu block and a column (the head block, then a row of the terminal block `{ terminal: <address> }` and, wide, the column block). **No address, no tree.**
  The ids are fixed, so the copies keep their state when the tree is set again; there is one terminal block; no field comes from a host's, a ticket's or an agent's text.
  From 1200 px the column is a block beside the terminal (`column: "block"`); under it (960 px included) the tree has no column block, the terminal keeps the whole width and the
  column goes over it as a window opened by a button (`column: "window"`), as on the page as it is now. The head is taller by the banner's height while the banner is up, and by a
  fixed line that says how the keyboard comes back (T-201.2).
- **Not seen**: that Herdr App accepts the tree (`layout.set`, and whether this layout counts as a personal one), that the parts redraw from the snapshot, and the clicks; `check:module`
  loads the module once and `shot.sh` does not click.

#### The page « Pilote » in blocks: passing to the layout, coming back, and the fallback (T-201.2)
The page's copy brings the layout to the blocks **at run time, from the module** (`run("layout.set", …)` and `run("layout.select", …)`, as the old console does); `install.ts`
(the layout written at installation, a critical file) is **not touched**. Nothing is added to the host, the protocol or the connector: no verb, no capability.
- **One tree, a stack of two.** The tree set is the installed one plus a stack: the page's block (same id and props as installed, so its copy keeps everything: the open ticket,
  the page, the search, the host, the `next.*` keys) and the Pilot's blocks above. The theme is the installed one (`graphite`). Going in is a `layout.set` the first time, then a
  `layout.select` of the Pilot's child; coming out is a `layout.select` of the page's child, **without losing anything**. A new `layout.set` is made only when the tree changes (another
  address after a restart, the banner, another band of width). The machine is `pilot/layout-mode.ts` (pure, tested); `shell/pilot-layout.ts` runs its actions. Its beat is one second:
  a click in a part is applied, and the layout follows, within about a second.
- **The way out is the page's.** A click of a part that leaves the Pilot's page (another menu entry, a ticket of its column) selects the page's child at once, from the part's own copy, and the page's copy applies the click at its next beat; any other way out puts the page back at that beat; the page's copy keeps running under the
  blocks, and it is the one that applies the parts' clicks. The way out to the old console (« Ouvrir dans l'ancienne console », the host button of the rail) stays.
- **The fallback is the window of T-200, never removed.** When there is no address for the terminal, or when `layout.set` is refused (it throws), the page keeps the terminal in its
  window over the page and says so (« Herdr n'a pas accepté de poser le terminal dans la page… » under the terminal's place when it was refused). A refusal is not tried again at every
  beat; it is forgotten when the page is left, so the next visit tries again (a tree that changes meanwhile, by a banner or another band of width, is tried again at once). If the block is up and the terminal is gone, the page is put back. No state leaves the screen without
  a menu: both children of the stack carry one.
- **A `layout.set` or `layout.switch` closes Herdr's windows**: the page forgets the terminal's window when it sets the tree, and never opens that window while a tree is about to be set.
- **Narrow (under 1200 px, 960 px included)**: the tree has no column block, so the terminal keeps the whole width; « File et session » in the head opens the column as a window at the
  right of the body (the same part, `column`), as on T-200's page.
- **The keyboard.** The page says it as a line under the head: click outside the terminal (the menu, that line) to give the keyboard back to the console. This follows Herdr's types (a click on a terminal block of the layout focuses it) and is **not seen**. For the fallback window, « Revenir à la console » in its bar closes it
  (the terminal goes on), as before.
- **An assumption that is not seen**: the page's copy keeps running (its timers, its stores) while the Pilot's child of the stack is the one shown; the way out and the clicks of the parts rely on it. A click of a part that leaves the page selects the page's child by itself, but the rest of the click is applied by the page's copy.
- **Not seen, to validate by hand on a real Herdr App** (the repository has neither Herdr App nor a tool that clicks; `check:module` loads the module once and `shot.sh` does not click):
  typing in the terminal in its block; changing page and coming back without losing anything (the open ticket, the search, the host); giving the keyboard back to the console; 960 px
  (the column over the terminal); the fallback when the layout is refused; the way out to the old console; and whether Herdr accepts `layout.set` for this layout.

### The page « Projet » in the new console (T-205.3)

The menu's « Projet » opens a page of the new console, in reading (`screen-next/project/`, `store/project-store.ts`, `shell/project-*.ts`). The page the old console had under that name is no longer
the entry's target; « Revue »'s « no clone set » link now opens this page too. Three sections, in this order and at every width (at 960 px the same page, narrower; nothing is folded
away): **Exécuteurs**, **Les tickets**, **Dépôts**. Each line says what is in place and has its gesture at its right; a gesture that ends with « › » opens
`forge project` in a terminal (the one kind of terminal this page opens: `forge project --host <alias>`, the engine's argv checked again by `terminal-argv.ts` and the store, see `host.size`
`command`), a gesture without it acts on the page. A button at the head of the page opens the same terminal. **Three settings are changed here** (T-206.3), each with its own field or question, and
everything else stays at the terminal (below).

- **Exécuteurs**: the size (count, container or VM, memory, CPUs, disk, the control's memory), the machine (and what is kept for the system), the network exit (strict mode and **the number**
  of exceptions, never the list), the added packages, and the **preparation**: the version played (the first seven characters of the script's fingerprint), on how many of the present
  executors (`prepare.state`), those that failed or are to be redone, a rebuild under way, and whether the `.runtime/prepare/` folder of the clone on this machine is the same version.
  **« Voir la sortie »** opens, under the card, the output of one executor at a time (the failed one first, a row of names to choose another; `prepare.output`): the last 200 lines, in a box
  of fixed height. Opening it moves only what is below. When the clone's `.runtime/prepare/` is not the version the host keeps, **« Envoyer une version »** asks first (see below).
- **Les tickets**: the connector (Markdown files, a Studio with its address, organisation and backlog, or the host's adapter), where the briefs come from (the host's folder, or the Studio's
  synchronised one), the prefix of the numbers (or « donnés par le Studio »), the identity of the commits (the host's, or the configured one).
- **Dépôts**: one card per repository: the host's access (deployment key, read only, or none: orange), the mode, the base, the clone on this machine (`host.size` `clone`: the path
  `hosts.json` holds, the home folder as `~`; « aucun » in orange), the CI of forge (its command; « aucune » when the host announces its settings and the repository has none), and « Autres
  réglages » (the CI's delay, Git LFS, the specs folder). The head says whether the host can read it. **From four repositories** each one is a line (name, base, a pill for each thing it
  lacks) that « Déplier » opens; what is open stays open across a refresh.
- **Changing a setting here (T-206.3).** What is open and what is typed is kept apart from what the engine read (`store/project-edits-store.ts`): a refresh never closes it nor puts the text back, and
  everything that opens (the field, the picker, a question) pushes the lower part of the page, never the upper part.
  - **The clone on this machine**: « Choisir un dossier » opens a picker under the row. It lists **one folder at a time** (`folders.list`, from the home folder; « Ouvrir » goes into a folder, « Dossier
    parent » back up). Each folder says what it is to the repository: a **clone of it** (its origin is this repository, and it is the main working tree), **another working tree** of it, **another
    repository**, **not a git repository**. The text says « Seul un clone de <repository> peut être choisi » and « Choisir ce dossier » is on for a clone only; the engine checks the folder again
    (`clone.choose`) and refuses anything else, whatever the screen offered. It then writes `clones` of `hosts.json`, as `forge project` does.
  - **The CI command**: « Modifier » turns the line into a field with « Enregistrer » and « Annuler ». Enregistrer sends the engine's `ci.write` (the host's verb `project.ci-write`) with the value read when the
    field opened (`from`): the host refuses if the CI changed since (someone ran `forge project`), if the command is out of bounds (one line, 1000 bytes) or if the repository is not the project's.
    A refusal is said in one sentence and **what is typed stays**. An empty field removes the CI. The delay is kept as it was. A host that does not announce `project.ci-write` (`host.size` has no `ciWrite`) gets no
    field: the line keeps its « Modifier › » that opens the terminal.
  - **« Envoyer une version »** (the preparation row, when the clone's folder is not the host's version): the page asks the engine what would go (`prepare.send` without `confirm`: the folder, the version, the
    number of files) and says it, with that **the executors will be redone, one by one, when they are free** and the script will run on them. **Annuler** sends nothing; **Envoyer** sends the version that was shown,
    and the engine reads the folder again and refuses if it is no longer that one. The answer (or the refusal) is said under the question.
  - **« Retirer »** asks first: **Non** does nothing; **Oui** opens the terminal (`forge project`), where the removal is made.
  - **What stays at the terminal, and why.** The **deployment key** (« Créer une clé » opens the terminal; no key, public or private, goes through the page, and `project.read` does not carry the public half on purpose;
    whether the App will replace the key is not decided), **adding and removing a repository**, the **mode**, the **base** and the **Studio** (connect, change, disconnect): each needs the dialogue of
    `forge project`, which checks the whole configuration. The only verb the page adds is the CI's.
- **What is left out, and why.** A host that does not announce `project.settings` gives none of the settings: the network exit, the briefs, the prefix, the identity, the CI line and « Autres
  réglages » are left out and the page says so in one line (never a value made up; a Studio the project is connected to is still shown, `project.read` says it). Three things have no
  source and are never shown: the CI's last result, the Studio's synchronisation state and the date a script was sent. No secret reaches the page: no key, no Studio token, no list of exceptions.
- **Reading.** The page reads `host.size`, `prepare.state` and `team.list` every 6 seconds while it is shown; a failed read keeps the page before, marked old, and a page being read has grey shapes
  where its lines will be. The texts (a name, an identity, a folder, a command, an output) are cleaned and cut again by the page (`project/clean.ts`) and drawn as text.

### The page « Carnet » in the new console (T-212)

The menu's « Carnet » opens its page **here**, no longer the old console's (which keeps its own page). It reads `notebook.read` when it opens and every 30 s while it is shown, like the menu's count, and
draws what it received (`screen-next/notebook/` for the model, `store/notebook-store.ts`, `shell/notebook-*.ts` for the drawing); the screen calls no program, no network and no file.

- **Header.** « 26 sujets ouverts · 4 observations pas encore consolidées · dernière consolidation il y a 3 j ». The host gives no date of the last consolidation: the page takes the **latest date among the subjects
  and the set-aside observations it received** (the date of the last write, which is the consolidation's); it is exact while the subjects are not cut (200 at most). At the right, **Consolider maintenant**
  (`notebook.consolidate`): active while an observation waits and nothing runs, off (same place, same width) when none waits or one runs, and the request under way keeps the button's place (« Demande… »).
  A refusal of the host is one line under the filters; « déjà demandée » is said too. The menu's count stays the observations that wait.
- **Four tabs with their count**: « Sujets » (open ones), « En attente » (not yet in a subject), « Observations » (all), « Mises de côté » (with the reason, and the ticket or brief that covers a `covered` one; only a ticket
  of the expected form opens). A count has a place of its own: it arriving moves nothing. Counts and filters act on **what the page received** (the search over the whole notebook is the engine's, below).
- **Rows.** A subject: importance (haute, moyenne, basse; « urgent » for an urgent one), title, kind, number of files, « vu n fois », date. An observation: urgency, title, kind, files, ticket, who noted it, date.
  Sort of the subjects: urgent first, then importance, then how many times seen, then the most recent; two others (« vu le plus souvent », « le plus récent »). Filters: kind (an unknown kind is shown as it is) and importance.
  Each of the three controls is a button that goes to the next choice; one that does not apply to the tab is off and keeps its place.
- **A subject opens under its line** (a second click closes it): its text, who wrote it and when, its observations (the first three, then « tout afficher »), its files, the tickets it comes from. A ticket number of the expected form opens
  that ticket's page; nothing else is a link. « Retenir pour un brief » and « Écarter » have their place, **off**, with the sentence that says they arrive with the brief « du carnet au brief »: they do nothing.
- **The band** under the tabs is drawn only when it has something to say (no empty place under the filters; the line above the rows follows the same rule, kept while « Charger la suite » is offered): a consolidation running (« Voir l'équipe » opens the page « Équipe »), blocked while an observation waits (instruction too large, notebook too large, no repository),
  requested (it waits for a free executor), or stopped after failures (it no longer starts alone). « Réessayer » is the same gesture as « Consolider maintenant ».
- **Widths.** 1440 and 960 px: under 1200 px the date leaves the row and the open subject is one column (the files and tickets under the observations). While the notebook is read, tabs and filters are there and grey rows hold the places.
- **An old host** (no `notebook.read`) is told in one line; one that does not announce `notebook.read-page` shows the first 100 observations, and the page says so.
- **The search of the notebook** (`notebook.search`, T-213) is **the engine's**, like the tickets' one (`issues.search`): Fuse.js with the same settings and bounds, in `console/engine/notebook-search.ts`, over a closed list of fields (the title,
  the text and the files of the subjects and of the observations, the ticket an observation comes from). The text typed is data: normalized, control characters turned into spaces, 80 characters at most, never a pattern, a path or a
  command; empty gives an empty answer, a value that is not a string « Recherche invalide ». The answer gives the lines found of each tab, best first, and **the count of each tab**; `kind` and `importance` filter the lines and
  never the counts. A ticket number typed (« T-75 ») puts its lines first. **No verb of the host and no capability is added**: at the first non-empty search the engine asks `notebook.read` for the next pages
  (offset and size of T-212, `notebook.read-page`) until nothing is missing, **at most 2 000 observations and 25 pages**, keeps what it read for a minute (a search typed key by key reads once), and says in `read`
  how many observations it ran on and how many the host holds that it did not give; a host that does not page is searched on its first page (`canPage: false`). Subjects and set-aside lines are those `notebook.read` gives (200 and 500 at most).
- **The search on the page** (T-213.2): a field above the filters (« Effacer » beside it, off while nothing is typed), one line of fixed height under them. Keys are grouped (the request leaves after 150 ms of silence, the text bounded to 80 characters, an answer that comes after a newer request is dropped); the text goes to the engine's `notebook.search` and nowhere else. With a text, the tabs' numbers and lines are the engine's answer (the lines in its order, observations past the page's first page included: the answer carries those it names, 200 at most), the filters of kind and importance act on the lines and never on the numbers, and the line says « n sur N pour « texte » »; when the search ran on a part (a host that does not page, or a bound reached) it says so. A failed search is one line under the controls and the page stays. Without a text, the tab « Observations » says « n sur N » and carries **Charger la suite**, which asks `notebook.read` for the next page at the offset of what the page holds (the verb of T-212: nothing new for the host); a host without `notebook.read-page` has no such gesture.
- **To look at it**: `sh workstation/console/shot.sh console next-notebook` (the sample notebook of the sample engine; a subject opened and the other tabs need a click).

### The page « Hôtes » in the new console (T-210.3)

The rail's « Hôtes » button (and the one of the page « Pilote ») opens this page; the project's menu stays, with no entry lit. It only reads, and opens the terminal for what it cannot do itself.

- **One card per host**, in the rail's order: its name, its kind (a remote VM and its SSH alias, or a Lima VM on this machine), a pastille (answers, does not answer, connection closed) and, for a host installed from this machine, « Supprimer › ».
  Rows, each with its gesture at the right and absent when it has nothing to say: *Installé* (from this machine, or from another one and attached here: this machine then can neither update nor install it), *Version* (the host's commit, its
  lag in commits behind this machine's forge, the date of the last update; « Mettre à jour › »), *Laissé par la mise à jour* and *À refaire* (from `last-update.json`, which `forge update` writes on this machine; « Voir la sortie » shows
  the output in the page, « Installer › »), *Connexion* (open, or refused with what to do, as text), *Projet* (the summary the console last read; « Ouvrir la page Projet »), *Dossier des briefs*. A host that does not answer keeps its card: an *État* row
  (« la VM est arrêtée », with `limactl start <name>` as text to copy, or « hôte injoignable ») and when it was last seen; the other rows are what the console had read, drawn quiet, and the lag is left to when it answers. An attached host has no
  « Mettre à jour » and no « Installer », and its two « update » rows say « inconnu sur ce poste », never « nothing ». The gestures that act in the page are below. There is no « Démarrer »: no `forge` command starts a stopped Lima VM.
- **The gestures that act in the page** (T-211.2; each goes through one action of the engine, the screen calls no program and reads no file):
  - **« Rouvrir »** on the *Connexion* row (`host.reconnect`): a full-colour button when the connection is closed, a plain link when it is open. One click makes exactly one request for a signature; a second click while it is out adds none (the button keeps its place and says « Demande en cours… »). If the connection stays closed, the refusal stays in the note under the row, with what to do (unlock the key manager, click again). Nothing asks again by itself: the page keeps what it had read while the connection is closed.
  - **« Choisir un dossier »** on the *Dossier des briefs* row (`briefs-folder.list`, then `briefs-folder.choose`): a picker in the card, one folder at a time from the home folder, each folder with the number of briefs it carries or Markdown files. « Choisir ce dossier » writes the briefs folder of that host in this machine's inventory (the engine checks the path again); « Fermer » changes nothing.
  - **« Détacher »** in the head of an *attached* host, never of a Lima VM and never beside « Supprimer » (a host installed from this machine carries « Supprimer › », which stays in the terminal with its refusals). A click opens a question in the card: what goes (the SSH alias, the pinned key, the Herdr machines) and what stays (the host, its tickets and work, the clones, the briefs folder). « Annuler » does nothing and runs nothing; « Détacher » calls `hosts.detach`, and the list of hosts is the one the engine answers.
  - **« Recharger »** is not on the *Console* row of « Ce poste »: Herdr App has no command that reloads a module (`herdr-app commands`: `app.restart` restarts the whole application, and the old console's « Relancer la console » runs `install.ts --reload` as a program, which this screen may not do). The row stays as it was.
- **« Ce poste »**: the folder `forge` runs from, its version, whether it is up to date with `origin/main` (from the last fetch, no network), whether its dependencies are installed, and the version of the assembled screen (« inconnue » while nothing stamps it).
- **With no host** (the first launch) the console opens this page with no menu: a sentence and « Installer un hôte neuf › » / « Attacher un hôte déjà installé › » (also the two entries of « Ajouter un hôte »).
- **The terminal gestures** are five more closed kinds of `ticket/terminal-argv.ts`: `forge update --host <alias>`, `forge install --host <alias>`, `forge remove --host <alias>`, `forge attach` and `forge install` (the last two name no host). The engine writes each
  argv (`hosts.state`, `commands` of a card and of the state), the screen checks it again against its exact shape and the host against the strict alias pattern, and a second click on a command already open shows its terminal again.
  Attaching confirms the host's fingerprint in the terminal, never on the page.
- **The host's alerts** (T-225.3). Under the host they are about, first on its card, one row « Alerte » per alert (memory, disk, a pause that lasts, and « not read for N minutes » when the host's monitoring does not answer), drawn as text, never interpreted. A host with no alert shows no row. Nowhere else: not in the gestures' message band, not on the ticket pages. The engine carries them on the project of the list (`alerts`, cleaned and bounded: 20 lines of 300 characters), from the `status` it reads for that list anyway; the page adds no reading, and the lines come from a host that announces `status.host-alerts` (an older host shows none here). They are as fresh as the list's reading (every 6 seconds, one `status` per host) and at most 30 seconds old for the old console's notes.
- **Reading.** One `hosts.state` read serves every card (every 6 seconds while the page is shown, and while there is no host); it names the hosts that do not answer, never those whose connection is closed, so a refused connection leads to no request. The page opens no connection.

### The target left for the old console

Before it switches to the old console, the new one may write the shared key `next.openOld`: **a page** (`{host, page}`: `pilot`, `issues`,
`team`, `notebook`, `briefs`, `project`) **or a ticket** (`{host, ticket}`: a key `T-<n>`), `host` being the alias the new console shows (the
same form everywhere: `[A-Za-z0-9._-]{1,64}`), never a text of an agent. With no host to show, the new console writes nothing and the old one
opens as it was. The old console reads the key in the tick of its page and **erases it as it judges it**: a value off the list, or a stale one
(the old form without a host included), is ignored (and erased). If the host is one of those it offers, it **chooses that host first**, then
opens the page or the ticket there, so the page and the ticket are of the host the new console showed. Until its inventory is fresh, the target
waits in the key (for 30 seconds at most, after which the host counts as not offered). If the host is **not offered**, it opens nothing of
another host and says so in one line on its page (« L'hôte demandé n'est plus proposé : <alias> »; only the validated alias enters the
text) until the operator's next gesture. The new console clears the key when it starts, so a switch that did not happen leaves nothing for a
later one. These are the **two only changes of the old console** (`screen/main.ts`): an entry « Nouvelle console » in its tools line (it
runs `layout.switch` to `console-next`), and the reading of this key (`nextTargetGesture`, `takeNextTarget`, with the one-line notice field
`targetNotice`).

## Settings and hosts

The engine reads `~/.config/agent-forge/console/settings.json` on your
machine. All settings are optional. Set `FORGE_CONSOLE_HOME` to use another
directory for both settings and observations. For a host named
`forge-local`, this example uses the display name `Workshop`.

```json
{
  "runtimeHost": "forge-local",
  "hosts": [{ "host": "forge-local", "name": "Workshop" }],
  "forge": "/opt/agent-forge/cli/forge",
  "autoPreview": true
}
```

- `forge` names the executable for `briefs.push`, `sync.run` and the delivery commands
  the screen starts in a terminal (`fetch`, `ship`, `preview`). It defaults to
  `cli/forge` in this checkout. Everything else goes to the host through the
  protocol (below), not through this executable.
- `autoPreview` (a product owner's setting, [the preview](preview.md)): when the
  console opens, the preview of the project's base branch starts (`Lancer main`);
  when a ticket reaches Validation, its **Voir** starts. It never pauses an
  executor: a preview that lacks memory is refused, with the numbers. While
  another preview runs on the same host, the console asks before ending it
  (« Une preview tourne déjà… L'arrêter et lancer… ? »): a yes replaces it, a no
  starts nothing. One preview runs at a time per host (the host's lock), so the
  project page's header shows a chip (« Aperçu en cours : T-24 », or `main`)
  next to `Lancer main` while one lives — a click reopens its terminal, and
  « Arrêter » asks (« Arrêter l'aperçu de T-24 ? ») before ending it: a yes
  ends the terminal and waits for its process, a no ends nothing. Only the
  previews this console started are known to the chip.
- `hosts` gives each project a display name in the sidebar. The alias is the
  default name. Select a project to see its issues and missions. A ticket
  belongs to its host, even when another host uses the same ticket ID.
- The projects are the hosts of this checkout's `hosts.json` (the one
  `forge install` writes, under `XDG_CONFIG_HOME` or `FORGE_HOME`, as `cli/forge`
  reads it). Project discovery, and an action that omits the host, read
  `status` on every host at once. A host that does not answer stays listed and
  selectable, with the reason in `Project.error`.
- Each successful discovery saves the installed aliases in `hosts.json`
  alongside the settings. If discovery later fails or times out,
  `projects.list` returns a nonempty saved list with `stale: true`. The screen can read
  each known host by alias. A missing or empty cache returns the discovery
  error. Only a successful live inventory can return `data: []`.
- `runtimeHost` is a safeguard for older callers that omit the host. The
  engine then requires a fresh inventory with a single host matching this setting.
  With several installed hosts the caller must select one explicitly.

Under `runtime/<host>/<ticket>.json` in the same directory, the engine
records which tickets this machine handed to the Pilot and when it first
observed a sub-task in development or done. A first visit to a finished
sub-task can give it the same observed start and end time. Older installs
may have observations in `runtime/default/` with no recorded host. The
engine leaves them there. A ticket handed to the Pilot can temporarily
drop out of the mission list until forge reports it in preparation.

## What the console reads, and how it says a state is old

The side menu always shows the last state the console read, whichever page is in
front (the console, Pilot, a browser): each reading reaches the menu as it
arrives, a hidden page needs no redraw. A list that could not be read again keeps
its rows, and each of them says **non relu** and since when; a list read more than
a minute ago says **ancien** the same way. The line goes when a reading answers.
A host that does not answer is tried again every fifteen seconds or so, not at
every turn of three seconds; and the alias `forge` writes (`ServerAliveInterval 5`,
`ServerAliveCountMax 3`) makes a dead shared connection fail in fifteen seconds
instead of forty-five.

When that shared connection falls, the engine, the bar, `forge hc-via` (Herdr App's machines) and the commands do
not all reconnect at once: a door in front of every `ssh` by the alias lets one connection reopen it, the others wait
and reuse it, and after a failure of the host to answer the next tries follow the ladder of 2 s, 5 s, 15 s, 60 s, kept in a file next to
the sockets so that separate processes share it; a try on the ladder first asks whether the host answers, without
authenticating (nothing is signed), and only when it does is the connection opened, once. A request for a signature
that got no answer is not on the ladder: it is not followed by another (see "A signature was asked and never answered"
in [troubleshooting](troubleshooting.md)). On a public host the firewall refuses new connections beyond 10 a
minute; a connection that times out says so (see "The host does not answer the connection" in
[troubleshooting](troubleshooting.md)). Nothing in the background asks for a touch of a hardware key: the open
that needs one waits for a command at the keyboard.

### A host's connection state and the Reconnect button

The side menu says, under each project, what its connection is: connected, host that does not answer (no signature was
asked: the console tries again by itself, without authenticating), or **waiting for you**. The last one is a request
for a signature that your SSH agent got no answer to (refused, or left unanswered): from then on nothing in the
background (the engine's reads, `forge sync --watch`, the agents' terminals) asks again for that host, whatever the time,
a wake of the computer or the return of the network. The Issues page then shows a line and the **Se reconnecter**
button for that host: it makes one request (answer your agent's prompt when it comes); if it fails the same way, the
wait starts again. A gesture of yours in the console aimed at that host (a message to the Pilot, an answer, an
approval, a retry or any other write, a brief deposit) does the same without the button: it lifts the
wait of that host only, and makes one request. A command in a terminal, `forge connection open` included, lifts it
too. `sync-<host>.log` says the wait once, then nothing until it is lifted. The state is a file next to the sockets
(`<host>.waiting`); one that is unreadable stays a wait, so that the loop of requests never restarts by itself.
`projects.list` carries it as the optional field `connection` of a project (`connected`, `unreachable`,
`awaiting-human`; absent from an engine of before, ignored by a screen of before), and `host.reconnect` is the
action of the button.

**What it reads, and when.** One list per host (`tickets.list`, one git command on
the host for every ticket) answers the menu, the counters and the missions. It is
read every six seconds while the console page is in front, every fifteen while
Pilot or a browser is in front (the menu goes on), and at once when the page
comes back in front. While the page Tickets is shown, it reads the whole list
(`all: true`) every six seconds and the frame's open list is derived from that
one: a turn sends one list, not two, with the same six seconds of age at most. A
gesture's refresh always reads the list itself, since it decides on what it reads;
only the timer's turn leaves it to the page. Two screens that ask the same read at
the same moment send one: the second joins the first and gets its answer (the
join lasts only while the read is in flight; a read kept in memory never decides a
gesture). A ticket's page, and Suivi's team, are read every six
seconds and only while they are on screen: a ticket behind Pilot, or Suivi once
left, reads nothing. Opening a ticket is one reading (`ticket.read`, and one
`status` for the team, started together, whose answer also feeds the page's
team): no second reading of the mission follows. After a gesture, the reading it
concerns starts at once. Briefs reads the folders and their tickets at each
visit, and the files of a folder again only when the list of folders says it
changed since they were read (a brief sent from a terminal appears at the next
visit; the texts of a changed folder are read again, those of an unchanged one
are not). The list sees a file added, removed or resized, not one rewritten in
place at the same size. Nothing is read while the page stays open.

**The engine that stays open.** The console starts one engine when it opens and keeps talking to it as long as it is
open, instead of starting a program for each read. A Herdr App mod can run a program and read or write files, not talk
to a running one, so the two sides talk through files in `<Herdr App home>/engine/` (private to you): the screen writes
`req-<id>.json`, the engine answers `res-<id>.json`, with several requests in flight together
(`workstation/console/engine/spool.ts` says the names and shapes; no port, no service, nothing to install). The engine is
detached from the console, so nothing stops it with Herdr: it **stops by itself** when no copy of the screen has beaten
for 20 seconds, and a console that opens while one is alive reuses it, never starting a second.

**What a read costs.** The engine reads over one SSH session per host (`forge-host rpc --session`), now held for as long as
the engine lives (it closes by itself when nothing is read for a while), and the reads of a page go together over it. Writes,
and the commands that need your SSH agent, each have their own connection, as before. A host whose forge does not know the
session is read as before, one request per read ([reading](reading.md), « Cost of a call, and the session »).

The budget (300 ms hot for a ticket's page) and the script that measures it are in [reading](reading.md), « The reading budget ».

**When the engine dies.** The screen sees its heartbeat stop and starts another, and says so once. A read that was in flight is
read again. A write that the dead engine had taken is not sent again: it shows as of unknown result (the same as a write
that timed out); one it never took goes to the next engine. If no engine can be started, the console reads one program per
action as before, says so once, and tries again a little later.

**When the code changes.** The console runs the code of the clone as it was when it opened: the screens are copied by
`launch.sh` (with a stamp of the files they came from, `mods/console/code.json`), and the engine started with the code it
found. Every 10 seconds the engine looks at the clone's stamp (`workstation/console/engine/code-stamp.ts`: names, sizes
and times of the console's files) and says it in its heartbeat. Older **engine**: the console says so once, and the engine
leaves by itself a few seconds later, as soon as it has no request in flight; the next request starts one with the new code,
and no "engine relaunched" notice is added. Older **screen**: the console says so once, with the command to run, the
`launch.sh` of your clone: it installs the screens again and the app reloads them, without quitting. After
`forge update --host`, the session a console kept open to that host still speaks the old program; the first read it
answers as an older forge (unknown verb, or an answer of another shape) closes it, and is read again on a new connection,
which runs the new program: no error is shown unless that one answers the same.

A ticket already opened shows its last reading at once, with a line saying how old
it is and that the console is reading it again; a ticket never read shows its title,
from the list, while it is read. While that line is there, Close, the priority and what the
ticket waits for are not offered: a gesture starts from a state read, never from
the one kept.

A sub-task that waits for its ticket to be replaced on its base is not shown as
work to do: its card says what it waits for (never started, to be replaced,
waiting for an executor, being replaced, to be rechecked by the QA), and the
banner of the ticket says which branch is replaced and which comes next. `forge
ticket` says the same ([reading](reading.md)).

## The rail, the side menu and their pages

**The rail.** At the far left, a circle stands for each forge host, with its
state and the number of tickets that wait for you there. The first one is
chosen at start. The chosen forge is the one every page shows: the Inbox and
its red count, **Projets**, Briefs and Suivi. To see another forge's work,
click its circle. The console keeps the page and the ticket each forge was
left on.

**The side menu** chooses the page. Five entries sit at its top: four in the
order of a development, then the project's settings:

| Entry | Page |
|---|---|
| **Briefs** | The brief folders of the chosen forge, where a development starts. |
| **Pilote** | The Pilot's conversation and terminal. A green dot says its terminal is connected; the entry is dimmed until then. |
| **Inbox** | The tickets of the chosen forge that wait for you. The entry counts them in red. |
| **Suivi** | The work under way on the chosen forge. It takes the place of the former Issues and Development entries. |
| **Paramètres** | The settings of the project on screen: the preview's launch list and the agents' models ([Project settings](#project-settings)). |

Under them, **Projets** lists the chosen forge. Click the project to see its
tickets: what is under way, then what is to do, with what waits for you first
in each group. A ticket that waits for a deposit of the Pilot says "Attend le Pilote · rang n" (its place in [the Pilot's queue](reading.md#the-pilots-queue)). The tickets forge lists as missions (in preparation, handed to
the Pilot or launched, and not finished) are also listed under the project in
the menu, each with who has it in hand and, when forge dates it, since when;
click one to open it. Any other ticket, opened from the project's page or from
a brief, has no line of its own in the menu.

**Briefs.** Each card is a brief: an entry of a brief set, a file at the
set's root or a sub-folder with its main text and annexes ([Working with
briefs](briefs.md#what-a-brief-is-in-a-set)). A set only groups: with several
entries it is a heading over its cards, a set of one entry or a flat set is
its card alone, as before. A card shows its state (no ticket, tickets under
way, all done), its content, its size, the tickets that cite it (a path in a
folder counts for the folder), and the files the Pilot wrote in its set that no
machine has pulled yet; that count is the host's and is read by set. A ticket
whose brief was renamed or removed is named under its set. A folder whose main
text is not recognised is shown anyway, with its files, and says so. The chips
above the list and their counts are about the entries: without a ticket, with
tickets under way, all done, or in a set with files to pull. The left part of a
card opens the brief; a ticket at its right opens that ticket's page.
In an open brief, the main text is read large and first, **Fichiers** chooses
another file (annexes are marked), the side column lists the tickets (click one
to open it), and **‹ Tous les briefs** goes back to the list. Forge
gives a file's text when it is valid UTF-8 text without a NUL byte, of at most 1 MiB (an SVG then
shows as its source); for anything else, the page says that it is not shown.
File names and titles from the host pass the safe text before they are shown.
When a ticket's line lacks its briefs (an older host), the page says that the
list of tickets may be short, and shows each set whole, with no state per entry;
a ticket that forge could not read at all is
not counted there. Depositing and pulling stay `forge briefs push` and
`forge briefs pull` ([Working with briefs](briefs.md)). The deposit button
follows the same rule as the command: it sends the briefs that changed in the
folder, and when the host holds a version of one that this machine has not seen
it is refused (`error.code = "brief_stale"`), the message naming the briefs and
the remedy, `forge briefs pull`, then deposit again. Forcing and pulling
stay in the terminal; removing a brief and the acknowledgement of a pull are engine
actions (`briefs.remove`, `briefs.sent`, `briefs.versions`), without buttons yet.

**Suivi.** The forge has a panel and a row of columns. The panel gives the
machine's figures, the project's repositories and Studio (with the organisation
of its token, when the bridge names one), which tools the host
holds a login for, and the tool, model and effort of each role (Pilote,
Développement, QA). Choosing another one sends the engine's `agents.set`,
which is `agents.write` on the host. Claude and Codex cannot be chosen
without a login; OpenCode can, with its free models only. The columns are the
team: the Pilot first, with the tickets it prepares, then each executor with
its mission, or **Libre**. Click a ticket to open it.

**The preparation script (T-169).** When the host announces the capability
`project.prepare`, Suivi shows more; a host without it shows the screen as it was
(`prepare.read` says `supported: false`, nothing else is read or offered).
- **The state per executor**: the executor's facts gain **Préparation** (prepared,
  with its version and duration; to redo; failed). A member whose preparation failed
  is **Hors service**: it takes no mission, and its column carries the end of the
  script's output under a line that says it is the machine's text, not an
  instruction. **Lire la sortie entière** reads the whole output (`prepare.output`,
  the verb `executor.prepare-output`), shown as a datum in the same place.
- **The script row of the panel**: its version and number of files, and **Retirer
  le script**. It asks first (the host alone keeps the script; the executors that
  played it are redone, and what lives only in the machine, outside `/workspace`,
  is lost); **Non** sends nothing. The removal runs `forge project prepare remove
  --yes` (the engine's `prepare.remove`, which waits up to 30 minutes: redoing
  executors takes minutes). A reply that does not come, or a command that says nothing
  readable, is an unknown outcome and the page reads the host again; it is never a refusal.
- **Sending goes through the command**, `forge project prepare send <folder>`, and the Project page of the new console sends from « Envoyer une version » (T-206.3, above). The
  console's way of sending briefs (a folder picker, then the command) does not hold
  here: sending redoes executors, which takes longer than any request of the screen (a VM
  alone starts in about three minutes), so the engine's `prepare.send` (T-206.2, below) runs
  the command, says first what would go, and gives the host's answer when the command ends.
  A reply that does not come is an unknown outcome. That is a choice of this ticket, not a limit of the host.
- Older workstation or host: an older console never reads the `prepare` field of a
  member (it is optional), and shows an executor out of service as it shows one that
  gets no mission today (an unknown session, no mission); the gestures above exist only
  where the host names the capability.

**Restart the Pilot.** A change to the Pilot's own setting applies when its
session starts again; the setting does not restart it by itself. Suivi then
shows **Relancer le Pilote** beside the note of the change (and Paramètres, on
the page of the models): a "clear", with no ticket to name. The same offer comes
when the host says the Pilot was kept on its old instructions (`pilotStale` on
the control's row of `team.list`, from `status`: an update found the Pilot at
work, or in an exchange with you, and left it): Suivi reads it with the team,
and the note says why the Pilot was not restarted and that the gesture cuts the
conversation in progress. A host that does not say it (an older one) shows no
offer, as before; the offer goes once the Pilot is restarted. It sends
`agents.restartPilot`, which is `pilot.start` with `fresh`, and the Pilot starts
a new conversation with the current instructions and setting. When the Pilot is
working the host cuts nothing and answers `working: true`: the console says
what would be cut (the exchange in progress; what it knows of a ticket is in the
ticket; a message waiting for it is kept) and asks. **Couper** sends the same
action with `cut: true`; **Non** sends nothing and nothing changes. A refusal
shows its reason. When forge does not confirm, the page says to look at the
Pilot's terminal.

**The restart after an update, on the Pilot's page (T-167).** When an update changes the Pilot's instructions and finds it at work,
the host notes "to restart" (a closed reason and a date) and restarts the Pilot itself as soon as it is at rest ([updating](updating.md)).
The control's row of `team.list` then carries `pilotRestart` (`pending`: the reason, its date or `null`, and `since` once the host's
bound passed; `last`: the host's time of the last fresh start; `canDrop`: the host announces `pilot.restart-note`). The Pilot's page
(its header) reads it every 15 seconds and adds a row under the title, and the layout gives the header that row's height only while there
is something to say:

- **Owed**: "to restart to apply the update, as soon as it has finished" (then "to restart since …, nothing is forced" past the bound),
  with **Relancer maintenant** (the button of Suivi, with its **Couper** / **Non** question when the Pilot works) and **Ne pas relancer**.
  The second drops the note through `agents.dropRestart` (`pilot.restart-drop`, the human's channel only) and the row says that the
  Pilot keeps its old instructions and how to restart it by hand. It is offered only when the host announces `pilot.restart-note`.
- **Done**: for a day after a fresh start the row says when the Pilot started again on its new instructions (the host's time).
- Suivi and Paramètres keep their note and button, as above. A host that does not say `pilotRestart` (an older one) leaves the page as it
  was; the dates drawn are only ISO instants, any other text from the host is dropped by the engine and the screen.

**The console's own code, in the strip (T-167).** What already works of the stamp comparison: the engine fixes its stamp at its start and
looks at the clone's every 10 seconds, the installation writes the screens' (`mods/console/code.json`), and the screen reaches a verdict
(`current`, `screen`, `engine`, `both`) that it said once, as a notification, in the page's copy only. It sees a clone changed while the
console runs (a `git pull`). It never compared anything with the host: `forge update` on the host leaves the clone of this machine alone.
Now the tab strip, under every page, carries two **distinct** notes as long as they hold:

- **The console's code is older than the clone's** (the verdict is not `current`), with **Relancer la console**. It runs the screens'
  installation again for the running app (`install.ts --reload`: the screens only, never the layout the app opens on): Herdr App reloads
  an installed module by itself and keeps the last valid version when a file does not load, so nothing quits or restarts the
  application; the older engine leaves by itself after a few seconds without a request and the next request starts the new one. The gesture
  says what happened, in the strip and in a notification that outlives the reload; an installation that fails (a screen that does not
  strip to valid code) writes nothing, says so, and the app keeps what it had. It acts on this machine only: no protocol verb. The note goes
  once the screens carry the clone's stamp again.
- **The host is newer than this machine's clone** (`projects.list`: the host's commit date is later than the clone's and the commits
  differ; the same two commits the project line shows), with no gesture: the clone is updated by `forge update` from this machine.

"Reopen on the same page" is **not established**: Herdr App's commands (`herdr-app commands`, run with `herdr-app do`) could not be listed
in the environment this was built in (no Herdr App there), so the gesture does not try it. The page the operator was on stays where it is
while the screens reload; if one does not come back as it was, `launch.sh` shows the Pilot's page again.

**Pin a page.** The pin at the right of the title of Inbox, Suivi, Briefs, a
project's page and an open ticket keeps that page as a tab of the strip,
between **PILOT** and the browsers. Click the tab to show the page; its cross,
or a second click on the pin, takes the tab away and leaves the page. A pin
made in an open brief folder shows the list of briefs, not that folder. The
tab of a project or a ticket of another forge than the chosen one stays in the
strip, but its click does nothing until you choose that forge on the rail. The
pins are kept in the console's shared state (`console.pins`).

## Project settings

The gear at the end of the side menu's top entries, after **Suivi**, opens
**Paramètres**: the settings of the project on screen, kept on its host, so
every machine of the team reads the same. With several projects, the project
is chosen at the top of the page, for both its tabs. Another entry of the menu
leaves the page.

**Modèles** is the tool, the model and the effort of each role (Pilote,
Développement, QA), as `forge agents` reads and sets them (`agents.read`,
`agents.write`). A change of the Pilot's offers to restart it now; a ticket with
its own setting is named, since it overrides its roles'. Suivi's panel sets the
same three roles.

**Prévisualisation** is, for each repository of the project (a repository
chooser at the top of the tab when there are several), its preview: the
**launch list** (`launch.read`, `launch.write`), what **Voir** runs for a ticket
of that repository ([Previewing a ticket](preview.md#the-launch-list)), and its
**variables d'environnement** (`preview-env.read`, `preview-env.write`,
[the environment of a repository](preview.md#the-environment-of-a-repository)):

- Without a list, the page says so and **Voir** stays greyed for the tickets of
  that repository (a preview of one is refused); **Écrire la liste** opens the
  fields.
- **Modifier** opens the list's fields: a line per preparation step (name,
  folder, command) and per service (name, folder, command, the address of its
  page, other ports such as `4000, 8025`). `+` adds a line, `×` removes one, an
  empty line is dropped. **Enregistrer** writes the whole list; **Annuler**
  leaves it as the host keeps it.
- The page checks that each line has its name and command and that each port
  is a number from 1024 to 65535. The engine then checks the list against the
  host's own rules (a folder of the repository, a local address with its
  port, no port twice, eight at most) before anything is sent, and the host
  checks it again. A refused list stays in the fields, with the first fault
  and where it is.
- **Supprimer la liste** asks first; **Supprimer** removes it (`null`), and
  **Voir** is greyed again for that repository.
- **Variables**: one block per file (its location in the repository, then a
  line per variable, a name and a value, with `+ Ajouter une variable` and `×`),
  and one block for the variables without a file. **Remplir les lignes** takes a
  pasted `.env` and fills the lines of its block (a name already there takes
  the pasted value). **Enregistrer** writes the whole set; **Supprimer les
  variables** asks first. The values are shown. The screen says, where they are
  typed, that they are test values only and that the previewed code can read
  them and send them out when the network is open, and a location git did not ignore at
  the last launch carries a warning with the line to add to the `.gitignore`.
- A host from before the per-repository verbs refuses them, or does not know the
  variables' verbs: the tab then shows the reason and writes nothing, and never
  the list of another repository.

**Dépôt** lines (the facts of a forge's page) add *mode contributeur* for a
repository in [contributor mode](contributor.md). The console only shows it: it
is set and removed with `forge project contributor` and `forge project app-remove`.

There is no preview of the project's base branch: what is previewed is a ticket,
with the launch list of its repository.

## Follow a ticket

An open ticket is the selected entry of the side menu, under its project,
when the menu lists it. The tab strip starts with **PILOT**, always first, then the pinned pages, then
the browsers. The console's own page has no tab: the side menu, or a pin,
brings it back from the Pilot or a browser.

| Step | What you can do |
|---|---|
| Request | Open an existing ticket from its project's page. Read its description and validate the request to hand it to the Pilot. Give the Pilot any extra details in its terminal. |
| Questions | Open the Pilot's terminal when it appears and answer its preparation questions there. **Revenir à la console** closes the terminal window and leaves the session running. |
| Spec | Read the Pilot's spec in the console. Ask for changes or give your approval in the Pilot's terminal. |
| Plan | Agree on the split with the Pilot. The plan shows the sub-tasks forge has published, their descriptions and their dependencies. |
| Development | The plan groups the sub-tasks by repository: click a repository's name to open its group, then a line to open its sub-task, or select a sub-task in the plan, to see its branch and current executor when known. Each arrow asks for the column before or after the one last brought into view (by an arrow, or by the plan itself when the ticket moves to another step), wherever the bar was dragged since; a column already in view does not move. The cards **Rebase sur la base**, **QA** and **Votre relecture** each open their panel (the first lists, under **REPLACEMENT**, how the stack was put back on its base: by the host's program, which replays the branches that have no conflict, or by an executor, for the one that has; the last eight lines, read from the ticket's notes), and the time spent, at the right, comes back to what is under way now. Open an executor's request to accept its recommendation or type an answer. If the orchestrator reports a problem, read the reason and retry the ticket. |
| Test | Read each QA report and verdict as it arrives. QA tests the ticket's stack. You can reopen **Tester** after a failed pass sends work back to development. |
| Validation | See whether the ticket awaits your review, is held after QA, or has pull requests awaiting merge. Review the changes locally and merge the pull requests on GitHub. A fix uses the branch of the implementation it corrects. When you gave a review while the ticket was busy, the ticket's status line says the fixes are deposited and what they wait for (the replacement, the current development or the QA delay; when a request also waits for your answer, the line says that first); they are created without a further gesture. |

A ticket prepared on a screen is answered in its own page instead: its
questions, then the approval of its spec and of its split, or a change
request, are the gestures the ticket offers there. The Pilot's terminal stays
open for a discussion. A ticket done or cancelled can no longer be handed to
the Pilot nor closed, even when a request of an executor was left open on it:
its page offers neither **Valider la demande** nor **Close**. On a completed
ticket, you can still answer an executor's open request shown in the
Validation tab.

On the page of a ticket that waits for another, the chip says `Part de T-3` (it starts from that ticket's branch, once that ticket has passed its QA) or `Attend T-3` (held back until the merge); its status is no longer `Retenu` when it starts from a branch. When the ticket it waits for is cancelled, the chip says `T-3 annulé : en attente de votre réponse`: the ticket stopped and asks you.

A ticket held back by another is not shown as « en file » (that word is for a ticket nothing holds, which only waits for a free executor). Its pill, in the list and on the ticket's page, reads `Bloqué par T-3 · <subject>` (every unmet dependency is named, in order; the subject is taken from the list, and the number alone when the list no longer has it). The pill is a clickable badge: a click opens the ticket that holds it back (the first one named). The console reads nothing more for this: it uses `dependsOn` and `retained` from the ticket line.

**A held ticket's Test tab.** For a ticket held for the human after failed QA rounds, the top of the Test tab (above the passes in order) says what the last round reproaches: a `DERNIER TOUR` block with its defects, each with its sub-task and the commit the QA tested (`commit non noté` for an older verdict, security defects first), then the defects of the earlier rounds of the count apart, each marked only with `un correctif a été livré : T-x.y` when a fix created for it is done (never « corrigé »). A defect the last round repeats word for word is listed only at the head. The banner `Retenu` is unchanged. The engine copies the optional `lastRound` field of `ticket.read` (cleaned and bounded there) and the screen recomputes nothing; from a host that does not send the field, the block says `non lu` and the page keeps today's display.


### The QA's captures

The old console shows the images a QA deposited with its dossier (T-181) in the **Test** tab of the ticket, under the last round when there is one: a `CAPTURES DE LA QA` block with a thumbnail per capture, its caption and, in small, the sub-task it shows, its size in pixels and its weight; a click puts the whole image in place of its thumbnail (a second click puts it back). It is the old console's Test tab and not the new one's `QA` tab because the new console's tab was not merged when this was built; its `Captures` block is a later slice, on the same engine fields. The images are a datum of the host, not a path an agent gave:

- the engine reads the optional `captures` field of `ticket.read` ([reading](reading.md#the-qas-captures-captures-of-ticketread-and-captureread)) and, when the host announces `ticket.captures`, fetches each missing image with `capture.read` (at most 20 seconds a reading, one image at a time; what is left comes with the next reading) and checks it again (the identifier asked for, the weight it says, the signature of a PNG or a JPEG);
- it keeps them in its **cache**, `captures/<host>/<ticket>/<identifier>.<png|jpg>` under the Herdr App's folder (`image()` of the screen resolves there, and nowhere else). The cache writes only there, from the verified identifier, refuses a link in place of a folder, keeps at most 12 images a ticket, 48 and 32 MiB in all (the oldest go first), keeps only the last round's images of a ticket, and erases a ticket's images when it is finished or cancelled (and those of a ticket the list no longer shows);
- it cleans the captions and the QA's note (control and invisible characters, length), and the screen shows them as text;
- without images the block says why, in the host's words: the change touches no interface, the QA's executor cannot take a capture, the capture failed, or the QA said nothing; the images the host refused are listed with the reason, and a host that does not announce the capability, or a field that cannot be read, is said as such. A capture shows, it does not prove: it may also show a secret, so look at it before shipping ([the remaining risk](security-principles.md)).

The sample engine of the test console serves two invented captures for `T-2` through the same function and cache (`sample/captures.ts`).


The board counts finished sub-tasks from their runtime status. Validation
lists pull requests for implementations. Each fix names the implementation
it corrects.

The plan shows each published sub-task title with its full description. A
historical sub-task with a null title uses its ID. On an older host that
omits the title field, the console keeps using the first line as the title.
Forge can also publish executor runs. The console’s step dates still record
when this machine first observed the work or its completion.

When Forge identifies the report for a QA verdict, the console displays
them together. A null report ID leaves the verdict on its own. If the
association is missing or malformed, the console uses the last report since
the preceding verdict. A report awaiting a verdict is visible on its own.

**Replace a reviewed ticket's stack.** **Replacer la pile**, beside **Priority** in the header of a ticket in
review (`À relire`, `PR à fusionner`), asks first (`Replacer T-7 ? …`) and, on **Oui, replacer**, sends
`ticket.replace`: the stack is replaced on its base, an agent reads what arrived, then the QA runs again. **Non** sends nothing. forge leaves
a reviewed ticket where it is when its base moved without a text conflict, and a delivered ticket in text conflict is replaced without it (T-199); this is the human's way to ask for the replacement, and Pilot has no such gesture.

**Pass a ticket now.** The console has no screen for this gesture yet: it is `forge ticket <id> pass on|off`
([the order of the queue](queue-order.md#pass-now-the-gesture-of-the-human)), capability `ticket.pass`. When
`ticket.read` or the list carries `pass` (`{by, at, interrupted?}`), the ticket is marked: it goes before every
rank until it ends, and `interrupted` names the mission that was stopped for it. A host that does not announce the
capability carries no `pass`, and the console shows nothing.

**Change after the launch, and resume a cancelled ticket.** The console has one screen for one of these gestures: the approval of the changed plan of a launched ticket (below). The others have none yet: they are `forge call ticket.request-change`, `ticket.withdraw-change`, `ticket.decide-brief`, `ticket.approve` for the spec after the launch ([change the spec or the plan after the launch](tickets.md#change-the-spec-or-the-plan-after-the-launch)) and `forge call ticket.resume-cancelled` ([resume a cancelled ticket](tickets.md#resume-a-cancelled-ticket)). When `ticket.read` or the list carries `changing` (`file` `spec`, `split` or `brief`) the ticket's state is `you` with the reason `change`; when it carries `resumes` (`{ticket, branch}`) it resumes that cancelled ticket, and `resumedBy` on the old one lists those that resume it. The `actions` of the host offer the gestures the ticket accepts; a host without the capabilities `ticket.change`, `ticket.plan-fates`, `ticket.brief-change` or `ticket.resume-cancelled` carries none of these fields.

**The changed plan of a launched ticket, before its approval** (T-164). When the host offers `ticket.approve` on a version of the split of a ticket in development, test or review, and announces the capability `ticket.plan-fates` (`hello`, read by the engine; an error counts as no), the development page draws a card above the board: each item with its sub-task and its fate on its own line (kept, to redo, removed, new), then what approving does (a count by fate, the missions that stop, the sub-tasks that already have commits, the commits of a removed sub-task that stay under a kept one, the ticket going back to development). The engine computes it with the same function as the loop of `forge` and `forge ticket` (`shared/src/ticket/plan-summary.ts`), with the console's words in French: numbers, sub-task identifiers and fixed sentences, never a text of the Pilot (the titles shown are cleaned by the engine). The button « Approuver le plan changé » sends the existing `ticket.approve {id, file, revision}` at the version shown, with no `confirm` and no `discard`. When approving redoes or removes a sub-task or stops a mission, a first press asks « Oui, approuver / Non » with the summary, and a no sends nothing; a plan that only keeps and adds is approved by the one press. A host without the capability gives the page as before: no version, no fates, no button.

**Cancel a sub-task, and the fix of a merged sub-task** (T-176). **Annuler une sous-tâche**, in the header of a ticket, is shown for the sub-tasks the host offers to cancel: one `ticket.cancel-subtask` action per sub-task in `actions`, which the engine reads into `ticketOffers.cancelSubtasks`. The console no longer works it out from the plan alone, so the gesture is there at any step the host offers it, a ticket stopped on a problem included; a host that sends no such action shows no gesture. The refusals stay the host's (a merged implementation is not cancelled), the sub-tasks stacked on the one chosen are named before a yes, and the reason goes through the safe text as before. A fix placed for a merged sub-task (`repairsMerged` of `ticket.read`, optional) says on its row which sub-task it repairs, already merged, and the branch it is placed on.

**A cancelled sub-task whose pull request has no object** (T-221). « Suivi » no longer hides every cancelled sub-task: one whose pull request forge is to close, or has closed, keeps its row (`SubtaskLine.pr`, optional). The row says « pull request à fermer, à la prochaine synchronisation » while the host lists it in `prsToClose` of `ticket.read` (capability `tickets.pr-closing`), then « pull request fermée » once the control noted the closure (`[forge pr] closed:` note of the orchestrator; a merged one is not shown). A cancelled sub-task with no such pull request stays hidden, and a host without the field says nothing more. The console closes nothing itself and offers no gesture: forge closes the pull request at the next `forge sync`, `forge ship` or cancellation from the workstation.

**Pause a ticket.** **Mettre en pause**, in the header of an open ticket at any step (preparation, development, QA,
review), only when the host offers `ticket.pause` in `actions` (the capability `ticket.pause`, with the verbs in
`hello.verbs`; an older host offers nothing and the console shows no button). The press sends
`ticket.pause` at once, with no question (the resume takes it back, and the missions stopped keep their work: 60 s to
commit). The engine action is `tickets.pause`. A paused ticket (`parked`: its state
is `you` with the reason `paused`) says **En pause** on its page and in the list and the Inbox, and shows **Reprendre**
when the host offers `ticket.resume`: it sends `ticket.resume` at once (the engine action `tickets.resume`; the resume
starts nothing and is done again without harm). Launching a paused ticket lifts the pause on the host. The pause does
not start the Pilot: its answer never carries the warning that makes the engine relaunch it. A refusal of the host (a ticket
done or cancelled) is shown as the host said it; after an unknown outcome the engine reads the ticket once, and the pause
mark decides. It is not the pause of an executor (`paused`). The console reads the offers (`ticketOffers` of the mission:
`pause`, `resume`, `comment`) from `actions` of `ticket.read` for every open ticket, and tries no verb of its own.

**Chain, pass, close a merged ticket, and the briefs verbs (T-160).** The engine exposes the verbs the host
announces for these gestures; the screen's buttons come with the console's briefs pages, not here.

| Engine action | Payload | Verb (capability) | Success in `data` |
|---|---|---|---|
| `tickets.chain` | `{ host?, issueKey, on, confirm? }` | `ticket.chain` (`ticket.chain`) | `{ ticket, already, confirmed, chain, waits, effect, price, phase }` |
| `tickets.pass` | `{ host?, issueKey, on, confirm? }` | `ticket.pass` (`ticket.pass`) | `{ ticket, already, confirmed, pass, effect, interrupts, phase }` |
| `tickets.merged` | `{ host?, issueKey, confirm? }` | `ticket.merged` (`ticket.merged`) | `{ ticket, already, confirmed, undoes, merged?, phase }` |
| `tickets.withdrawChange` | `{ host?, issueKey }` | `ticket.withdraw-change` | `null` (T-171: only on the host's offer) |
| `tickets.decideBrief` | `{ host?, issueKey, decision: "continue" }` | `ticket.decide-brief` | `null` (T-171: `continue` only; the other decisions are a version asked or the cancel) |
| `tickets.revision` | `{ host?, issueKey, file: "spec" \| "split", revision }` | `ticket.revision` | `{ issueKey, file, revision, text, note, at }` (T-171: read only, text cleaned) |
| `briefs.remove` | `{ host?, set, brief? }` | `briefs.remove` (`briefs.protocol`) | `{ host, set, brief?, removed, tickets }` |
| `briefs.sent` | `{ host?, set, files: [{ path, hash }] }` | `briefs.sent` (`briefs.protocol`) | `{ host, set, files }` |
| `briefs.versions` | `{ host?, set }` | `briefs.versions` (`briefs.protocol`) | `{ host, entries }` |

Chain, pass and close go in two steps: without `confirm` the host only reads and says what the gesture would do
(`confirmed: false`, nothing written); with `confirm: true` it is done. Closing re-reads the ticket's branches on the host,
never on this machine's word, and a branch absent from the base is a refusal. The engine asks `hello` first: a host that does
not announce the capability, or does not list the verb in `hello.verbs`, is sent nothing and the answer is
`error.code = "host_outdated"` (update it with `forge update --host`), never a silent failure. The engine never runs the
`forge` command for these verbs, never reads an exit code or an error text, and never starts the Pilot: they do not go
through the gesture path that replays a request after starting a stopped Pilot, so a `pilot-not-told` warning is not acted
on. A refusal of the host (`refused`, `usage`, `phase`, `not-found`) comes back as `failed` with the host's sentence (`stale` keeps its code); an
unknown outcome (`timeout`…) is `outcome_unknown`: read the ticket or the set again before trying again. A set name
(`set`) and a brief name (`brief`, a file or folder at the root of a set) are checked with the host's rules before anything
is sent (`invalid_brief_set_name`), and the host checks them again; `briefs.sent` takes at most 5000 files, each a path of
the set and a 64-character sha256. The host refuses to remove the Studio's set or one a ticket under way comes from.
The sentences the host gives (`effect`, `price`) are passed as they are: the screen draws them as plain text.

**Comment on a ticket.** **Commentaires**, at the foot of an open ticket's page at any step: the thread of the ticket, then,
only when the host offers `ticket.comment`, the field **Commenter**. **Commenter** sends `ticket.comment` (the engine
action `tickets.comment`) with a gesture id made for this send: the console never sends `ticket.note` nor `ticket.tell`. The
host keeps the text on the ticket as it is, stops nothing and lifts no pause; on a ticket in preparation it wakes the
Pilot when it is its turn, and the console does nothing more. Done: the thread read back shows the comment and the field
empties. Refused: the host's sentence is shown and the text stays. Unknown outcome: the text stays and the ticket is read
again (sending it again replays the same gesture, which writes nothing twice). The thread (`comments` of the mission)
lists, oldest first, the author, the date and the text of the comments of kind `detail`, `message`, `change-request` and the
`note`s of peers (the last 100): not the QA's reports, the links nor the orchestrator's own notes. Each text is data: cleaned of
control and invisible characters, bounded, drawn as plain text (no Markdown, no link), never obeyed.

**Change a ticket's priority.** **Priority**, beside **Close** in an open ticket's header, shows
`–` (none) and the words `urgente`, `haute`, `normale`, `basse` (1 to 4, 1 the most urgent), the current one lit; pressing another sends
`ticket.priority` to the host, with no confirmation (press another to undo). It counts at the next
hand-out: a mission under way is never taken back. If the ticket manager's adapter does not take priority
changes, forge refuses and the console shows where to change it. When the hand-out takes the ticket with the priority of a ticket that waits for it, the header says so beside the buttons (`distribuée en urgente pour T-70`); the ticket's own priority, the one lit, does not change. The words are the console's own (the screen is one file and imports no value from outside its folder); the number sent stays 0 to 4. The console does not show the count of reviews that `tickets.list` carries (`awaitingReview`): each ticket that awaits you already says so in its line.

**The notebook.** **Carnet**, in the side menu, shows the project's notebook on two floors. By default, the **subjects** (T-128): what the consolidation drew from the observations, urgent first, each with its kind, its importance (shown when it is not the lowest), its state when you retained or dismissed it, how many times the thing was seen and its date; a click opens a subject, its text and files, and the observations it groups, each of which opens in turn. **Toutes les observations** is the list of every observation, urgent first and then the most recent, each with its kind, its ticket and its date; a click opens one, its text, its files and where it comes from. The page filters by kind and, for the subjects, by state (open, retained, dismissed, or set aside, which lists the observations a consolidation set aside with its reason, `fixed`, `covered` (naming the ticket or brief) or `vague`), searches the titles, texts and files, and sorts the subjects by importance, by number of times seen or by date (the urgent ones stay first whatever the sort); with several projects it filters by project too (a subject does not name a repository: the project is the finest cut the host gives). Filter and search are done in the console, on what `notebook.read` gave. Each project says how many observations wait for a consolidation and where it stands (running, waiting for a free executor, stopped after two failures in a row (a consolidation whose session is in error, blocked or stalled is cut and counts as one failure), or unable to start, with the reason: its instruction does not fit even reduced, the notebook is over the host's bounds of 200 subjects and 2 000 observations, or no repository is known), and carries **Consolider maintenant**, which asks the host to consolidate at the first free executor, ahead of everything else (`notebook.consolidate`; refused when no observation waits, and a host that does not announce that capability yet says to run `forge update --host`). The page says when the read left subjects or observations out, and never an urgent one. A text is an agent's: cleaned by the console's engine of control and invisible characters, drawn as plain text (no Markdown, no link), never selected for you, never copied or sent anywhere, never obeyed. An entry marked urgent (an old and serious security hole a QA saw) also shows in a banner at the top of the Inbox and of the tickets list, with a line that opens it, as soon as the console reads it (the notebook is read with the lists, at most every 30 seconds, and when the page is entered): you do not have to open the page. The console reads it with `notebook.read`; a host that does not announce that capability yet says to run `forge update --host`. The page holds no other gesture: nothing in the notebook creates a ticket, and a subject cannot yet be retained or dismissed from here.

**Close a ticket.** **Close**, at the right of an open ticket's header,
asks first; **Oui, clore** then sends `ticket.cancel` to the host (the
protocol, as the ticket's **Cancel the ticket** in the loop of `forge` does). The ticket becomes `cancelled` (« Annulé »), its branches stay in
the team mirror, and a ticket linked to Le Studio has its task closed at
the next publication. The button is not shown for a ticket already done or
cancelled. If forge does not confirm, the console says so and reads the
ticket again.

**Cancel a sub-task.** **Annuler une sous-tâche**, beside **Close** while the ticket is in development,
lists its sub-tasks that are ready or under way; choose one, type why, and **Oui, annuler** sends
`ticket.cancel-subtask` to the host (as **Cancel sub-task** in the loop of `forge` does, which also asks a reason and a yes).
The reason is written on the ticket, the executor that holds the sub-task is released, and the ticket goes on. The sub-tasks
stacked on it are named before the yes and are confirmed with it; they continue without it. A sub-task that has a pull request names it before the yes, which confirms it too: the pull request leaves the stack without being closed. The pull request is read from the plan (`ticket.read`), so a delivered sub-task sent back `ready` still names it. The yes confirms what was drawn: if the stack or the pull request changed before the click, nothing is sent and the screen draws the new one. A sub-task already done is not
cancelled. The last live sub-task of the ticket is refused (cancel the ticket instead); the fixes of the cancelled
sub-task go with it, and the stacked ones named before the yes are those forge counts. When a fix is under way (the one chosen, or one that goes with it), the yes also says that its commits already on the fixed branch stay there.

**The review report.** In Validation, the review report comes first (what needs your attention, then what was done and verified), then the proposed title of each pull request; the comments stay on the ticket. A sub-task an agent returned as without object (`forge-team no-object`) is a line of "needs your attention" with the agent's reason, a fix you asked for first; the console shows nothing else for it, the sub-task being `cancelled`.

**Review before shipping.** In Validation, choose **Relire** to open a
visible terminal running `forge fetch <ticket> --host <host>`. Read the
diff in the ticket's working clone with the `git log -p` command printed
by fetch. Return to the console and choose **Livrer** when you are ready
to sign, push and open the pull requests. This opens a terminal running
`forge ship <ticket> --host <host>`, where you see and may edit the text of each pull request before it is published. Both actions use the engine's forge
executable and check that the host and ID match the ticket on screen.

**See the result** (everything about it: [Previewing a ticket](preview.md)). Before them, **Voir** opens a visible terminal running
`forge preview <ticket> --yes --host <host>`. The code never runs on your
machine: the host runs it in the project's preview container, `agent-preview`,
by the project's launch list (its **Paramètres** page, [above](#project-settings)), on the top of the
ticket's stack as the agents pushed it. The click is your yes (run by hand,
`forge preview` asks first; `--yes` skips the question; `forge preview`
takes a ticket, never the base branch).

Your machine first opens, for each port the launch list forwards, a listener on
`127.0.0.1` at a port the system picks, so nothing of yours is in the way and
two previews never collide. The host then runs the list's steps and services,
their output in the terminal. Each connection of the browser to one of those
ports goes to the container through its own `ssh … forge-host team preview
pipe <port>`, on an SSH connection apart from the console's. At most eight
are open at once: one more waits for one to close, 30 seconds at most, and the
terminal says so once. A connection silent for ten minutes is closed. Once
every page of the list answers, the terminal prints which port of your machine
goes to which port of the container, and the first page opens in a browser
of its own: Chrome (or Chromium, Brave, Edge) with a new, empty profile in a
private temporary folder, deleted when the preview stops. The page shares no
cookie, storage, cache, extension or permission with your browsers or the
console's, and reaches nothing of the console; a download stays in that
profile and asks first. A profile a stopped preview could not delete is
deleted by the next `forge preview`. Without such a browser, the
terminal gives the address to open in a private window. The terminal's window
stays over the console: closing it stops the preview.

A page runs in your browser, so an address it calls must be your machine's port,
not the container's: each step and service gets
`FORGE_PREVIEW_URL_<port>=http://127.0.0.1:<your machine's port>` for each
forwarded port, which the project reads at build time. Services reach each
other inside the container on their own ports.

Once its pages answer, the host notes the commit on the ticket, with its
repository and once per commit (`[forge preview] T-24 at <commit> in web`, a
note of the orchestrator). `forge ship` compares the note of its clone's
repository with the top of the stack it signs: another commit, or none
previewed while the host has a launch list, and it asks first. One preview runs at a time on a host; another is
refused until it stops.

Ctrl-C, or closing the terminal, stops the services, the container and the
forwarding. A new preview, of any ticket, first stops the one before: there
is one preview container per project. **Voir** is greyed when the host has no
launch list.

When the host lacks the memory, the terminal says how much the preview needs
and how much the host has, then proposes to pause an executor for it: the
free ones first, then the one whose session started last (`Pause
agent-executor-3 for the preview (T-31.2 waits for it)?`). A yes waits for
that executor's rest, as `forge team pause` does, then reads the memory
again, and proposes the next one if it is still short. A no starts nothing.
When the preview stops, however it stops (Ctrl-C included, even while it
waits), the executors it paused resume one after the other, their
conversation with them. The control and the proxy are never paused.

## Show the app or a mockup in the browser

The console can show a browser in its page area, to look at the app you are
building or at an HTML mockup on your machine without leaving the console.
The browser comes when you ask for it and goes when you close it.

- **Open one.** Click **+** in the tab strip, after **PILOT**. A
  **NAVIGATEUR** tab appears with a browser under it. Type an address in the
  browser's own address bar. **+** stays there: each click opens another
  browser with its own tab, for example one for the app and one for a mockup.
- **Open a page.** From a shell, or from an agent on your machine, at the
  root of this checkout:

  ```sh
  ./workstation/console/browse.sh 3000
  ./workstation/console/browse.sh ~/mockups/checkout/index.html
  ```

  With no browser open, one starts on that page. Otherwise the page opens in
  a new tab of the browser you looked at last. The console then shows that
  browser, unless you moved to another page meanwhile. Several requests in a
  row each get their tab.
- **Leave it open.** Click its tab again, or another entry, to see another
  page of the console. Each browser keeps its pages.
- **Close one.** Click the cross on its tab. The browser stops, then the tab
  goes. If the browser does not stop, the tab stays and the strip says so.
  Quitting a browser from inside removes its tab within a few seconds.

The browser is [terminal-browser](https://terminal-browser.com/), a real
Chromium drawn in a terminal of your machine. `forge init` checks for it and
offers `brew install terminal-browser` when it is missing. Without it, the strip says
« terminal-browser introuvable ». terminal-browser collects usage data by default. Turn that off
with `terminal-browser config set telemetry.usage off`.

An agent can drive the page with `terminal-browser action`. From a terminal
outside the console, source the installation's `env.sh` first, find the
browser's key with `terminal-browser ls --all`, and name it:
`terminal-browser action --browser <key> -- snapshot`. Without the key, the
command targets the browser of the terminal tab it runs in.

## Work on the console

The screen calls the local engine through `engine.sh`. Their shared action
and reply types live in [the engine contract](../workstation/console/engine/contract.ts).
A request's payload (it can carry a preview's values) never travels on a command
line, which any process of your machine reads: the engine that stays open takes it
from a file of its private folder, and the one-by-one fallback
(`engine.sh <action> @<file>`) from a file of that folder too, read once and removed
(or from standard input when no file is named).
The engine reaches a host only through the protocol
(`docs/superpowers/specs/2026-12-06-host-rpc-design.md`): one request per
call, `forge-host rpc` on the host over its SSH alias, through the same client as
`forge call` (`workstation/src/services/host/rpc-client.ts`), and one answer line. Each
answer says `ok` with its data, or a code. The engine turns each code into
a fixed French sentence (`workstation/console/engine/rpc.ts`) and, for an answer of the protocol, never reads an exit code or a stderr text
to guess what happened. `briefs.push` and `sync.run` alone still run the
console's `forge` (`forge briefs push`, `forge sync`), and read its exit code
and its diagnostics. `briefs.push` stays on the command because a request of the
protocol is limited to 2 MiB while a set's archive goes by SSH and can weigh up to
about 200 MiB (the maintainer's decision: no chunked sending); `sync.run` forwards the
SSH agent in a connection of its own. Every other gesture, including the ones of the
next section, goes through the protocol.

- **A refusal** (`refused`, `not-found`, `phase`, a `pilot-*` refusal,
  `agent-settings`): nothing was written. The screen gets `failed`, or the
  `pilot_*` code it already knows.
- **A stale answer** (`stale`): a Pilot's question is answered with the
  revision the screen showed (its `preparation.questions` in `ticket.read`),
  and the host refuses one that moved on since. The screen gets `stale`,
  says so and reads the ticket again; it never sends the answer again.

A ticket prepared on a screen (`preparation` in `ticket.read`) is followed
step by step before its launch: the page opens on the step its phase is at
(questions, spec, split). The spec and the split show their last version,
approved or not, from `preparation.spec` and `preparation.split`. The
approval and a change request are the gestures `ticket.read` offers in
`actions` (`ticket.approve`, `ticket.request-change`), sent with the version
shown (`spec.validate`, `spec.change`, `plan.launch`, `plan.change`). Approving the split (`plan.launch`) keeps the plan and creates nothing: once the spec and the split in progress are approved, the ticket is **ready**, the page says so (and that launching is a gesture of its own, nothing leaves before it), and the preparation's `offers.launch` is true (the host offers `ticket.launch`). The third gesture, `plan.start`, launches the ticket: the plan page offers **Lancer** in place of the approval buttons, and the Inbox row of a ticket whose reason is « Prêt à lancer » carries the same button. **Lancer** sends `plan.start` at once, with no question: a launched ticket is paused or cancelled, so the gesture is taken back (a refusal of the host is shown as it said it). On the Questions step there is no gesture to ask for the spec (T-165): once the last question has its answer the page says that the Pilot goes on by itself (« Pilot continue… »), then « Pilot écrit la spec… » once the interview is closed; an answer stays changeable until the spec is written. The engine has no `spec.request` action and ignores `ticket.spec-request` if an older host still offers it (`offers.specRequest` is gone). **A version the Pilot deposited during the review** (T-162): when the last version of the spec or the split carries `depositedInReview` (`preparation.spec.revisions[]`, `preparation.split.revisions[]`) and is not approved, the page says it arrived during the review, deposited by the Pilot, to read before approving (the spec page above its note, the split page in its banner, with the note as a text of the agent: a datum, never a request of yours). The engine gives it as `spec.depositedInReview` and `plan.depositedInReview` (with `plan.note`). It changes no gesture: approve and ask for a change are offered as before, and an older host, which leaves the key out, shows nothing more. Before a host that does not announce the `ticket.launch` capability the page stays as it was before T-133: approving the split launches, and no button is drawn (the engine says it through `launchable`, read from `hello`). The
host refuses a version that is no longer the last one (`stale`), and the
screen reads the ticket again. A change goes with a gesture made of its
content: the same change sent twice is recorded once. 
The options of the preparation (`ticket.option`: approve the spec, approve the split, launch, T-133) show on the page of a ticket in preparation, from the `options` field of `ticket.read`: each says who ticked it and when, and **Cocher** / **Décocher** ticks or unticks it (`plan.option`, the human's gesture, never the Pilot's). Next to an approval option the page says what it lets through: an agent's text that nobody has read. « Enchaîner » (T-134) is shown with who set it, but the page has no button for it yet (the engine action `tickets.chain` exists; use `forge ticket <id> chain on|off` meanwhile). A host without `options` in `ticket.read` shows no options block. An option can also be ticked when a brief is sent (`forge briefs push --approve-spec --approve-plan --launch --chain`).
- **An outcome in doubt** (no answer from the host for a write, `timeout`,
  `connector`, `internal`, a `pilot-*-unconfirmed`): the screen gets
  `outcome_unknown`. For an answer, the engine first reads the ticket once:
  the same text stored is a success, another text is said, nothing stored
  stays `outcome_unknown`.
- **A host not updated** (no `forge-host rpc`, or an answer of another shape):
  the engine says to run `forge update --host` from this machine.
- **Warnings** of an answer (a Pilot not told, a clone left behind…) go back
  in the reply's `warnings`, which the screen does not show yet.
- **A gesture whose Pilot was not told** (`pilot-not-told`: a gesture leaves
  only the rest of its own budget to start a stopped Pilot): the engine
  starts the Pilot (`pilot.start`, 180 s), then sends the same gesture once
  more, which answers `already` and wakes the Pilot now running. A refused
  replay leaves the gesture's success, with the warning.

Global diagnostics from `issues.list` and `missions.list` carry the host
alias at the start of each line. If an answer is acknowledged but the
mission cannot be read back, the engine returns the previous snapshot
with the answer filled in and `stale: true` until the next successful read.

The engine runs with `node`, not through `cli/forge`: without its
dependencies (`node_modules`), it answers every action with the sentence
to run `pnpm install` in the checkout.

From the repository root, install the development dependencies with
`pnpm install --frozen-lockfile`. Run the type checks and the two console test files.

```sh
pnpm run check
node --test workstation/tests/console-engine.test.ts tests/console-screen.test.ts
```

The engine tests use a stand-in host: a fake `ssh` that answers `forge-host rpc`
and records each request. The screen tests cover its conversation,
navigation and terminal helpers.

### Work on the screen

The new console (`workstation/console/screen-next/`, see [The two consoles](#the-two-consoles)) is a module
of its own, written the same way and in components; `pnpm run check` and the imports test cover its folder, and
`pnpm run check:module` checks its module too.

The install **assembles** the new console: `screen-next/main.ts` and what it imports become one `main.js` (rolldown,
run in a process of its own by `install.ts`). A screen of the new console may import its own folder, `shared/`
(except what reaches `node:*`), the packages of the closed list `workstation/console/screen-packages.txt` (empty
today; a line is read by a human like a critical file, with its reason, its fixed version, its licence and pnpm's
protections held) and the app's modules (`herdr`, `gpui-kit`, `gpui-base`); never `engine/`, `node:*` or another
project. A refused import fails the install with `file:line: import "x" refused: why` and the chain of imports that
led there (`main.ts → shared/a.ts → shared/b.ts → node:fs`): change the last link. The assembled file is not
minified and each source file is announced by a `// path` line, so an error of the app leads back to the source. The
old screen below is still installed file by file.

The old screen is a Herdr App module (`workstation/console/screen/`), written in
TypeScript and installed as `.js` by `install.ts`: every `.ts` file under
`screen/` (except `bar/`, a mod of its own, and `icons/`, copied as they are)
is installed at the same relative place, types stripped, and its relative
imports written `./x.ts` are rewritten to `./x.js`. Today's screen is one file.
The rules for an agent or a person who changes it (the app's manual, what it
forbids, how a screen is split, what to put in a report) are in
[`workstation/console/CLAUDE.md`](../workstation/console/CLAUDE.md).
`tests/console-screen-imports.test.ts` refuses a value import out of the folder
of the old screen (the new console has the rule above).

`pnpm run check:module` installs the screen and the bar of the clone in a
throwaway home and runs `herdr-app check` on each mod: the module loads once,
without a window, and `init()` runs (the screen's starts with `if (checking())
return;`). It fails on a broken import or a throw at load, with the app's cause.
It does not check the layout, the later states or the look. Exit code: 0 when
every module passed, **and 0 when `herdr-app` is absent**, in which case it
says `non lancée : herdr-app est absent` and nothing was checked; 1 when the
install or a check failed. It is not part of `pnpm test`.

### The test console and the capture

`sh workstation/console/shot.sh console <state>... [--width 1440|960] [--out <folder>]` shows the screen of the
clone on sample data and takes a capture of it with `herdr-app shot`, without a
physical screen, for each state and each width. It prints one line per state and
width: `prise <path of the PNG>` or `non prise : <state> <width> : <why>`. It runs
a test console of its own, never the person's:

- a throwaway `HERDR_APP_HOME` marked with `.mission-control`, with the screen
  and the bar of the clone installed by `install.ts` (its optional third
  parameter, `engine`, is the script the layout names as the engine; the default
  stays `engine.sh`);
- the sample engine (`workstation/console/sample/`): it answers the reads the
  page makes at its start (`projects.list`, `issues.list`, `issues.show`,
  `missions.list`, `missions.show`, `team.list`, `host.size`, `agents.read`,
  `notebook.read`, `pilot.messages`, and the briefs of `sample/briefs.ts`: `briefs.local`, `briefs.deposited`, `briefs.search`, `briefs.diff`) from invented tickets (`data.ts`), built by
  the pure functions of `engine/from-runtime.ts` and served by `serve()` of
  `engine/daemon.ts`. It imports neither `engine.ts`, `forge.ts` nor `rpc.ts`, so
  no SSH, no `hosts.json`, no token and no host is reachable from it, and every
  other action gets one fixed refusal; nothing is written;
- `HOME`, `FORGE_CONSOLE_HOME` and `MISSION_CONTROL_HOME` point to an empty
  folder, the environment is built from nothing (`env -i`: no model token, no
  SSH agent), and the app's terminal core runs in a runtime folder of its own, not
  the machine's;
- a virtual display (`xvfb-run`), or the session's `DISPLAY` or `WAYLAND_DISPLAY`
  when `xvfb-run` is absent.

The states are the ones `shared.json` fixes before the app starts, so no click
is needed (`sample/states.ts`, one line per state): `issues`, `next` (the new
console on « À vous »), `start` (the page the real console opens on, waiting for
a Pilot terminal the test console does not have), one state per page of the new
console (`next.page`: `next-tickets`, `next-tickets-pilot`, `next-briefs`,
`next-team`, `next-notebook`, `next-hosts`, `next-project`, `next-brief-*`…) and
one state per tab of a ticket's page (`next.openAt`, `{ ticket, tab }`, read once
at the start: `next-ticket-development`, `next-ticket-qa`…). Every page and every
tab has at least one, and `workstation/tests/console-sample-states.test.ts` fails
when one is added without it. The sample data stresses the screen (`sample/stress-ticket.ts`:
a long title, counts of three digits, an agent's text of several lines with a
command, an empty list). Only what needs a gesture (a click, a dialog, a hover)
cannot be reached: `herdr-app do` has no command that clicks inside a mod.

- `all` takes every state. `--width` is `1440` or `960` (another value is refused);
  without it both are taken, on a virtual screen of that width each. `--out` is the
  folder of the PNGs (created; default: a new temporary one).
- The app reads its state at its start only, so it is started once per state and
  width (about 20 s each in a VM): take the states of your screen, not all.
- The app opens a window of `min(1280, width of the screen)` × 820 and has no
  option to size it: the « 1440 » capture is 1280 px wide (the maintainer accepted
  it, T-231), the « 960 » one is exact.
- Exit code: 0 every image taken; 2 one not taken because a program is absent
  (`herdr-app`, a virtual display), said `non prise : …` with no image; 1 one failed
  or a wrong argument (an unknown state, a width other than the two). A state that
  fails does not stop the others.

The capture is a picture of sample data, software-rendered (Mesa lavapipe); it
proves what the screen draws for that state in this rendering, not the look on
another machine or theme.

## Pilot conversation

`pilot.messages { host? }` reads the current conversation independently of a
ticket. Its reply has `data.host`, `session`, `accepts`, `truncated`, `messages`
and an optional `conversation` UUID. Keep the selected host and the UUID from
the reading under which the operator wrote the draft. After a fresh
`accepts: true`, pass both to `pilot.send { host, text, conversation }`. A new
UUID identifies a new conversation even if the terminal address is the same.
An older v1 reading or an unverifiable conversation may omit the UUID.
Each message has `text`, as the host stored it (the read-back of a send compares it with the typed text), and `shown`, the same text cleaned by the engine: a screen draws `shown` and never `text`.
Omitting the condition on send selects the current Pilot for legacy callers.

The engine sends `pilot.send` with the text and the conversation.
The host checks the launcher PID and Claude session, then rechecks the terminal
address, program, PID and status before invoking `hc send`. A startup retry
checks the same UUID again. While a conditional send holds the host lock, a
Forge command that would restart the Pilot (including `--fresh`) is refused
before replacing the terminal. In the other direction, a conditional send
during a restart or another conditional send is refused with `pilot_busy`. No
text reaches hc. Keep the draft and retry in a moment. A refused
opening with `fresh` is also `pilot_busy`.

hc 0.1.21 can guard the status at delivery for `idle` and `working`. For
`done`, it still protects dialogs. An external session replacement can occur
between Forge’s last identity check and the actual paste. This includes the
default draft wait of up to 60 seconds after the last keystroke. Further typing
extends it and `draft_wait` configures it. hc has no atomic PID or UUID
condition. For conditional sends, explicit `--fresh` restarts and Pilot actions
with a console deadline, Forge allows 120 seconds on the host for identity
checks, startup retries and draft waiting together. Plain manual sends and
notices can wait for a draft for longer. An implicit startup outside the
console waits for its initial terminal lookup and launch. Both the host Incus client and the hc
client in the control receive the remaining time. The host counts each
verb's budget from the moment it reads the request (300 s for `pilot.send`,
180 s for `pilot.open` and `pilot.start`), and stops five seconds before it
so that its answer leaves in time; the engine waits the budget plus a margin
for SSH. A host that does not answer is “L’hôte du runtime ne répond pas.”
for a read and `outcome_unknown` for a write.

Before submission, expiration releases the lock and returns `pilot_send_timeout`.
Once hc has received the request, its `--timeout` option applies only to
`--wait` after submission. hc exposes no cancellation receipt for a pending
paste. Expiration or a lost acknowledgment then releases the lock with exit 2
and `outcome_unknown`. A pending paste may still arrive. Once the lock is
released, another conditional send or `--fresh` can proceed while that paste
is waiting. Read the conversation and check the terminal draft before
resending or restarting.

The only successful `pilot.send` reply is `{ data: null }`. A refused
condition is a code of the protocol; the engine supplies a French
`error.message` and one of these `error.code` values.

| Code | Meaning |
|---|---|
| `pilot_conversation_changed` | A different conversation was verified. Read it again before composing a reply. |
| `pilot_conversation_invalid` | The supplied condition is not a session UUID. |
| `pilot_busy` | The Pilot lock is held. Retry in a moment. If it persists, check the PID in the host’s `agent-forge/api/pilot.lock/owner` under `XDG_DATA_HOME` (default `~/.local/share`). |
| `pilot_lock_error` | Forge could not acquire the host lock. Inspect `$XDG_DATA_HOME/agent-forge/api/pilot.lock` (default `~/.local/share/agent-forge/api/pilot.lock`). |
| `pilot_send_timeout` | The deadline expired before any submission could take effect. Retry in a moment. |

The content codes are `pilot_message_empty`, `pilot_message_too_long`,
`pilot_message_control`, `pilot_message_command`, `pilot_message_reserved` and
`pilot_message_markup`. The markup message explains how to write comparisons
with spaces, for example `if x < y and z > w then stop`. Session refusals use
`pilot_session_absent`, `pilot_session_blocked` or `pilot_session_unavailable`.
On `outcome_unknown`, refresh the conversation before resending.

A lost shell or a blocked dialog has `accepts: false`. A blocked Pilot whose
history cannot be verified returns `session: "blocked"` and an empty message
list. Answer the permission prompt or question in its terminal. An unverifiable
active session returns `error.code = "pilot_session_unverified"`.
Use `truncated` to indicate earlier history
outside the read window. Display messages
in the supplied order, using `who` to distinguish human, Pilot and forge
text. Each message also has `at` and `text`. An unreachable host returns a
read error. Reading takes up to 30 seconds and sending up to 300 seconds,
including hc’s default 60-second draft wait, startup retries and identity checks.
[Forge reading contract](reading.md), the data of `pilot.messages` and `pilot.send`

## Pilot menu actions

| Engine action | Payload | Successful reply in `data` | Host budget |
|---|---|---|---:|
| `briefs.push` | `{ host, folder, name? }`, or `{ host, brief }` (T-196) | `{ host, set, brief?, pilotNotified?: false }` | 180 s including verification |
| `briefs.list` | `{ host, set }` | `{ host, set, files: [{ path, bytes, text, modified? }] }` | 30 s |
| `missions.create` | `{ host, issueKey, fresh? }` | Mission with `host`, `issueKey`, `title`, and `stage` | 180 s, then two reads |

Pass the selected folder's absolute path on the operator's machine. Forge
uses the folder's lower-case name by default. Supply `name` for a folder such
as `Design notes`. On `error.code = "invalid_brief_set_name"`, offer a name field
and pass the correction in `name`. A push replaces that set's files and may put tickets that
reference changed briefs on hold. Forge identifies a local refusal before transfer
with `brief_push_refused`, and a host that holds a newer version of a brief
with `brief_stale`. After an ambiguous exit 1 the engine reads the selected
set once. A readable set and forge’s `brief_receipt_failed` diagnostic confirm
the host accepted the push before the local receipt failed. A previously
existing set alone leaves the result unknown. If the deposit returns `outcome_unknown`,
inspect the named set before sending the folder again. [Working with briefs](briefs.md)

A successful deposit with `data.pilotNotified: false` needs an operator notice.
Show that the set was deposited and ask them to tell the Pilot about the change.

The pages read through these actions. With an explicit `host`, each is one
request of the protocol and writes nothing. Without it, the engine first finds
the host, which reads `status` and can save the aliases (above).

| Engine action | Payload | Successful reply in `data` | Protocol verb |
|---|---|---|---|
| `briefs.sets` | `{ host }` | `{ host, sets: [{ set, files, bytes, modified, pilot }] }` | `briefs.list` |
| `briefs.file` | `{ host, path }` | `{ host, path, bytes, text }` | `brief.read` |
| `briefs.entries` | `{ host, set }` | `{ host, set, entries: [{ name, kind, files, main, annexes, state, tickets }], gone: [{ key, entry }] }` | `briefs.list`, `brief.read`, `tickets.list` |
| `briefs.tickets` | `{ host }` | `{ host, tickets: [{ key, title, status, paths }], unread }` | `tickets.list` |
| `team.list` | `{ host }` | `[{ name, kind, present, session, mission, orchestrator?, vm?, restart?, pilotStale?, pilotRestart? }]` | `status` (and `hello`, for the capability) |
| `agents.dropRestart` | `{ host }` | `{ dropped }` | `pilot.restart-drop` |
| `host.size` | `{ host }` | `{ executors, control, machine?, vm, repositories, packages, studio?, settings?, ciWrite?, command }` | `project.read` |
| `prepare.state` | `{ host }` | `{ host, supported, script, executors?, local }` | `hello`, `status`, and the command `forge project prepare show` |
| `hosts.state` | `{ unreachable? }` | `{ hosts: [card], station }` | none: the inventory (`hosts.json`), `last-update.json`, the engine's last readings, `git` on this machine's forge clone (no network), `limactl` for a Lima host named in `unreachable` |
| `marker.begin` | `{ slot }` | `{ path }` | none: a new launch of a terminal gesture (`slot` is `<kind>\|<key>`, only a key in the engine's index); the engine draws the token and gives the path the terminal's script writes (folder 0700 and file 0600 in the console's own folder); removes the slot's previous marker |
| `marker.address` | `{ slot, address }` | `{ ok }` | none: keeps the address Herdr gave the terminal, so a restarted console can ask whether it is alive |
| `marker.read` | `{ slot }` | `{ state, exit?, address? }` | none: `none`, `running`, `finished` (with the code) or `unknown`; reads at most 24 bytes of the marker and takes nothing but an integer |
| `hosts.detach` | `{ host }` | `{ host, hosts }` (the state of `hosts.state` again) | none: forgets an attached host on this machine (`forgetOnThisMachine`, what `forge detach` does; writes `hosts.json`, the host's folder, the SSH block and the pinned keys); refuses a host that is not attached and a Lima VM |
| `hosts.run-state` | `{ host }` | `{ host, run, blocks, lock, heldBy?, origin }` | `hello` and `status` (the host's lock) only while the shared connection is open; the connection is looked at (`ssh -O check`), never opened; reads the run's state file and the output of the command |
| `hosts.run` | `{ host, answers? }` | the same as `hosts.run-state`, the run started | none: starts `forge update --host <alias> --steps-file <file> [--answer <q>]…` detached, after the checks of `hosts.run-state` again; refuses with the code of what stops it (`dependencies_missing`, `other_clone`, `connection_closed`, `running_here`, `running_elsewhere`, `installed_elsewhere`); writes the host's `run.json` |
| `briefs-folder.list` | `{ host, path? }` | `{ host, path, shown, parent, entries: [{ name, briefs, markdown }], truncated }` | none: folder names of this machine under the home folder |
| `briefs-folder.choose` | `{ host, path }` | `{ host, path, shown, set }` | none; writes `briefs.folder` of that host in `hosts.json` (never `set` of an existing record) |
| `folders.list` | `{ host, repository, path? }` | `{ host, repository, repo, path, shown, parent, entries: [{ name, state, choosable }], truncated }` | `project.read` (the repository's name), and `git` in the folders listed |
| `clone.choose` | `{ host, repository, path }` | `{ host, repository, path, shown }` | `project.read`, `git`; writes `clones` of `hosts.json` |
| `ci.write` | `{ host, repository, ci: { command, timeoutSeconds? } \| null, from: { command, timeoutSeconds? } \| null }` | `{ host, repository, ci }` | `project.ci-write` (capability of the same name) |
| `prepare.send` | `{ host, repository, confirm?, fingerprint? }` | `{ host, repository, sent, folder, fingerprint, files, executors? }` | `hello`, and the command `forge project prepare send` |

`briefs.entries` has no verb of its own: it joins the set's files and the tickets
by the rule shared with `forge briefs entries` (`state` is `none`, `open` or
`done`; `main` is `null` for a folder with no recognised main text; `gone`
names the tickets whose entry the set no longer holds). On an older host whose
tickets do not name their briefs, `state` is `null` and the page shows the set
whole. An engine without the action does the same.

In `briefs.sets`, `pilot` counts the files the Pilot wrote in the folder that
no machine has pulled yet: the host keeps the count, for every machine. In
`briefs.file`, `path` is `<set>/<file>` and `text` is `null` for what forge
does not give (anything but valid UTF-8 text without a NUL byte, of at most 1 MiB). `briefs.tickets`
asks for the tickets in every status, done and cancelled included; each of
`paths` is `<set>/<file>`, and `unread` counts the lines without a `briefs`
field (an older host): the list may then be short. A ticket the host only
names in its `problems` is not counted. In `team.list`, the control's `mission` is always `null`.
In `host.size`, `null` in `executors` or `control` means forge leaves the value
to its default, or does not give it (a forge installed without a project).
From T-205 the reply carries what the Project page reads, all of it optional and none of it invented: each repository may
have `ci` (`{ command, timeoutSeconds? }`, from a host that announces `project.ci`), `lfs` and `specDir` (`null`: none), and the reply
`settings` (from a host that announces `project.settings`): `executors` `{ strict?, egressExceptions? }` (the number of exceptions,
never the list), `tickets` `{ connector?, prefix?, gitIdentity? }` (`gitIdentity` `{ name, email }`, or `null`) and `briefs`
`{ dir?, studio? { folder, set } }`. Each repository also has `clone` (T-205.3: the clone this machine registered in `hosts.json`, the home folder as `~`, cleaned and cut to 300 characters; absent when none; read, never written). Each field is kept alone, and only when it has the shape the host documents (a value out of it is
absent, never corrected); the texts are cleaned of control and invisible characters and bounded (a name 100, an email 200, a specs folder
200, the briefs folder 4096, the Studio folder 1000 characters). A host without the capability gives none of them, and nothing is read in its place: no token, key or egress entry
ever comes out of the host (docs/reading.md, `project.read`). `ciWrite` (T-206.3) is `true` when the host announces `project.ci-write`: the page then edits the CI itself. `command` is the argv of the Project page's « Ouvrir forge project »:
exactly `[<the console's forge>, "project", "--host", <alias>]`, written by the engine and checked again by the screen
(`terminal-argv.ts`, kind `project`: no ticket, no other word; one `forge project` terminal at a time).

`hosts.state` (T-210.2) is what the Hosts page reads of this machine's side of every host, and of this machine; it reaches no host and writes nothing
the machine keeps. A card holds the inventory's facts (`kind`, `attached`, the last deployed commit, the date of the last whole playbook, the briefs folder
and the repositories), `lastRead` (when the engine last read the host, with the version `hello` gave as text and as a commit, and the project's summary:
repositories, executors, mode), `lag`, and `update` (what `forge update` left in `last-update.json`, read again and cleaned; `unknown` when the file is missing or
the host is attached). `projects.list` and `host.size` keep `lastRead` in the console's own folder (`hosts-read/<host>.json`, mode 0600, written in one gesture,
bounded, removed when the machine forgets the host), never in the inventory. `lag` is `behind` with a count of commits (0: the same commit) only when the commit
last read is an ancestor of the tip of this machine's forge clone; `unknown` (not in the clone) and `different` (not an ancestor) carry no number; `null`: never read.
It is counted without network by `git-read.ts` (`behindCount`). `unreachable` names the hosts the screen found not answering: only a Lima one among them is asked of
Lima, once (`vm`: `stopped`, `running`, or `unknown` without Lima or answer). `station` gives the folder of this machine's forge (`~/…`, or `null` outside the home
folder: no path outside the home folder is ever given), its version, the distance to `origin/main` as the last fetch left it (never fetches), whether `node_modules`
is the one the lockfile asks for (pnpm's copy of the lockfile equals the checkout's), and `screen: null` (the assembled screen's version is unknown: nothing stamps it).

`prepare.state` reads the project's preparation script (T-169) and writes nothing. `script` is the version the host keeps
(`{ fingerprint, files }`, `null` for none; `supported: false` from a host without `project.prepare`). `executors`, absent when the team
cannot be read, counts the executors present (`present`) and how many played that version (`played`), failed it (`failed`) or are marked to
redo it (`redo`), and lists the rebuilds (`rebuilding`: `{ executor, state: "rebuilding", step, since }` or `{ executor, state: "queued",
behind, since }`). `local` says whether the `.runtime/prepare/` folder of a clone on this machine is that version: the clone's path is the one
`hosts.json` holds (`clones`, written by `forge install`, never here), the first clone by repository name that has the folder; `state` is
`no-clone` (none registered), `no-folder`, `unreadable` (a link, a path or a size the host would refuse: the folder is read as `forge project
prepare send` reads it, never followed through a link, never run) or `read` (`fingerprint`, and `same` when the host keeps a script).
The engine runs no `git` for it. On a host that does not know one of these verbs, the engine
says to run `forge update --host`.

**The clone on this machine (T-206.2).** `folders.list` is the picker of the Project page: it lists **one** folder at a time, from the home
folder (`path` omitted) or from a folder named by its absolute path, and nothing else. The path must be absolute, without a control
character, and its real path (`realpath`) must stay under the home folder: a link that leaves it is refused as a `path` and left out of
a listing (a link that stays is followed to its real folder). `entries` holds only folders, at most 200 by name order (`truncated` says
there are more); a hidden name, one over 120 characters or with a control or invisible character is left out, never cut. Each entry has a
`state`: `clone` (the top of a working tree whose `origin` names the project's repository, compared without regard to case: the main
working tree), `worktree` (another working tree of that repository), `other` (a repository with another or no GitHub origin) or `not-git`;
`choosable` is true for `clone` only. `repo` is the repository's GitHub name as the host's `project.read` gives it (`repository` must be one
of the project's). The picker opens no file: `lstat` looks for a `.git` in the folder itself (one inside a repository is not one), then git
is started with fixed arguments, `rev-parse --show-toplevel` (the top must be that folder) and `config --get remote.origin.url`, under the
options and the empty environment of `git-read.ts` (no hook, no file-system monitor, no pager, no filter, no `insteadOf`), with a time and
an output bound. `clone.choose` checks the folder again, on its own and whatever the screen showed (the same rules, and it must not be the
home folder itself): only a `clone` is recorded, as its real path, in `clones` of `hosts.json` (`setClone`: mode 0600, written atomically,
the rest of the file kept). Any other state is refused with a sentence, and nothing is written.

**Sending a version (T-206.2).** `prepare.send` sends the `.runtime/prepare/` folder of this machine's clone of `repository`
(the one `hosts.json` holds) by `forge project prepare send <folder> --json --host <alias>`, with the capability `project.prepare`. In two
steps: without `confirm` it reads the folder (as `forge project prepare send` does: no link, bounded, never run) and says what would go
(`folder`, `fingerprint`, the number of `files`; `sent: false`) without sending; with `confirm: true` and the `fingerprint` the maintainer was
shown, it reads the folder again and refuses with `stale` when its version is no longer that one, and otherwise sends and gives what the
host did with each executor (`executors`: the executors are redone one by one, those holding a mission when they are free). A command that
gives no line, or does not end, is an `outcome_unknown`. Nothing under `.runtime/` is written.

For `briefs.list`, `path` is relative to the set, `bytes` is the file size,
and `text` is a boolean. An empty set returns `files: []`. Omitting `set`
requests the host's inventory and returns `error.code = "brief_inventory_unavailable"`
with no brief command. The operator can find a set name with `forge briefs --host <host>`.

Opening a ticket normally keeps the Pilot's current conversation.
`fresh: true` stops that session and opens the ticket in a new one with
no previous conversation context. On the wire, `pilot.open` and `pilot.start`
with `fresh` cut nothing while the Pilot is working unless the caller also sends
`cut: true`: the answer is then `{ working: true }` and the caller asks the human
(the console already asked before `missions.create` with `fresh`, and sends `cut`). `pilot.open` first pushes the mirrors this machine can push (level 2, no agent), as
`forge pilot <ticket>` does; your SSH agent is forwarded only when a repository has no other way. A
repository that is not up to date does not refuse the opening: the answer's `warnings` carries a `pilot-mirror-stale` entry
naming it and the date of its last refresh. Only a repository with no mirror at all is refused.

If SSH disconnects during `missions.create`, the engine returns `outcome_unknown`.
Inspect the Pilot terminal before starting another fresh conversation.

## What the console still needs from forge

- Ticket creation from the screen: the protocol has its verb (`ticket.new`),
  and the screen does not call it yet.
- Timestamps and authors for requests.
- Pull request and CI states for reporting merge progress.
