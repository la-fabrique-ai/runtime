// T-128.3 : quand une consolidation du carnet part (règle 3 : la machine à états du départ, sa demande, ses arrêts), et ce que le
// verbe « consolider maintenant » et la lecture rendent (règle 1 : rien ne part sans observation, les urgentes ne sont jamais coupées).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONSOLIDATE_SUBTASK, type HostEvent } from "../../../shared/src/container-api/missions.ts";
import { entryFrom, type NotebookEntry } from "../../../shared/src/ticket/notebook.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { CONSOLIDATE_THRESHOLD, fileControl, memoryControl, startOf, type ConsolidationControl } from "../src/orchestrator/consolidation-start.ts";
import { HostError } from "../src/orchestrator/host-client.ts";
import { fileNotebook, type Notebook } from "../src/orchestrator/notebook.ts";
import { FakeHost, memCursor, setup, turn } from "./orchestrator-tick-helpers.ts";

const entry = (id: string, over: Partial<NotebookEntry> = {}): NotebookEntry =>
  ({ ...entryFrom({ id, ticket: "T-2", event: "1", at: "2026-12-20T10:00:00.000Z", author: "qa" }, { kind: "improvement", title: `Title ${id}`, files: [], text: `Text of ${id}`, urgent: false })!, ...over });
const notebookOf = (n: number, from = 0): Notebook => {
  const nb = fileNotebook(join(mkdtempSync(join(tmpdir(), "forge-consolidation-start-")), "notebook"));
  for (let i = from; i < from + n; i++) nb.add(entry(`qa-${i}-0`));
  return nb;
};
const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `qa-${i}-0`);

// Aucun ticket ne travaille : les tickets de `setup()` sont finis, ils ne donnent que le dépôt.
async function quiet(names: string[]) {
  const { tickets } = await setup();
  for (const id of ["T-1", "T-2"]) await tickets.setTicketStatus({ id, status: "cancelled" });
  return { tickets, host: new FakeHost(names), cursor: memCursor() };
}
const consolidations = (host: FakeHost) => host.assigned.filter((a) => a.mission.kind === "consolidate");
const idle = (host: FakeHost): void => { for (const e of host.executors) { e.mission = null; e.session = "idle"; } };

test("startOf: five pending, nothing else waiting, something new since the last one; a request needs one only", () => {
  const state = memoryControl().read();
  const go = (over: Partial<Parameters<typeof startOf>[0]>) => startOf({ pending: ids(CONSOLIDATE_THRESHOLD), state, othersWaiting: false, now: 0, ...over });
  assert.equal(go({}), "auto");
  assert.equal(go({ pending: ids(CONSOLIDATE_THRESHOLD - 1) }), null);
  assert.equal(go({ othersWaiting: true }), null);
  assert.equal(go({ state: { ...state, running: true } }), null);
  assert.equal(go({ state: { ...state, given: ids(CONSOLIDATE_THRESHOLD) } }), null);
  assert.equal(go({ state: { ...state, failures: 2 } }), null);
  assert.equal(go({ pending: ids(1), state: { ...state, requested: "x", failures: 2, given: ids(1) } }), "request");
  assert.equal(go({ pending: [], state: { ...state, requested: "x" } }), null);
});

test("it starts alone on a free executor at five pending, once, and not again without a new observation", async () => {
  const { tickets, host, cursor } = await quiet(["a"]);
  const notebook = notebookOf(CONSOLIDATE_THRESHOLD - 1);
  const consolidation = memoryControl();
  await turn({ tickets, host, cursor, notebook, consolidation });
  assert.equal(consolidations(host).length, 0, "four are not enough");
  notebook.add(entry("qa-9-0"));
  await turn({ tickets, host, cursor, notebook, consolidation });
  assert.equal(consolidations(host).length, 1);
  const m = consolidations(host)[0]!.mission;
  assert.deepEqual([m.ticket, m.subtask, m.branch, m.base], ["", CONSOLIDATE_SUBTASK, "", ""]);
  assert.equal(m.consolidation!.pending.length, CONSOLIDATE_THRESHOLD);
  // Une seule à la fois, puis (rendue sans résultat) pas de nouveau départ : aucune observation nouvelle.
  await turn({ tickets, host, cursor, notebook, consolidation });
  assert.equal(consolidations(host).length, 1);
  host.events_.push({ id: 7, kind: "no-object", executor: "a", ticket: "", subtask: CONSOLIDATE_SUBTASK, text: "no clone", mission: "consolidate" } as HostEvent);
  await turn({ tickets, host, cursor, notebook, consolidation });
  await turn({ tickets, host, cursor, notebook, consolidation });
  assert.equal(consolidations(host).length, 1);
  assert.equal(consolidation.read().failures, 1);
  assert.equal(notebook.subjects().length + notebook.asides().length, 0, "a failure leaves the notebook as it was");
});

test("it is the last rank: a development that waits for an executor keeps it from starting alone", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  // Le développement est refusé par l'hôte : il attend encore, aucune consolidation seule.
  host.failAssign = (m) => (m.kind === "consolidate" ? null : new HostError("refused"));
  await turn({ tickets, host, cursor: memCursor(), notebook: notebookOf(CONSOLIDATE_THRESHOLD), consolidation: memoryControl() });
  assert.ok(host.calls.some((c) => c.startsWith("assign ")), "the development was tried");
  assert.equal(consolidations(host).length, 0);
});

test("two failures in a row stop it from starting alone; « consolidate now » starts it again, ahead of a waiting development", async () => {
  const { tickets, host, cursor } = await quiet(["a"]);
  const notebook = notebookOf(CONSOLIDATE_THRESHOLD);
  const consolidation = memoryControl();
  const fail = async (id: number): Promise<void> => {
    host.events_.push({ id, kind: "no-object", executor: "a", ticket: "", subtask: CONSOLIDATE_SUBTASK, text: "no clone", mission: "consolidate" } as HostEvent);
    await turn({ tickets, host, cursor, notebook, consolidation });
  };
  await turn({ tickets, host, cursor, notebook, consolidation });
  await fail(1);
  notebook.add(entry("qa-8-0"));
  await turn({ tickets, host, cursor, notebook, consolidation });
  assert.equal(consolidations(host).length, 2);
  await fail(2);
  assert.equal(consolidation.read().failures, 2);
  notebook.add(entry("qa-9-0"));
  await turn({ tickets, host, cursor, notebook, consolidation });
  assert.equal(consolidations(host).length, 2, "stopped after two failures");
  // « Consolider maintenant » la relance, même devant un développement qui attend.
  await handleChannel({ tickets, problems: () => [], log: () => {}, notebook, consolidation }, JSON.stringify({ op: "consolidate" }), "human");
  await tickets.setTicketStatus({ id: "T-2", status: "dev" });
  await turn({ tickets, host, cursor, notebook, consolidation });
  assert.equal(consolidations(host).length, 3);
  assert.equal(host.assigned.at(-1)!.mission.kind, "consolidate");
});

test("a request waits for a free executor, and for the consolidation that runs; it starts on the first one that frees", async () => {
  const { tickets, host, cursor } = await quiet(["a"]);
  const notebook = notebookOf(1);
  const consolidation = memoryControl();
  host.executors[0]!.mission = { kind: "dev", ticket: "T-9", subtask: "T-9.1", repository: "web", branch: "agent/T-9.1", base: "main" };
  host.executors[0]!.session = "working";
  consolidation.update((s) => { s.requested = "2026-12-22T10:00:00.000Z"; });
  const r = await turn({ tickets, host, cursor, notebook, consolidation });
  assert.equal(consolidations(host).length, 0);
  assert.ok(r.problems.some((p) => /waits for a free executor/.test(p.text)));
  assert.notEqual(consolidation.read().requested, null);
  idle(host);
  await turn({ tickets, host, cursor, notebook, consolidation });
  assert.equal(consolidations(host).length, 1);
  assert.equal(consolidation.read().requested, null);
});

test("« consolidate now » refuses without a pending observation; the read says the state, the pending and what is set aside", async () => {
  const { tickets } = await setup();
  const notebook = notebookOf(0);
  const consolidation = memoryControl();
  const d: ChannelDeps = { tickets, problems: () => [], log: () => {}, notebook, consolidation };
  const ask = (op: string) => handleChannel(d, JSON.stringify({ op }), "human") as Promise<Record<string, unknown>>;
  assert.equal((await ask("consolidate")).ok, false);
  assert.equal(consolidation.read().requested, null);
  // Le Pilote n'a pas ce verbe.
  notebook.add(entry("qa-1-0"));
  assert.equal(((await handleChannel(d, JSON.stringify({ op: "consolidate" }))) as { ok: boolean }).ok, false);
  assert.equal((await ask("consolidate")).ok, true);
  const read = await ask("notebook") as { pending: string[]; consolidation: { requested: boolean; stopped: boolean }; subjects: unknown[]; setAside: unknown[] };
  assert.deepEqual([read.pending, read.consolidation.requested, read.consolidation.stopped, read.subjects, read.setAside], [["qa-1-0"], true, false, [], []]);
});

test("the request and the failures survive a restart of the orchestrator", () => {
  const file = join(mkdtempSync(join(tmpdir(), "forge-consolidation-state-")), "consolidation.json");
  const a: ConsolidationControl = fileControl(file);
  a.update((s) => { s.requested = "2026-12-22T10:00:00.000Z"; s.failures = 2; s.given = ["qa-1-0"]; s.running = true; });
  const b = fileControl(file).read();
  assert.deepEqual([b.requested, b.failures, b.given, b.running], ["2026-12-22T10:00:00.000Z", 2, ["qa-1-0"], false]);
});

test("one at a time, within a turn too: a request that starts leaves no second start alone on another free executor", async () => {
  const { tickets, host, cursor } = await quiet(["a", "b"]);
  const notebook = notebookOf(205);
  const consolidation = memoryControl();
  // Une demande, et 205 observations dont la mission n'en reçoit que 200 (les cinq autres sont « nouvelles ») : sans cela, le dernier rang repartirait.
  consolidation.update((s) => { s.requested = "2026-12-22T10:00:00.000Z"; });
  await turn({ tickets, host, cursor, notebook, consolidation });
  assert.equal(consolidations(host).length, 1);
});

// Une session qui meurt ou reste muette sans rendre est un échec compté, pas une prise permanente (sinon plus aucune consolidation).
test("a consolidation whose session is lost is a failure and frees the executor; a silent one is one after the grace", async () => {
  const { tickets, host, cursor } = await quiet(["a"]);
  const notebook = notebookOf(CONSOLIDATE_THRESHOLD);
  const consolidation = memoryControl();
  let at = 1_000_000;
  const go = () => turn({ tickets, host, cursor, notebook, consolidation, now: () => at });
  await go();
  assert.equal(consolidations(host).length, 1);
  host.executors[0]!.session = "working";
  await go();
  assert.equal(consolidation.read().running, true);
  host.executors[0]!.session = "lost";
  await go();
  assert.equal(consolidation.read().failures, 1);
  assert.equal(consolidation.read().running, false);
  assert.equal(host.executors[0]!.mission, null, "the executor is freed");
  assert.equal(notebook.subjects().length + notebook.asides().length, 0);
  // La seconde : une session finie sans rien rendre, après le délai.
  notebook.add(entry("qa-8-0"));
  host.executors[0]!.session = "idle";
  await go();
  assert.equal(consolidations(host).length, 2);
  host.executors[0]!.session = "idle";
  await go();
  assert.equal(consolidation.read().failures, 1, "within the grace it still runs");
  at += 10 * 60_000;
  await go();
  assert.equal(consolidation.read().failures, 2);
  assert.equal(host.executors[0]!.mission, null);
});
