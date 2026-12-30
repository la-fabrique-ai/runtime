// T-239 sous-tâche 2 : « fusionné » se lit sur la pull request que forge a enregistrée. Le verbe `pr-states` accepte ce que le poste a lu
// (`prs`), le refuse en entier s'il n'est pas celui du lien enregistré ; la note « lue sur la pull request » vaut preuve partout et une
// sous-tâche dite fusionnée le reste ; le travail non livré est dit sans fermer le ticket.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Comment } from "../../../shared/src/ticket/model.ts";
import { leftoverOf, mergedText, provenOf } from "../../../shared/src/ticket/merged.ts";
import type { Connector } from "../src/tickets/connector.ts";
import type { HostApi } from "../src/orchestrator/host-client.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { branchInBase } from "../src/orchestrator/merge-learned.ts";
import { CLOSE_CHECK_MS, closeMergedTickets } from "../src/orchestrator/stacks.ts";
import type { TickReport } from "../src/orchestrator/tick.ts";
import { FakeHost, finished } from "./orchestrator-tick-helpers.ts";

type Reply = { ok: boolean; error?: string; code?: string; [k: string]: unknown };
const human = (d: ChannelDeps, req: object) => handleChannel(d, JSON.stringify(req), "human") as Promise<Reply>;

const sha = (c: string) => c.repeat(40);
const read = (n: number, over: object = {}) => ({ number: n, repository: "o/web", base: "main", merge: sha("a"), tip: sha("b"), sameRepo: true, ...over });
const prMerged = (count = 0, ids: string[] = []) => ({ kind: "pr-merged", onto: "main", leftover: { count, ids } }) as const;

async function setup(status: "pr-review" | "dev" | "qa" = "pr-review") {
  const { tickets } = await finished(status === "dev" ? "qa" : status);
  if (status === "dev") await tickets.setTicketStatus({ id: "T-2", status: "dev" });
  for (const [id, n] of [["T-2.1", 1], ["T-2.2", 2]] as const) await tickets.setSubtaskLinks({ id, branch: `agent/${id}`, pr: `https://github.com/o/web/pull/${n}` });
  const host = new FakeHost(["a"]);
  const d = { tickets, problems: () => [], log: () => {}, host } as unknown as ChannelDeps;
  return { tickets, host, d };
}
const texts = async (tickets: Connector): Promise<string[]> =>
  (await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.author === "orchestrator").map((c) => c.text);
const all = async (tickets: Connector): Promise<Comment[]> => (await tickets.listComments({ ticket: "T-2" })).comments;

test("a squashed pull request is merged on its read, noted 'proof pr', and stays merged on the next passes without the host", async () => {
  const { tickets, host, d } = await setup();
  // L'épreuve par l'arbre dirait « conflit » (main a bougé) : seule la lecture de la pull request décide.
  host.inBaseReplies.set("agent/T-2.1", prMerged());
  host.inBaseReplies.set("agent/T-2.2", prMerged());
  const r = await human(d, { op: "pr-states", id: "T-2", merged: [], prs: { "T-2.1": read(1), "T-2.2": read(2) } });
  assert.deepEqual([r.ok, r.done], [true, true]);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "done");
  assert.deepEqual([...provenOf(await all(tickets))].sort(), ["T-2.1", "T-2.2"]);
  assert.ok((await texts(tickets)).some((t) => /^\[forge pr\] merged: T-2\.1 T-2\.2\nproof pr\n/.test(t)));
  assert.deepEqual(host.inBaseAsked.map((o) => o?.pr?.merge), [sha("a"), sha("a")]);
  const before = host.calls.length;
  const again = await human(d, { op: "pr-states", id: "T-2", merged: ["T-2.1"], prs: { "T-2.1": read(1) } });
  assert.equal(again.ok, true);
  assert.equal(host.calls.filter((c) => c.startsWith("in-base")).length, 2, `${host.calls.slice(before)}`);
});

test("the tick's closing reads the note and does not ask the host again for a sub-task said merged", async () => {
  const { tickets, host } = await setup("qa");
  for (const id of ["T-2.1", "T-2.2"]) await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", subtask: id, text: mergedText([id], new Map(), "pr") });
  const report = { problems: [] } as unknown as TickReport;
  await closeMergedTickets(tickets, host as unknown as HostApi, report, new Map(), CLOSE_CHECK_MS * 10);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "done");
  assert.deepEqual(host.calls.filter((c) => c.startsWith("in-base")), []);
});

test("cancel-subtask refuses a sub-task its pull request proved merged, and merge-ticket does not ask the host for it", async () => {
  const { tickets, host, d } = await setup("dev");
  await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", subtask: "T-2.1", text: mergedText(["T-2.1"], new Map(), "pr") });
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "ready" });
  const c = await human(d, { op: "cancel-subtask", id: "T-2", subtask: "T-2.1", reason: "x" });
  assert.equal(c.ok, false);
  assert.match(String(c.error), /is merged/);
  host.inBaseReplies.set("agent/T-2.2", prMerged());
  const m = await human(d, { op: "merge-ticket", id: "T-2" });
  assert.equal(m.ok, true);
  assert.ok(!host.calls.includes("in-base agent/T-2.1"), host.calls.join("\n"));
});

test("a pull request merged into another branch writes nothing and says why", async () => {
  const { tickets, host, d } = await setup();
  host.inBaseReplies.set("agent/T-2.1", { kind: "pr-other-base", base: "release", onto: "main" });
  const r = await human(d, { op: "pr-states", id: "T-2", merged: [], prs: { "T-2.1": read(1, { base: "release" }) } });
  assert.deepEqual([r.ok, r.done, r.unproven], [true, false, ["T-2.1"]]);
  assert.match(String((r.why as Record<string, string>)["T-2.1"]), /entered release, not main/);
  assert.deepEqual(await texts(tickets), (await texts(tickets)).filter((t) => !t.startsWith("[forge pr] merged")));
});

test("a read the host cannot prove (merge commit not in its mirror) writes nothing and the ticket stays", async () => {
  const { tickets, host, d } = await setup();
  host.inBaseReplies.set("agent/T-2.1", { kind: "unproven", onto: "origin/main", reason: "merge-not-in-mirror", detail: "not yet" });
  const r = await human(d, { op: "pr-states", id: "T-2", merged: [], prs: { "T-2.1": read(1) } });
  assert.deepEqual([r.done, r.unproven], [false, ["T-2.1"]]);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "pr-review");
  assert.equal(provenOf(await all(tickets)).size, 0);
});

test("a report that is not the recorded pull request is refused whole, before any host call or note", async () => {
  const bad: [string, object][] = [
    ["another number", read(9)],
    ["another repository", read(1, { repository: "o/other" })],
    ["a fork", read(1, { sameRepo: false })],
    ["a malformed commit id", read(1, { merge: "abc" })],
    ["a hostile commit id", read(1, { tip: "--upload-pack=x" })],
    ["a hostile base", read(1, { base: "-x" })],
    ["an unknown key", read(1, { extra: 1 })],
  ];
  for (const [name, one] of bad) {
    const { tickets, host, d } = await setup();
    const r = await human(d, { op: "pr-states", id: "T-2", merged: [], prs: { "T-2.1": one, "T-2.2": read(2) } });
    assert.equal(r.ok, false, name);
    assert.deepEqual(host.calls.filter((c) => c.startsWith("in-base")), [], name);
    assert.deepEqual(await texts(tickets), (await texts(tickets)).filter((t) => !t.startsWith("[forge pr]")), name);
  }
  const { host, d } = await setup();
  const r = await human(d, { op: "pr-states", id: "T-2", merged: [], prs: { "T-9.9": read(1) } });
  assert.equal(r.ok, false);
  assert.deepEqual(host.calls.filter((c) => c.startsWith("in-base")), []);
});

test("team work beyond the merge: the sub-task is merged, the leftover is said with its count and ids, and the ticket is not closed", async () => {
  const { tickets, host, d } = await setup();
  host.inBaseReplies.set("agent/T-2.1", prMerged(2, ["c".repeat(12), "d".repeat(12)]));
  host.inBaseReplies.set("agent/T-2.2", prMerged());
  const r = await human(d, { op: "pr-states", id: "T-2", merged: [], prs: { "T-2.1": read(1), "T-2.2": read(2) } });
  assert.deepEqual([r.ok, r.done], [true, false]);
  assert.deepEqual(r.leftover, { "T-2.1": { count: 2, ids: ["c".repeat(12), "d".repeat(12)] } });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "pr-review");
  assert.deepEqual([...provenOf(await all(tickets))].sort(), ["T-2.1", "T-2.2"]);
  assert.deepEqual(leftoverOf(await all(tickets)).get("T-2.1"), { count: 2, ids: ["c".repeat(12), "d".repeat(12)] });
  // Rejoué : rien de plus n'est écrit ; la fermeture du tour ne ferme pas et le dit.
  const n = (await texts(tickets)).length;
  await human(d, { op: "pr-states", id: "T-2", merged: [], prs: { "T-2.1": read(1) } });
  assert.equal((await texts(tickets)).length, n);
  const report = { problems: [] as { text: string }[] };
  await closeMergedTickets(tickets, host as unknown as HostApi, report as unknown as TickReport, new Map(), CLOSE_CHECK_MS * 10);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "pr-review");
  assert.match(report.problems[0]!.text, /T-2\.1 has 2 commit\(s\) of the team not in its merged pull request \(c{12} d{12}\)/);
});

test("branchInBase asks the new proof only with a link: `pr` when read, `linked` when not, nothing without a link", async () => {
  const { tickets, host } = await setup();
  const t = await tickets.getTicket({ id: "T-2" });
  const subs = await tickets.listSubtasks({ ticket: "T-2" });
  const s = subs.find((x) => x.id === "T-2.1")!;
  await branchInBase(host, t, s, []);
  await branchInBase(host, t, s, [], { base: "main", merge: sha("a"), tip: sha("b") });
  await branchInBase(host, t, { ...s, pr: null }, []);
  assert.deepEqual(host.inBaseAsked, [
    { proof: true, linked: true },
    { proof: true, pr: { base: "main", merge: sha("a"), tip: sha("b") } },
    { proof: true },
  ]);
});
