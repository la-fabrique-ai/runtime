# Preparing a ticket: approve, then launch

Every ticket goes through one preparation, wherever you open it: in the Pilot's terminal (`forge pilot`), in the console or in the loop of `forge`. It that keeps everything on the ticket: the Pilot's questions and your answers, the versions of the spec and of the split, and who approved what. Nothing leaves for development until you make the last gesture.

## One preparation for every ticket

The preparation opens at the first `open` of the Pilot (`forge-team open <id>`: a `todo` ticket becomes `spec` with its preparation in the phase `interview`), or at your own gesture (**Prepare the ticket**, `ticket.prepare`); replayed, either changes nothing. The Pilot then deposits its questions, the spec and the plan by the same verbs (`ask`, `propose-spec`, `propose-split`) whether you talk to it in its terminal or on a screen, and all of it is kept on the ticket. What you say only in the terminal is not recorded: what counts goes through a verb of the Pilot or a gesture of yours.

The Pilot's channel has **no verb that creates the stack, approves a version, launches, or answers a request in your place** (`create-stack` and `answer-request` are removed), and **no mission file is written by the Pilot before the launch**: `write-mission` is refused until the ticket is launched (then it stays for a spec that a review changes, for the answers file that the review completes, and for a ticket that a changed brief stops). Before the launch, `spec.md` comes from the version you approved, `answers.md` from your answers (written when you ask for the spec), and `split.md` from the launch. An answer counts only when you give it by a gesture: if you answer in the Pilot's terminal, it tells you to answer with the gesture.

A ticket that was in `spec` without a preparation when the update came (opened by the Pilot before T-133, its files written by hand) gets a preparation in `interview` at its next `open`; the mission files it already holds stay as they are, and the preparation starts over from the questions.

## The three gestures

Three gestures of yours, distinct, each at a version it names:

1. **Approve the spec**, at its version (`ticket.approve`, file `spec`). The approved spec becomes the ticket's `spec.md`, and the Pilot writes the split.
2. **Approve the split**, at its version (`ticket.approve`, file `split`). The plan is kept, **nothing is created**: the phase stays `split-review`. You can prepare a ticket in the evening and decide its departure the next day.
3. **Launch** (`ticket.launch`; `forge ticket <id> launch`). The runtime writes `split.md`, creates the sub-tasks of the approved split, sets the ticket `dev` and the phase `launched`. It cannot be undone.

A version that is no longer the last one is refused when you approve it (`stale`): read it again. Launching is refused while the spec or the split in progress is not approved. Asking for a change of the spec after the split was approved sends the preparation back to writing the spec: the new spec and the new split come back to you, and the ticket is no longer ready.

## The stage "ready"

Between the second and the third gesture the ticket is at the stage `ready`, the state `you`, the reason `launch` ([stages and states](stage-and-state.md)): the spec and the split in progress are approved, the phase is not `launched`. The phases do not change: `ready` is read from the versions (their approval) and the phase `split-review`.

## A launch that was cut

If the orchestrator stopped while a launch was under way (the stack created, the ticket gone on, the phase not yet `launched`), launching again finishes what is missing and creates no sub-task twice. A ticket already launched answers `already` with its sub-tasks.

## Where the gestures are

- the protocol: `ticket.approve`, `ticket.launch` ([reading](reading.md)); a host announces the second with the capability `ticket.launch` in `hello`, and a host without it launches when the split is approved, as it did;
- the loop of `forge`: the menu offers **Review the split** (approve, ask for a change) then **Launch the ticket**; the command `forge ticket <id> launch` ([commands](commands.md));
- the console: `plan.launch` approves the split, `plan.start` launches ([console](console.md)).

The Pilot has none of these gestures: its channel cannot approve a version, create the stack or launch.
