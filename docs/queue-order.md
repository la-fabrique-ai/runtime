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

The options that follow in this ticket family (chaining, "pass now") are described
on this page when they land.
