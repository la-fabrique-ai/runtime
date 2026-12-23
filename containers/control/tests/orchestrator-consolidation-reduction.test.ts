// T-137.1 : la consolidation démarre toujours, réduite par une règle fixe. Règle 6 (un bug arrivé : trop de sujets, la consigne
// dépassait la borne et plus aucune consolidation ne partait) ; règle 1 (un sujet donné réduit et rendu change est refusé, une
// urgente est toujours dans la consigne) ; règle 2 (le code rendu quand elle ne peut pas partir).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INSTRUCTION_MAX } from "../../../shared/src/container-api/missions.ts";
import { entryFrom, type NotebookEntry } from "../../../shared/src/ticket/notebook.ts";
import { type ConsolidationResult, type Subject } from "../../../shared/src/ticket/subjects.ts";
import { handleChannel } from "../src/orchestrator/channel.ts";
import { applyConsolidation, checkedResult, consolidateInstruction, consolidationOf, planConsolidation, summaryOf } from "../src/orchestrator/consolidation.ts";
import { briefIndex, memoryControl } from "../src/orchestrator/consolidation-start.ts";
import { fileNotebook, type Notebook } from "../src/orchestrator/notebook.ts";
import { FakeHost, memCursor, setup, turn } from "./orchestrator-tick-helpers.ts";

const entry = (id: string, over: Partial<NotebookEntry> = {}): NotebookEntry =>
  ({ ...entryFrom({ id, ticket: "T-2", event: "1", at: "2026-12-20T10:00:00.000Z", author: "qa" }, { kind: "improvement", title: `Title ${id}`, files: [], text: `Text of ${id}`, urgent: false })!, ...over });
const aNotebook = (): Notebook => fileNotebook(join(mkdtempSync(join(tmpdir(), "forge-consolidation-reduction-")), "notebook"));
const subjectOf = (n: number, over: Partial<Subject> = {}): Subject => ({
  id: `sj-1-${n}`, title: `Subject ${n}`, kind: "improvement", files: [], text: `Body ${n} `.repeat(800), importance: "low", urgent: false,
  state: "open", observations: [`qa-${n}-0`], at: `2026-12-${String(10 + (n % 10)).padStart(2, "0")}T10:00:00.000Z`, event: "1", ...over,
});
// `count` sujets déjà formés (un sur deux retenu), chacun avec son observation, et un index de briefs.
function grown(count: number): Notebook {
  const nb = aNotebook();
  for (let i = 0; i < count; i++) {
    nb.add(entry(`qa-${i}-0`));
    nb.putSubject(subjectOf(i, { state: i % 2 === 0 ? "retained" : "open" }));
  }
  return nb;
}
const briefStore = (n: number): string => {
  const dir = mkdtempSync(join(tmpdir(), "forge-consolidation-briefs-"));
  mkdirSync(join(dir, "briefs"));
  for (let i = 0; i < n; i++) writeFileSync(join(dir, "briefs", `brief-${i}.md`), `# Brief ${i} ${"title ".repeat(40)}\n\n${"A line of the brief. ".repeat(30)}\n`);
  return dir;
};
const index = { tickets: [{ id: "T-2", title: "Open ticket", line: "does a thing" }], briefs: [] };

// Règle 6 : 36 sujets de 6 Kio et un index de briefs : avant le correctif, la consigne dépassait la borne et ne partait jamais.
test("with so many subjects that the instruction used to overflow, the consolidation starts, reduced and told so", async () => {
  const { tickets } = await setup();
  for (const id of ["T-1", "T-2"]) await tickets.setTicketStatus({ id, status: "cancelled" });
  const host = new FakeHost(["a"]);
  const notebook = grown(36);
  for (let i = 100; i < 105; i++) notebook.add(entry(`qa-${i}-0`));
  const store = briefStore(60);
  const consolidation = memoryControl();
  consolidation.update((s) => { s.requested = "2026-12-22T10:00:00.000Z"; });
  // Ce qu'on donnait avant : tout, sans réduction. La borne était dépassée, donc rien ne partait.
  const full = consolidateInstruction(consolidationOf(notebook), { tickets: [], briefs: briefIndex(store) }, ["web"]);
  assert.ok(Buffer.byteLength(full) > INSTRUCTION_MAX, "the full instruction does not fit");
  await turn({ tickets, host, cursor: memCursor(), notebook, consolidation, briefs: store });
  const started = host.assigned.filter((a) => a.mission.kind === "consolidate");
  assert.equal(started.length, 1);
  const m = started[0]!.mission;
  assert.ok(Buffer.byteLength(m.instruction) <= INSTRUCTION_MAX);
  assert.ok(m.instruction.includes("Reduced by forge"));
  // Le contrôle reste entier : le cadre porte tous les sujets, avec l'empreinte de leur texte entier.
  assert.equal(m.consolidation!.subjects.length, 36);
  assert.equal(m.consolidation!.pending.length, 5);
  assert.equal(consolidation.read().blocked, null);
});

// Règle 1 : réduire un sujet retenu n'en fait pas un sujet que la mission peut rendre changé sans que le contrôle le voie.
test("a retained subject given by its title only and returned changed is refused; returned as it was, it is accepted", () => {
  const nb = grown(36);
  nb.add(entry("qa-200-0"));
  const plan = planConsolidation(nb, index, ["web"], INSTRUCTION_MAX);
  assert.ok(plan.ok);
  if (!plan.ok) return;
  assert.ok(plan.reduction.titleOnly);
  assert.ok(!plan.instruction.includes("Body 0 "), "the text of a retained subject is not in the instruction");
  const retained = nb.subjects().find((s) => s.id === "sj-1-0")!;
  const back = (text: string): ConsolidationResult => ({
    subjects: [{ id: retained.id, title: retained.title, kind: retained.kind, files: retained.files, text, importance: retained.importance, urgent: false, observations: [...retained.observations, "qa-200-0"] }],
    setAside: [],
  });
  const others = nb.subjects().filter((s) => s.state === "open").map((s) => ({ id: s.id, title: s.title, kind: s.kind, files: s.files, text: s.text, importance: s.importance, urgent: false, observations: s.observations }));
  assert.throws(() => checkedResult(nb, { subjects: [...back(retained.title).subjects, ...others], setAside: [] }), /retained/);
  checkedResult(nb, { subjects: [...back(retained.text).subjects, ...others], setAside: [] });
});

test("an open subject given in summary and returned with that summary keeps its full text; a rewritten one takes the new text", () => {
  const nb = grown(36);
  const open = nb.subjects().find((s) => s.state === "open")!;
  const rewritten = nb.subjects().filter((s) => s.state === "open")[1]!;
  applyConsolidation(nb, { subjects: [
    { id: open.id, title: open.title, kind: open.kind, files: [], text: summaryOf(open.text), importance: "low", urgent: false, observations: open.observations },
    { id: rewritten.id, title: rewritten.title, kind: rewritten.kind, files: [], text: "Rewritten by the agent.", importance: "low", urgent: false, observations: rewritten.observations },
  ], setAside: [] }, { event: "9", now: "2026-12-23T10:00:00.000Z" });
  const after = new Map(nb.subjects().map((s) => [s.id, s.text]));
  assert.equal(after.get(open.id), open.text);
  assert.equal(after.get(rewritten.id), "Rewritten by the agent.");
});

test("the urgent observations come first, and a shortened instruction still holds them", () => {
  const nb = aNotebook();
  for (let i = 0; i < 210; i++) nb.add(entry(`qa-${i}-0`, { at: `2026-11-${String(1 + (i % 28)).padStart(2, "0")}T10:00:00.000Z` }));
  nb.add(entry("qa-900-0", { urgent: true, kind: "vulnerability", at: "2026-12-22T10:00:00.000Z" }));
  const first = consolidationOf(nb);
  assert.equal(first.pending[0]!.id, "qa-900-0");
  assert.equal(first.pending.length, 200);
  // Une consigne qui force à donner moins d'observations : l'urgente y est tant qu'une autre y est.
  const small = planConsolidation(nb, index, ["web"], 12_000);
  assert.ok(small.ok);
  if (!small.ok) return;
  assert.ok(small.consolidation.pending.length < 200);
  assert.equal(small.consolidation.pending[0]!.id, "qa-900-0");
});

// Règle 2 : un code fermé, jamais « en attente d'un exécuteur ».
test("when it cannot start, the read says why with a closed code", async () => {
  const { tickets } = await setup();
  for (const id of ["T-1", "T-2"]) await tickets.setTicketStatus({ id, status: "cancelled" });
  const host = new FakeHost(["a"]);
  const notebook = aNotebook();
  notebook.add(entry("qa-1-0"));
  for (let i = 0; i < 201; i++) notebook.putSubject(subjectOf(i, { observations: [], state: "open", text: "Short." }));
  const consolidation = memoryControl();
  consolidation.update((s) => { s.requested = "2026-12-22T10:00:00.000Z"; });
  await turn({ tickets, host, cursor: memCursor(), notebook, consolidation });
  assert.equal(host.assigned.filter((a) => a.mission.kind === "consolidate").length, 0);
  const read = await handleChannel({ tickets, problems: () => [], log: () => {}, notebook, consolidation }, JSON.stringify({ op: "notebook" }), "human") as unknown as { consolidation: { blocked: string | null } };
  assert.equal(read.consolidation.blocked, "notebook-too-large");
  // Même réduite au plus court, une consigne qui ne tient pas : l'autre code.
  const tiny = planConsolidation(grown(4), index, ["web"], 400);
  assert.deepEqual(tiny.ok ? null : tiny.code, "instruction-too-large");
});
