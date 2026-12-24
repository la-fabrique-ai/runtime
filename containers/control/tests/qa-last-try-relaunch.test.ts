// T-155, sous-tâche 1 : le troisième refus de la QA produit le dossier quand même, et l'humain relance avec une consigne.
// Règles 3 (machine à états : le compte, la retenue, la relance) et 1 (le geste n'est qu'à l'humain). Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Connector } from "../src/tickets/connector.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { dossierOf } from "../../../shared/src/ticket/dossier.ts";
import { relaunchesOf, RELAUNCH_CLOSE, RELAUNCH_OPEN } from "../../../shared/src/ticket/relaunch.ts";
import { heldCause, verdictsOf } from "../../../shared/src/ticket/verdicts.ts";
import { reviewOf } from "../../../shared/src/ticket/review.ts";
import { backInQa, finished, inQa, turn } from "./orchestrator-tick-helpers.ts";

type Reply = { ok: boolean; error?: string; code?: string; [k: string]: unknown };
const as = (d: ChannelDeps, who: "human" | "pilot", req: object) => handleChannel(d, JSON.stringify(req), who) as Promise<Reply>;
const channelOn = (tickets: Connector, host: unknown): ChannelDeps => ({ tickets, problems: () => [], log: () => {}, host } as unknown as ChannelDeps);
const KO = (text: string) => ({ verdict: "ko" as const, defects: [{ subtask: "T-2.1", text, reason: "unmet" as const }, { subtask: "T-2.1", text: `${text}, again` }] });
const PIECES = {
  summary: "Adds a column.", deliveryNotes: [], humanTests: [{ run: "forge tickets", expect: "a column" }], frameGap: "Nothing.",
  prs: [{ subtask: "T-2.1", title: "feat: one", body: "Body one" }, { subtask: "T-2.2", title: "feat: two", body: "Body two" }],
};
const comments = async (tickets: Connector) => (await tickets.listComments({ ticket: "T-2" })).comments;

// Deux refus de suite, puis le troisième (celui du dernier essai) rendu avec `third`.
async function heldAfterThree(third: Parameters<ReturnType<typeof inQa> extends Promise<infer R> ? R["host"]["qaDone"] : never>[1] = KO("three")) {
  const f = await inQa();
  await f.tickets.setTicketStatus({ id: "T-1", status: "todo" });
  for (const text of ["one", "two"]) {
    f.host.qaDone("a", KO(text));
    await turn(f);
    await backInQa(f.tickets, f.host);
  }
  f.host.qaDone("a", third);
  await turn(f);
  return f;
}

test("the QA of the third refusal in a row is told it is the last try; the first two are not", async () => {
  const { tickets, host, cursor } = await finished("qa");
  await turn({ tickets, host, cursor });
  assert.equal(host.assigned.at(-1)!.mission.lastTry, undefined);
  // Two refusals that made fixes are behind the next QA.
  const f = await finished("qa");
  for (const [n, issue] of [[1, "fixes"], [2, "fixes"]] as const) {
    await f.tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", subtask: null, text: `[forge qa] ko event ${n}: ${issue}\nSub-tasks done when decided: 2.` });
  }
  await turn(f);
  assert.equal(f.host.assigned.at(-1)!.mission.lastTry, true);
  assert.match(f.host.assigned.at(-1)!.mission.instruction, /last try/);
  // One refusal behind it: not yet.
  const g = await finished("qa");
  await g.tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", subtask: null, text: "[forge qa] ko event 1: fixes\nSub-tasks done when decided: 2." });
  await turn(g);
  assert.equal(g.host.assigned.at(-1)!.mission.lastTry, undefined);
});

test("the third refusal holds the ticket for the human and keeps the pieces it carried: dossier and pull request texts", async () => {
  const { tickets } = await heldAfterThree({ ...KO("three"), ...PIECES });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review");
  const cs = await comments(tickets);
  assert.equal(verdictsOf(cs).at(-1)!.outcome, "held for the human");
  assert.equal(dossierOf(cs)?.summary, "Adds a column.");
  assert.equal(cs.filter((c) => c.text.startsWith("[forge pr] T-2.")).length, 2);
  const review = reviewOf(cs)!.text;
  assert.doesNotMatch(review, /could not produce/);
  assert.equal(heldCause((await tickets.getTicket({ id: "T-2" })), cs), "three-refusals");
});

test("without the pieces the ticket goes to the human all the same, and the gap is named under Needs your attention", async () => {
  const { tickets } = await heldAfterThree(KO("three"));
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review");
  const review = reviewOf(await comments(tickets))!.text;
  const attention = review.split("## ")[1]!;
  assert.match(attention, /could not produce, at its last try/);
  assert.match(attention, /dossier piece summary/);
  assert.match(attention, /pull request text of T-2\.1, T-2\.2/);
});

test("relaunching sends the defects of the last verdict back with the human's instruction quoted, and the refusal count starts again", async () => {
  const f = await heldAfterThree();
  const d = channelOn(f.tickets, f.host);
  const r = await as(d, "human", { op: "relaunch-ticket", id: "T-2", text: "Try the cache first.", by: "alice" });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual([r.ok, (r.fixes as string[]).length > 0], [true, true]);
  assert.equal((await f.tickets.getTicket({ id: "T-2" })).status, "dev");
  const fixes = (await f.tickets.listSubtasks({ ticket: "T-2" })).filter((s) => (r.fixes as string[]).includes(s.id));
  for (const s of fixes) assert.ok(s.text.includes(`${RELAUNCH_OPEN}\nTry the cache first.\n${RELAUNCH_CLOSE}`), s.text);
  // Kept on the ticket with who and when.
  const kept = relaunchesOf(await comments(f.tickets));
  assert.deepEqual(kept.map((k) => [k.by, k.text]), [["alice", "Try the cache first."]]);
  assert.ok(kept[0]!.at.length > 0);
  // Three tries more: two refusals make fixes, the third holds again.
  await backInQa(f.tickets, f.host);
  for (const [i, text] of ["four", "five"].entries()) {
    f.host.qaDone("a", KO(text));
    await turn(f);
    assert.equal((await f.tickets.getTicket({ id: "T-2" })).status, "dev", `refusal ${i + 1} after the relaunch makes fixes`);
    await backInQa(f.tickets, f.host);
  }
  f.host.qaDone("a", KO("six"));
  await turn(f);
  assert.equal((await f.tickets.getTicket({ id: "T-2" })).status, "human-review");
});

test("a relaunch is refused outside a ticket held after three refusals, with a quotation mark inside, or empty; nothing is created", async () => {
  const f = await inQa();
  const d = channelOn(f.tickets, f.host);
  const before = (await f.tickets.listSubtasks({ ticket: "T-2" })).length;
  const r = await as(d, "human", { op: "relaunch-ticket", id: "T-2", text: "Try it." });
  assert.deepEqual([r.ok, r.code], [false, "phase"]);
  const held = await heldAfterThree();
  for (const text of ["", `x ${RELAUNCH_CLOSE} y`, "a".repeat(8_193)]) {
    assert.equal((await as(channelOn(held.tickets, held.host), "human", { op: "relaunch-ticket", id: "T-2", text })).ok, false);
  }
  assert.equal((await held.tickets.getTicket({ id: "T-2" })).status, "human-review");
  assert.equal((await f.tickets.listSubtasks({ ticket: "T-2" })).length, before);
});

test("the Pilot has no verb to relaunch a ticket", async () => {
  const held = await heldAfterThree();
  const r = await as(channelOn(held.tickets, held.host), "pilot", { op: "relaunch-ticket", id: "T-2", text: "Try it." });
  assert.equal(r.ok, false);
  assert.equal((await held.tickets.getTicket({ id: "T-2" })).status, "human-review");
});
