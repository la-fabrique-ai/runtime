// T-220 sous-tâche 2 : tous les appelants lisent les trois valeurs de l'épreuve unique de l'hôte ; une note de fusion porte la marque
// de la façon dont elle a été écrite ; la parole du poste seule ne ferme jamais un ticket ; « pas prouvé » ne change rien ; l'ancien
// geste `merged`, sans preuve, n'existe plus.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Comment } from "../../../shared/src/ticket/model.ts";
import { mergedOf, mergedText, provenOf } from "../../../shared/src/ticket/merged.ts";
import type { Connector } from "../src/tickets/connector.ts";
import type { HostApi } from "../src/orchestrator/host-client.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { branchInBase } from "../src/orchestrator/merge-learned.ts";
import { CLOSE_CHECK_MS, closeMergedTickets } from "../src/orchestrator/stacks.ts";
import type { TickReport } from "../src/orchestrator/tick.ts";
import { FakeHost, finished } from "./orchestrator-tick-helpers.ts";

type Reply = { ok: boolean; error?: string; code?: string; [k: string]: unknown };
const human = (d: ChannelDeps, req: object) => handleChannel(d, JSON.stringify(req), "human") as Promise<Reply>;
const on = (tickets: Connector, host: HostApi | null) => ({ tickets, problems: () => [], log: () => {}, host } as ChannelDeps);

const merged = { kind: "no-object", onto: "a".repeat(40), commits: 1 } as const;
const no = { kind: "not-merged", onto: "origin/main", teamAhead: false } as const;
const unproven = { kind: "unproven", onto: "origin/main", reason: "conflict", detail: "the trial merge conflicts" } as const;
// L'ancienne forme, celle d'un hôte sans la capacité : tout ce qui n'est pas fusionné y est une réplique de replacement.
const legacyNo = { kind: "replaced", onto: "abc", oldTip: "def", tip: "ghi", commits: 1 } as const;

async function ticketWithPrs(status: "pr-review" | "dev" | "qa" | "human-review") {
  const { tickets } = await finished(status === "dev" ? "qa" : status);
  if (status === "dev") await tickets.setTicketStatus({ id: "T-2", status: "dev" });
  for (const [id, n] of [["T-2.1", 1], ["T-2.2", 2]] as const) await tickets.setSubtaskLinks({ id, branch: `agent/${id}`, pr: `https://github.com/o/web/pull/${n}` });
  const host = new FakeHost(["a"]);
  return { tickets, host, d: on(tickets, host) };
}
const notes = async (tickets: Connector): Promise<Comment[]> =>
  (await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.author === "orchestrator" && c.text.startsWith("[forge pr] merged:"));

test("the note's mark: host and human prove, poster and no mark do not; an old reader still reads the first line", () => {
  const c = (text: string): Comment => ({ id: 1, ticket: "T-2", subtask: null, author: "orchestrator", kind: "note", text, at: "" } as unknown as Comment);
  const all = [
    c(mergedText(["T-2.1"], new Map(), "host")), c(mergedText(["T-2.2"], new Map(), "poster")), c("[forge pr] merged: T-2.3\n"),
    c(mergedText(["T-2.4"], new Map(), "human", ["closed by the human without proof: agent/T-2.4"])),
  ];
  assert.deepEqual([...provenOf(all)].sort(), ["T-2.1", "T-2.4"]);
  assert.deepEqual([...mergedOf(all)].sort(), ["T-2.1", "T-2.2", "T-2.3", "T-2.4"]);
});

test("branchInBase: merged, no and not proven are three values; a host without the capability answers the old form, read as no", async () => {
  const { tickets, host } = await ticketWithPrs("pr-review");
  const t = await tickets.getTicket({ id: "T-2" });
  const s = (await tickets.listSubtasks({ ticket: "T-2" }))[0]!;
  host.inBaseReplies.set("agent/T-2.1", merged);
  assert.deepEqual((await branchInBase(host, t, s, [])).state, "merged");
  host.inBaseReplies.set("agent/T-2.1", no);
  const n = await branchInBase(host, t, s, []);
  assert.deepEqual([n.state, n.merged, n.legacy], ["no", false, false]);
  assert.match(n.why, /agent\/T-2\.1 is not in origin\/.*base does not contain/);
  host.inBaseReplies.set("agent/T-2.1", unproven);
  const u = await branchInBase(host, t, s, []);
  assert.deepEqual([u.state, u.merged, u.reason], ["unproven", false, "conflict"]);
  assert.match(u.why, /agent\/T-2\.1 is not proven in origin\/.*conflict/);
  host.inBaseReplies.set("agent/T-2.1", legacyNo);
  const old = await branchInBase(host, t, s, []);
  assert.deepEqual([old.state, old.legacy], ["no", true]);
});

test("merge-ticket: a branch the base does not hold refuses with the branch, the base and what is missing, and writes nothing", async () => {
  const { tickets, host, d } = await ticketWithPrs("pr-review");
  host.inBaseReplies.set("agent/T-2.1", merged);
  host.inBaseReplies.set("agent/T-2.2", no);
  const r = await human(d, { op: "merge-ticket", id: "T-2", confirm: true });
  assert.equal(r.ok, false);
  assert.match(String(r.error), /agent\/T-2\.2 is not in origin\/main: the base does not contain this change/);
  assert.deepEqual(await notes(tickets), []);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "pr-review");
});

test("merge-ticket: not proven is shown with its reason, and only the human's confirmation closes it, on a note that says so", async () => {
  const { tickets, host, d } = await ticketWithPrs("pr-review");
  host.inBaseReplies.set("agent/T-2.1", merged);
  host.inBaseReplies.set("agent/T-2.2", unproven);
  const read = await human(d, { op: "merge-ticket", id: "T-2" });
  assert.deepEqual([read.ok, read.confirmed], [true, false]);
  assert.deepEqual(read.unproven, [{ subtask: "T-2.2", branch: "agent/T-2.2", base: "origin/main", reason: "conflict", detail: "the trial merge conflicts" }]);
  assert.deepEqual(await notes(tickets), []);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "pr-review");
  const done = await human(d, { op: "merge-ticket", id: "T-2", confirm: true, word: true });
  assert.equal(done.ok, true);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "done");
  const written = (await notes(tickets)).map((c) => c.text);
  assert.equal(written.length, 2);
  assert.match(written[0]!, /^\[forge pr\] merged: T-2\.1\nproof host\n$/);
  assert.match(written[1]!, /^\[forge pr\] merged: T-2\.2\nproof human\nclosed by the human without proof: agent\/T-2\.2 in origin\/main \(conflict: /);
});

test("merge-ticket: a note written after the proof is not proven again; one written on the poster's word is", async () => {
  const { tickets, host, d } = await ticketWithPrs("pr-review");
  await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", subtask: "T-2.1", text: mergedText(["T-2.1"], new Map(), "host") });
  await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", subtask: "T-2.2", text: mergedText(["T-2.2"], new Map(), "poster") });
  host.inBaseReplies.set("agent/T-2.2", unproven);
  const read = await human(d, { op: "merge-ticket", id: "T-2" });
  assert.equal(read.ok, true);
  assert.deepEqual((read.unproven as { subtask: string }[]).map((u) => u.subtask), ["T-2.2"]);
  assert.ok(!host.calls.includes("in-base agent/T-2.1"), host.calls.join("\n"));
});

test("pr-states in pr-review: the poster's word is noted, and alone it does not close the ticket; the host's proof does", async () => {
  const { tickets, host, d } = await ticketWithPrs("pr-review");
  host.inBaseReplies.set("agent/T-2.1", unproven);
  host.inBaseReplies.set("agent/T-2.2", merged);
  const first = await human(d, { op: "pr-states", id: "T-2", merged: ["T-2.1", "T-2.2"] });
  assert.deepEqual([first.ok, first.done, first.unproven], [true, false, ["T-2.1"]]);
  assert.match(String((first.why as Record<string, string>)["T-2.1"]), /agent\/T-2\.1 is not proven in origin\/main \(conflict\)/);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "pr-review");
  assert.deepEqual([...provenOf((await tickets.listComments({ ticket: "T-2" })).comments)], ["T-2.2"]);
  host.inBaseReplies.set("agent/T-2.1", merged);
  const again = await human(d, { op: "pr-states", id: "T-2", merged: ["T-2.1", "T-2.2"] });
  assert.deepEqual([again.ok, again.done], [true, true]);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "done");
});

test("pr-states from dev: not proven changes nothing on the ticket and gives its reason", async () => {
  const { tickets, host, d } = await ticketWithPrs("dev");
  host.inBaseReplies.set("agent/T-2.1", unproven);
  const r = await human(d, { op: "pr-states", id: "T-2", merged: ["T-2.1"] });
  assert.deepEqual([r.done, r.unproven], [false, ["T-2.1"]]);
  assert.deepEqual(await notes(tickets), []);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
});

const report = () => ({ lines: [], say: () => {} } as unknown as TickReport);
const closed = async (tickets: Connector, host: FakeHost) => {
  await closeMergedTickets(tickets, host as unknown as HostApi, report(), new Map(), CLOSE_CHECK_MS * 10);
  return (await tickets.getTicket({ id: "T-2" })).status;
};

test("closing merged tickets: the poster's word alone does not close a ticket; the proof of every branch does", async () => {
  const { tickets, host } = await ticketWithPrs("pr-review");
  for (const id of ["T-2.1", "T-2.2"]) await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", subtask: id, text: mergedText([id], new Map(), "poster") });
  host.inBaseReplies.set("agent/T-2.1", merged);
  host.inBaseReplies.set("agent/T-2.2", unproven);
  assert.equal(await closed(tickets, host), "pr-review");
  host.inBaseReplies.set("agent/T-2.2", merged);
  assert.equal(await closed(tickets, host), "done");
});

test("closing merged tickets: notes written after the proof are not proven again", async () => {
  const { tickets, host } = await ticketWithPrs("pr-review");
  for (const id of ["T-2.1", "T-2.2"]) await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", subtask: id, text: mergedText([id], new Map(), "host") });
  assert.equal(await closed(tickets, host), "done");
  assert.ok(!host.calls.some((c) => c.startsWith("in-base")), host.calls.join("\n"));
});

test("a host that does not announce the capability keeps the old behaviour: only no-object closes", async () => {
  const { tickets, host } = await ticketWithPrs("pr-review");
  host.inBaseReplies.set("agent/T-2.1", legacyNo);
  host.inBaseReplies.set("agent/T-2.2", legacyNo);
  assert.equal(await closed(tickets, host), "pr-review");
  assert.deepEqual(await notes(tickets), []);
});

test("merge-ticket: confirm alone, as a menu fills it, never closes on a branch the host could not prove", async () => {
  const { tickets, host, d } = await ticketWithPrs("pr-review");
  host.inBaseReplies.set("agent/T-2.1", merged);
  host.inBaseReplies.set("agent/T-2.2", unproven);
  const r = await human(d, { op: "merge-ticket", id: "T-2", confirm: true });
  assert.equal(r.ok, false);
  assert.match(String(r.error), /agent\/T-2\.2 is not proven in origin\/main \(conflict\)/);
  assert.deepEqual(await notes(tickets), []);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "pr-review");
});
