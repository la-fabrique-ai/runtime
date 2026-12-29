# Preparing a ticket: approve, then launch

Every ticket goes through one preparation, wherever you open it: in the Pilot's terminal (`forge pilot`), in the console or in the loop of `forge`. It that keeps everything on the ticket: the Pilot's questions and your answers, the versions of the spec and of the split, and who approved what. Nothing leaves for development until you make the last gesture.

## One preparation for every ticket

The preparation opens at the first `open` of the Pilot (`forge-team open <id>`: a `todo` ticket becomes `spec` with its preparation in the phase `interview`), at the creation of a ticket from a brief (the Pilot's `create-tickets` opens each ticket it creates or takes up), or at your own gesture (**Prepare the ticket**, `ticket.prepare`, for a ticket created without a brief); replayed, any of them changes nothing. The Pilot then deposits its questions, the spec and the plan by the same verbs (`ask`, `propose-spec`, `propose-split`) whether you talk to it in its terminal or on a screen, and all of it is kept on the ticket. What you say only in the terminal is not recorded: what counts goes through a verb of the Pilot or a gesture of yours.

The Pilot's channel has **no verb that creates the stack, approves a version, launches, or answers a request in your place** (`create-stack` and `answer-request` are removed), and **no mission file is written by the Pilot before the launch**: `write-mission` and `cancel-subtasks` do not exist: after the launch too, what a mission reads comes from a version you approved (a change is asked by your gesture, then deposited as a new version). Before the launch, `spec.md` comes from the version you approved, `answers.md` from your answers (written by forge when the Pilot deposits the spec), and `split.md` from the launch. An answer counts only when you give it by a gesture: if you answer in the Pilot's terminal, it tells you to answer with the gesture.

A ticket that was in `spec` without a preparation when the update came (opened by the Pilot before T-133, its files written by hand) gets a preparation in `interview` at its next `open`; the mission files it already holds stay as they are, and the preparation starts over from the questions.

## The Pilot's queue

When several tickets wait for a deposit of the Pilot (questions, the spec, the split, or a new version after a change you asked), they form a queue that is **calculated from the tickets at each reading**: nothing is kept for it. The order is the ticket's priority first, then the oldest wait, then its number, never what the Pilot says. Each ticket in the queue reads "waits for the Pilot, rank n" (`forge tickets`, `forge ticket <id>`, `forge-team tickets`, the console); rank 1 is the next. Only a deposit (`ask`, `end-interview`, `propose-spec`, `ack`, `propose-split`, or a new version for a change) takes a ticket out of it: a Pilot that reads a ticket with `forge-team inbox` and stops without a deposit leaves it in the queue, and is no longer shown as "working" for it without limit. A ticket you paused, and a ticket waiting for your answer, are not in the queue. See [the Pilot's queue](reading.md#the-pilots-queue) for the fields.

Forge types the line that wakes the Pilot only when its session is at rest, for one ticket at a time (the head of the queue), so that no request interrupts a turn and none is lost: your gesture is applied at once and its line waits its turn. A request that stays without a deposit is given again after 10 minutes of rest, twice at most; then the ticket is **to you** with the reason `pilot-silent`. A session blocked or unreadable for 30 minutes gives the head back with `pilot-stuck`, one ticket per delay. The rule, its delays and its notes are in [when a line is typed to the Pilot](reading.md#when-a-line-is-typed-to-the-pilot-t-1612).

The other lines forge has for the Pilot (a ticket back in review, fixes created or refused, a change from the Studio, peer comments, a changed brief, the opening of the Pilot, a memory kill, the pause and resume of a ticket) follow the same rule through **one queue of lines**: none is typed into a turn in progress, one is typed at a time when the Pilot is at rest, and only once no ticket waits for a deposit. The queue is bounded and never keeps the same line twice; each line carries only values checked by a fixed schema, never a text of an agent, of a brief or of a ticket ([the other lines of forge](reading.md#the-other-lines-of-forge-t-1613)). One line is one ticket: the Pilot finishes its turn with its verb before it takes anything else.

## The three gestures

Three gestures of yours, distinct, each at a version it names:

1. **Approve the spec**, at its version (`ticket.approve`, file `spec`). The approved spec becomes the ticket's `spec.md`, and the Pilot writes the split.
2. **Approve the split**, at its version (`ticket.approve`, file `split`). The plan is kept, **nothing is created**: the phase stays `split-review`. You can prepare a ticket in the evening and decide its departure the next day.
3. **Launch** (`ticket.launch`; `forge ticket <id> launch`). The runtime writes `split.md`, creates the sub-tasks of the approved split, sets the ticket `dev` and the phase `launched`. It asks for no confirmation: a launched ticket is paused or cancelled.

A version that is no longer the last one is refused when you approve it (`stale`, and the message says a newer version exists): read it again. Launching is refused while the spec or the split in progress is not approved. Asking for a change of the spec after the split was approved sends the preparation back to writing the spec: the new spec and the new split come back to you, and the ticket is no longer ready.

## A new version during the review

In `spec-review` the Pilot may deposit `propose-spec`, and in `split-review` `propose-split`, with the note that is required as in the writing phases (one line, 1000 bytes at most; a deposit without it is refused). The phase does not move, no trace of a gesture of yours is written (no change request, no approval, no answer), and the Pilot is not put back in the queue of what it owes. `propose-spec` stays refused in `split-review`, and in `interview` unless the interview is ended with no question open (see below), `propose-split` in `spec-review`, `ask` in both reviews, and nothing opens after the launch except what [a change after the launch](tickets.md) allows.

- **Never approved alone.** The option to approve (and, for a split, to launch) is not applied to a version deposited in the review: it stays ticked for the next version deposited in the writing phase. A split deposited over an approved split is born unapproved: the ticket is no longer `ready`.
- **The screen says it.** The version read carries the optional `depositedInReview` ([reading](reading.md)): `forge ticket`, the review of the version in the loop of `forge`, and the console say that the last version was deposited by the Pilot during the review, with its note as a text of the agent. The gesture "Ask for a change" stays, for when you are not in the terminal.
- **The bound.** At most 3 versions per file (`REVIEW_DEPOSITS_MAX`) deposited in the review since the last trace that only your channel writes: an approval by a gesture (not the option's), a change request, an answer, a comment, a precision. The Pilot has no verb that writes any of these (its `comment` writes under `pilot`, its approvals do not exist, `answer` is yours). Forge counts the deposits by a note of its own on the ticket (`[forge review-deposit] <file> <n>`, written under the orchestrator's name, which the Pilot cannot write); a deposit over the bound is refused (`refused`) with a message that tells the Pilot to ask you for a gesture on the screen.

## The stage "ready"

Between the second and the third gesture the ticket is at the stage `ready`, the state `you`, the reason `launch` ([stages and states](stage-and-state.md)): the spec and the split in progress are approved, the phase is not `launched`. The phases do not change: `ready` is read from the versions (their approval) and the phase `split-review`.

## A launch that was cut

If the orchestrator stopped while a launch was under way (the stack created, the ticket gone on, the phase not yet `launched`), launching again finishes what is missing and creates no sub-task twice. A ticket already launched answers `already` with its sub-tasks.

## A question has a type, an answer is a gesture

A question can carry a **type**, optional, from a closed list: `functional` (what the product does for a user), `technical` (how it is built) or `security` (what a hostile actor gains, what a secret exposes). The one who asks gives it: the Pilot in the `type` of a question of `ask`, an executor with `forge-team ask --type <type>`. Without a type the question has none. Any other value, a free text included, is refused (by the Pilot's channel, and by the host for an executor). The readings give it (`type` of each question and request, `null` without one; [reading](reading.md)), and the answers file a mission reads names it.

An answer counts only when you give it by a gesture: the console, the loop of `forge` or `request.answer`. If you answer in the Pilot's terminal, the Pilot does not write it on the ticket; it tells you to answer with the gesture.

A ticket base that does not know the type keeps the question and gives it back without a type ([connector](connector.md)).

## Where the gestures are

- the protocol: `ticket.approve`, `ticket.launch` ([reading](reading.md)); a host announces the second with the capability `ticket.launch` in `hello`, and a host without it launches when the split is approved, as it did;
- the loop of `forge`: the menu offers **Review the split** (approve, ask for a change) then **Launch the ticket**; the command `forge ticket <id> launch` ([commands](commands.md));
- the console: `plan.launch` approves the split, `plan.start` launches ([console](console.md)).

The Pilot has none of these gestures: its channel cannot approve a version, create the stack or launch.

## Everything answered: the Pilot goes on alone (T-165)

There is no gesture to ask for the spec any more. What holds a ticket in the interview is **a question without an answer**, nothing else. When the last open question gets its answer, the Pilot is woken (as at every answer) and goes on by itself: it asks other questions, or it ends the interview (`end-interview`) and deposits the spec (`propose-spec`) in the same turn. The ticket stays in the `interview` phase until the spec is deposited; then it goes to `spec-review` and waits for your approval (or for the option you ticked).

`propose-spec` is accepted in the `interview` phase **only when the interview is ended and no question is open**; otherwise it is refused, and the message says which. The guard is at the deposit itself: `ask` can publish a question again after the interview was ended, which takes the end back and holds the spec again. A Pilot that ends the interview and stops before depositing is given its line again like any other deposit it owes.

**The answers file.** `answers.md` is written by forge, at the deposit of the spec, from the answers recorded at that moment (the same text as before): the Pilot writes nothing in it, and no text of the Pilot goes into it. An answer can be changed by the same gesture as long as the spec is not deposited (even after the interview was ended); the Pilot is woken at each answer, and the file written at the deposit shows the answer as changed. Once the spec is deposited, an answer is refused: ask for a change on the spec.

**What the ticket says.** While a question is open the ticket is yours (`you`, `question`). After the last answer the Pilot works (it may still ask other questions), and once it ended the interview it "writes the spec" (`on: spec` in the Pilot's state). The wait `spec-request` ("waits for you to ask for the spec") is no longer produced; a ticket that was stopped there when this came is now the Pilot's, in its queue, and gets its line with no gesture.

**`ticket.spec-request` is retired.** The host no longer offers it in `actions`. The verb stays accepted for an older workstation: it answers without error (`already`), writes no file, changes no phase, and stays reserved to your channel (refused to the Pilot and the missions). It will be removed for good once no known workstation sends it any more; no date is set. No capability names it, none is needed: a workstation that does not see it in `actions` simply has no gesture to show.

## A spec with no question is deposited without a request

When the Pilot asks no question on a ticket, there is nothing to fix: it ends the interview and proposes the spec in the same turn. The `answers.md` file is not written (there is no answer).

Forge decides this by itself, with no argument from the Pilot: the ticket has **no request without a sub-task, answered or not**, and **`ask` never published a question**. When `ask` publishes a question, forge writes a note of its own on the ticket (author `orchestrator`, first line `[forge asked]`) that the Pilot cannot write or remove. When the door is used, forge writes a second note (first line `[forge spec-without-question]`), and the readings say it in one line (`forge ticket`, `ticket.read`'s `preparation.spec.withoutQuestion` and `notice`, the console), never in the Pilot's words.

## Three options, ticked in advance

You can tick in advance what you let through without you. Three options, unticked by default, on a ticket or on the briefs you send:

- **Approve the spec** and **approve the split**: the version the Pilot deposits next is approved by forge. The option holds for **one version**: it approves it, then unticks itself; the next version (after a change you ask for, say) comes back to you unless you tick again. An option does not approve a version that is already waiting: that one is yours.
- **Launch**: the ticket is launched as soon as the spec and the split in progress are both approved, whether by your gesture or by an option. Ticked on a ticket that is already `ready`, it launches at once. If the launch is refused (a base the mirror does not have, say), the approval stays and the ticket stays `ready`: launch it by the gesture.

With the three ticked, a ticket goes from its request to the development with no approval and no launch gesture (the Pilot goes on by itself once every question is answered, see above).

**What an option lets through is a text an agent wrote and no person read.** The Pilot deposits the version, forge approves it. So a version tells how it was approved, in every reading (`forge ticket <id>`, `ticket.read`, the Pilot's `inbox`):

- by a gesture: who gave it and when (`approval.kind: "gesture"`);
- by an option: the name reserved to forge (`forge-auto`), who had ticked the option, and a `notice` that says in plain words that nobody read the text first (`approval.kind: "automatic"`).

The review report says it too, in **Needs your attention**, for each version an option approved.

**Who ticks.** Only your channel: `ticket.option` (`forge ticket <id> option <approve-spec|approve-plan|launch> <on|off>`), or `forge briefs push --approve-spec --approve-plan --launch` for the tickets that come from the briefs sent ([briefs](briefs.md)). The Pilot and the executors have no verb that ticks an option, approves a version or launches. The name `forge-auto` is refused to you by the channel and by the protocol, and a gesture is never recorded under it: an automatic approval and a gesture cannot be mistaken for each other. Each option keeps who ticked it and when (`ticket.read`, `ticket.options`). The text of a brief ticks nothing: the options of a brief are a parameter of its sending, kept by the host outside the brief files. They hold for the text that was sent: a brief rewritten since gives its tickets no option, and an option is spent once, by the tickets of the first `create-tickets` that cites the brief ([briefs](briefs.md)).

**A tool that does not keep options.** The options are optional fields of the connector ([connector](connector.md)). With a ticket base that does not keep them, nothing is ticked, nothing is approved or launched alone, and ticking an option is refused with a message that says so; the options a brief was sent with are not applied to its tickets, and the orchestrator's log says it.

