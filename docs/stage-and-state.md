# Stages and states of a ticket

Two words say where a ticket is and who has to act. The host calculates them in one place, for the list and for the ticket read whole: `forge tickets`, `forge ticket` and the console show what it says, so they no longer each cross a status with half a dozen fields and give different answers.

Nothing is recorded, and the pause of an executor is calculated by the control, from the host's executor status (T-223): the host reads what the ticket already carries (its status, its preparation, its requests, its problems (the control's, not the host's alerts), its waits) each time you ask. The list of statuses does not change, and the old fields (`awaits`, `held`, `waiting`, `retained`, `mirrorWait`…) stay in the answers: [the fields](reading.md#forge-tickets---json-ticketslist) are in the reading reference.

## The stages

Where the ticket stands, in the order of its course.

| Stage | What it is |
|---|---|
| `request` | The ask, written and not yet opened: status `todo`, no preparation |
| `need` | The Pilot interviews you about the need (preparation phase `interview`) |
| `spec` | The spec is written or waits for your approval (`spec-writing`, `spec-review`) |
| `plan` | The split into sub-tasks is written or waits for your approval (`splitting`, `split-review`) |
| `ready` | The spec and the split in progress are approved, nothing is launched yet: it waits for your gesture that launches it ([the preparation](preparation.md)) |
| `development` | Status `dev`: executors work on the sub-tasks |
| `qa` | Status `qa`: the QA tests the whole stack |
| `review` | Status `human-review`: it waits for your review |
| `pull-request` | Status `pr-review`: its pull requests wait to be merged |
| `done` | Status `done` |
| `cancelled` | Status `cancelled` |

A ticket at the status `spec` **with no preparation** (prepared by talking to the Pilot in a terminal) is said to be at `spec`: a known limit. A status the host does not know has no stage.

## The states

One at a time. When several apply, the first in this list wins. There are four: the pause of a ticket is not a state of its own, it is the reason `paused` of `you` (the value `paused` that this list once held was never given by any read, so removing it changes nothing a station read).

| State | Meaning |
|---|---|
| `you` | You have to act, or you hold the ticket back (it is paused, or waits for your launch): a question, a request to complete, a spec or a split to approve, a prepared ticket to launch, an answer to a developer, the review, the merge, a ticket held after three QAs, a refused review to redeposit or discard, a problem only a gesture lifts |
| `replacement` | Its stack is put back on its base, by an agent (a replacement by the program is done within one turn of the host and is not seen) |
| `waiting` | Nothing for you to do: it waits for another ticket, for its repository mirror, for a free executor, or for an executor that is paused |
| `running` | The team works on it |

A ticket that is **done or cancelled has no state** (`null`), and neither has a ticket still only a `request`.

"Waiting for a free executor" is the ordinary case of a busy forge: a sub-task is ready and every executor is taken. It is not the problem `executor-down`, which says a free executor whose state is unknown and which a gesture lifts (`forge team up`): that one is `you`.

## The reasons

The reason is a code of a closed list, with at most one identifier (a ticket or an executor). It is never a text an agent wrote.

| State | Code | Meaning |
|---|---|---|
| `you` | `question` | a question of the Pilot waits for your answer, or a question that a research sub-task handed in with `done` ([T-144](tickets.md#the-questions-of-a-research-hold-the-rest-of-the-ticket-t-144)): the ticket is in `development`, and neither its next sub-task nor its QA starts until you answer |
| `you` | `spec-request` | **no longer produced** (T-165): tout answered, the Pilot goes on by itself and the ticket reads "the Pilot writes the spec". The code stays in the list a workstation accepts, so that an older one reads a ticket from before the update without error |
| `you` | `spec-approval` | a version of the spec waits for approval |
| `you` | `split-approval` | a version of the split waits for approval |
| `you` | `launch` | the spec and the split are approved: launch the ticket (`ready`) |
| `you` | `answer` | a developer's request waits for your answer |
| `you` | `review` | the ticket waits for your review |
| `you` | `merge` | its pull requests wait to be merged |
| `you` | `held` | held after three QAs, or a QA that named no defect |
| `you` | `refused-review` | a review you deposited was refused: redeposit or discard it |
| `you` | `paused` | you paused the ticket ([pause a ticket](tickets.md#pause-a-ticket)); this reason comes before every other, an open question included: answering does not make it start again. Its `stateSince` is the time of the pause |
| `you` | `change` | you asked a change of the spec or the plan after the launch ([change after the launch](tickets.md#change-the-spec-or-the-plan-after-the-launch)); the ticket's transitions are held until you decide, no mission is stopped. It comes after `paused` and before every other reason. Its `stateSince` is the time of the request |
| `you` | `pilot-silent` | the Pilot did not answer: forge typed its line three times (the first and two repeats) and no deposit came ([the Pilot's queue](reading.md#when-a-line-is-typed-to-the-pilot-t-1612)). Relaunch the Pilot (`forge pilot --fresh`) or do the gesture again: the ticket is back in the queue with a new count. It approves and launches nothing. Its `stateSince` is the time of the note |
| `you` | `pilot-stuck` | the Pilot's session stayed blocked (it waits for you) or unreadable for 30 minutes while tickets waited, and this one was the head of the queue. No line was typed. Look at the Pilot's terminal, then relaunch it or do the gesture again |
| `you` | `problem` | a problem that only a gesture of yours lifts ([the codes of a problem](reading.md#the-codes-of-a-problem)) |
| `replacement` | `by-agent` | an agent replays the stack (`by-program` is in the vocabulary, not given) |
| `waiting` | `ticket` + `id` | it waits for that ticket |
| `waiting` | `mirror` | its repository mirror lacks the merged work; the host refreshes it |
| `waiting` | `executor-free` | a sub-task is ready, no executor is free |
| `waiting` | `executor-paused` + `id` | the executor `id` is paused and holds a mission of the ticket (the control learns it from the executor status of the host, T-223; the host adds nothing to the state when it reads) |

For `you`, the first eight reasons and `held` are the values of `awaits` (with `held` first); `paused` and `change` are not (see `parked` and `changing` in [reading](reading.md#forge-tickets---json-ticketslist)).

Two reasons are what **you hold back**: `paused` and `launch`. The others are what forge asks of you (a question, an approval, the review, a problem). A reader tells the two groups by the code of the reason, with no field of its own, to put what is held back apart from what is asked. A ticket that is held back does not count in the time a ticket waits for you: its `waitingSince` is `null`, and the time of the pause is `stateSince`. A station shows a code it does not know as it is: a newer host may add some. An older station reads `pilot-silent` and `pilot-stuck` as any lowercase code: it does not refuse the reading, and shows them as they are.

## Since when

For `you` the date is the one of `waitingSince` ([since when](reading.md#since-when)): a time forge wrote, never one an agent wrote. In the other states it is empty.

## What each reader does

- `forge tickets` and `forge ticket` show the stage and the state the host gives, after the readings they already made; against a host that does not give them they print what they printed before.
- The console takes its stage and what waits for you from them when they are there, and keeps its own calculation against a host that does not give them. A `todo` ticket you opened in the console, which the host has not moved yet, stays "being prepared" there.
- A station checks the form of the stage, the state and the reason before it shows them: a word is lowercase letters and hyphens, and the identifier is a ticket's or an executor's. An answer that fails the check is refused (`forge … update forge on both sides`), as for the other fields.
