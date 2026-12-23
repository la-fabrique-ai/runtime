# The order of the queue

When an executor is free and several things could use it, the orchestrator picks
by one order, the same for every kind of work. It is the order of the hand-out:
it decides what starts next, never what stops (a mission that runs is not taken
back for a more urgent one).

## The ranks

Work is sorted by rank first, whatever its priority:

1. **Replacements given to an agent.** A branch the program could not replace
   alone (a conflict) goes to an agent. Everything in it is already decided and
   the operation is short, so it goes first.
2. **QA** of a ticket whose sub-tasks are all done, then the **re-checks** of a
   ticket already reviewed whose base moved. The ticket is finished: it must not
   drift while others start.
3. **Tickets already begun**: a fix, a resume after an answer, the next
   sub-task of a ticket with work done. All are at the same level.
4. **New work**: the first sub-task of a ticket that has not started.
5. **The notebook consolidation**, last. Nothing hands it out yet: the rank is
   written and empty.

## Inside a rank

1. The **effective priority**, 1 (most urgent) to 4, then 0 (none). A ticket
   that others wait for takes the most urgent priority among its own and theirs
   (see [A ticket's life](tickets.md)).
2. For begun tickets only, the ticket with **the fewest sub-tasks left** first:
   what is close to done is finished.
3. The **oldest ticket**: the lowest number (`T-9` before `T-20` before `T-100`).

## What follows

- A ticket sent back from review is a ticket begun (its fix is work on a ticket
  with work done): the old rule "a ticket sent back before one never reviewed"
  is the rank 3, and no longer a criterion of its own.
- The effective priority is only read, never written; the Pilot's `priority`
  verb and `forge ticket <id> priority` change the number, and the new order
  counts at the next hand-out.
- The order is one function (`queueOrder`, `containers/control/src/orchestrator/rule.ts`);
  the lists of candidates (replacements, QA, re-checks, sub-tasks) no longer sort
  on their own.

## Chaining: an option of the ticket

A ticket that waits for **one** ticket of the **same repository** can start from the top
of that ticket's stack instead of waiting for its merge (see
[A ticket's life](tickets.md#starting-from-the-branch-of-the-ticket-it-waits-for)).
When it may start from it is the choice of the human:

- **By default** the ticket starts once the review of the other ticket is validated: the
  other ticket is **delivered** (`pr-review` or `done`, after `forge ship`). While it is in
  `human-review`, the ticket stays held back (`waits for T-3 human-review`). In contributor
  mode, where the pull request is opened before the review, `pr-review` is still the
  closest thing the ticket says: the repository setting is not a flag of the ticket, so
  forge cannot tell a review validated from a pull request merely opened.
- **With the option "chain"** the ticket starts as soon as the QA of the other ticket
  has passed (`human-review`, `pr-review` or `done`), as forge did before the option.
  The price: a review that changes the ticket below makes forge replace the tickets
  stacked on it (a replacement, then a new QA).
- A ticket **already begun** on the branch of another stays there, option or not.

`forge ticket <id> chain on|off` sets or removes the option, **on that ticket only**.
It is a gesture in two steps, as `forge ticket <id> merged` is: it first says what it
would change (the ticket starts now, will start at the QA of the other, or goes back to
waiting for its delivery) and its price, and asks; a no changes nothing. The option is
kept on the ticket with its author and time (`chain` in [reading](reading.md)), and
`forge ticket <id>` says when it is set. Only the human's channel carries the gesture: the
Pilot and the executors have no verb that sets it.

### What it changes at night

Without the option, a ticket put on another does not advance until you have delivered the
first. That ends the night effect where a chain of tickets ran to its end on QA alone. To
keep it, **set the option on each ticket of a night's chain** before you leave
(`forge ticket T-12 chain on`). Setting it when a brief is sent, on all its tickets, is not
built yet: it follows in a small ticket, on the mechanism of the options set at the sending
of a brief.

The "pass now" gesture is described on this page when it lands.
