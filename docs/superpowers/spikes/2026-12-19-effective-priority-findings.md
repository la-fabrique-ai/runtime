# T-79.1 — Effective priority: where the order is computed (findings, no code)

## 1. Where the order is computed today

Hand-out (orchestrator, one tick):
- `containers/control/src/orchestrator/rule.ts:175-179` `byPriority(items, reviewed)`: the only sort. Key `priority === 0 ? 5 : priority`, then a reviewed ticket first; stable, so ties keep the connector's order.
- Used twice in `tick.ts`: QA candidates `tick.ts:951`, dev candidates `tick.ts:995` (`candidates(byPriority(...))`). Both take `ticket.priority` (own priority) straight from the ticket.
- The tick only reads tickets `dev` and `qa`: `tick.ts:669` `listTickets({ status: ["dev","qa"] })` builds `picture`. A waiter in `todo`/`spec`, or a waited ticket in `done`/`cancelled`, is not in `picture`. `retainedByWaits` already re-reads all tickets (`tick.ts:508`, `listTickets({})`), so a full listing per tick is an existing pattern.
- The connector's own listing order (`containers/control/src/tickets/markdown-base.ts:307` `sortKey`, same 0→5 rule) is the tie-break base; it is not the effective order.

Display (`forge tickets`, console):
- `workstation/src/commands/ticket/list.ts:11,27` re-sorts on the workstation: own `priority` (0→5), then ticket number. It is a second, separate copy of the rule (not `byPriority`: no reviewed tie-break either).
- Console: no sort on priority found; `workstation/console/engine/from-runtime.ts:72` only passes `priority` through; the order is the host's list order. `forge ticket` prints `P${t.priority}` at `workstation/src/commands/ticket/show.ts:62`.

## 2. What the protocol already carries

- `StatusTicketLine` (`shared/src/workstation-api/results.ts:172-177`): `priority: number` and `dependsOn?: { id, status, satisfied }[]` (built by `waitLines`, `shared/src/ticket/depends.ts:44`, filled at `containers/control/src/orchestrator/channel.ts:763`). Mission/ticket reading carries both too (`host/src/workstation-api/reads.ts:300,314`).
- `dependsOn` is the forward edge only (what a ticket waits for). The effective priority needs the reverse edge (who waits for me), which is derivable from the same list: invert `dependsOn` across the lines.
- Limit: `forge tickets [status…]` can be filtered by status; a waiter outside the filter is not in the reply. `channel.ts:722-725` already widens to the whole base for waited tickets, not for waiters. So the workstation cannot always compute the effective priority alone from a filtered reply.

Conclusion: a pure function in `shared/` (input: tickets with `id`, `status`, `priority`, `dependsOn`; output: per ticket effective priority + source ticket) works for both sides, and needs no new field **if** the poster reads all the unfinished tickets. Two ways:
  a. (Pilot's default) the workstation applies the function to what `status` returns, no new field, no capability. Accurate for an unfiltered `forge tickets`; with a status filter, or for `forge ticket <id>`, a waiter outside the reply is unseen → the display shows own priority (never wrong, only less informed).
  b. An optional `effectivePriority?: { priority, for }` on `StatusTicketLine` / the ticket reading, filled by the host from the full list, announced by a named capability (`*.capabilities.ts`) and written in `docs/reading.md`; old host → own priority. Exact for filtered reads and for the console.
  Recommendation: a (the spec's default stays valid for the orchestrator and the unfiltered list); (b) is only worth it if the human wants filtered reads and `forge ticket` exact. The spec does not contradict the finding, so no `forge-team ask`.
- The orchestrator side needs no protocol: it calls the same function on `listTickets({})`.

## 3. How a satisfied or lifted wait reads

- Satisfied: waited ticket status `done`, nothing else (`depends.ts:46-47`, `waits.ts:3`, `waitsOf` `waits.ts:15-22`). Cancelled waited ticket: not satisfied, and the ticket is stopped with a question (`tick.ts:482`), so a cancelled ticket must give nothing. A missing waited ticket: status `unknown`, never satisfied.
- Lifted: the wait is removed from `dependsOn` (`channel.ts:449-486` `setTicketDependsOn`); nothing else to read.
- For the rule "a waiter gives its priority to the ticket it waits for, as long as it waits": edge `waiter → waited` counts when the waiter is not `done`/`cancelled` and the waited ticket is not `done`; waited `done` gives nothing back (nothing to hand out). Loops: refused at creation (`depends.ts:21-33`) but the base may still hold one (hand-edited); the computation must mark visited tickets and report it as a problem (`problems` in `TickReport`, shown by `forge-team problems`/`forge tickets`).

## 4. Effect on today's order (who goes before whom)

Today: key = own priority (P1<P2<P3<P4<none), then reviewed first, then connector order. A P1 ticket waiting for a no-priority ticket: the waited ticket sorts last (key 5) in `byPriority`, so it starts after every prioritized ticket; the P1 ticket is retained (`retainedByWaits`, `tick.ts:503`) until then.

With effective priority: the waited ticket takes P1 (or the most urgent of its waiters, directly or by chain, e.g. T-70 (P2) → T-68 (none): T-68 is P2 "for T-70") and sorts with the P1s: it goes before any ticket of own priority ≥ 2 and, at equal effective priority, by the reviewed rule then connector order. Only tickets that are waited for change place; the waiter itself is unchanged (it does not go before its wait). Priority 0 never beats 1–4; a lone ticket with no priority and no waiter stays last.

## Consequence for sub-task 2 and 3

- Sub-task 2: `shared/src/ticket/` pure function (e.g. `priority.ts`) used by `byPriority`, fed by a `listTickets({})` in the tick (the `picture` holds dev/qa only); loop → problem.
- Sub-task 3: `workstation/src/commands/ticket/list.ts` must stop re-sorting with its own copy, and use the same function; the filtered-read limit above decides if (b) is needed.
