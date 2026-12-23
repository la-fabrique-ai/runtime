// T-149 : un refus de la QA crée un correctif par sous-tâche résolue et un pour les défauts transverses ;
// aucun défaut perdu ; le compte des refus ne change pas. Le texte de la mission n'est pas testé, exprès.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ConnectorError } from "../../../shared/src/ticket/model.ts";
import type { Connector } from "../src/tickets/connector.ts";
import type { QaDefect } from "../../../shared/src/container-api/missions.ts";
import { backInQa, inQa, turn } from "./orchestrator-tick-helpers.ts";

const created = async (tickets: Connector, from = 2) => (await tickets.listSubtasks({ ticket: "T-2" })).slice(from);
const items = (text: string): string[] => [...text.matchAll(/^\d+\.(?: \[[^\]]*\])?\n {2}(.*)$/gm)].map((m) => m[1]!);

test("trois défauts sur deux sous-tâches : deux correctifs, dans l'ordre d'apparition, défauts dans l'ordre du rapport", async () => {
  const { tickets, host, cursor } = await inQa();
  host.qaDone("a", { verdict: "ko", defects: [{ subtask: "T-2.2", text: "b1" }, { subtask: "T-2.1", text: "a1" }, { subtask: "T-2.2", text: "b2" }] });
  await turn({ tickets, host, cursor });
  const fixes = await created(tickets);
  assert.deepEqual(fixes.map((s) => [s.kind, s.fixes]), [["fix", "T-2.2"], ["fix", "T-2.1"]]);
  assert.deepEqual(fixes.map((s) => items(s.text)), [["b1", "b2"], ["a1"]]);
});

test("un défaut et un constat de même texte n'en font qu'une ligne ; deux textes qui se ressemblent en font deux", async () => {
  const { tickets, host, cursor } = await inQa();
  host.qaDone("a", {
    verdict: "ko", defects: [{ subtask: "T-2.1", text: "src/a.ts:1: broken\n" }, { subtask: "T-2.1", text: "src/a.ts:1: broken, really" }],
    review: { commit: "a".repeat(40), findings: [{ subtask: "T-2.1", file: "src/a.ts", line: 1, text: "broken" }], notRead: [], deduced: [] },
  });
  await turn({ tickets, host, cursor });
  const fixes = await created(tickets);
  assert.equal(fixes.length, 1);
  assert.deepEqual(items(fixes[0]!.text), ["src/a.ts:1: broken", "src/a.ts:1: broken, really"]);
});

test("deux textes identiques de raisons différentes : une ligne, les deux raisons dites", async () => {
  const { tickets, host, cursor } = await inQa();
  host.qaDone("a", { verdict: "ko", defects: [{ subtask: null, text: "x", reason: "unmet" }, { subtask: null, text: "x", reason: "aggravated" }] });
  await turn({ tickets, host, cursor });
  const [fix] = await created(tickets);
  assert.match(fix!.text, /1\. \[unmet, aggravated\]\n {2}x\n/);
});

test("plusieurs défauts transverses : un seul correctif, au sommet de la pile ; un défaut sur une sous-tâche annulée va avec eux", async () => {
  const { tickets, host, cursor } = await inQa();
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "cancelled" });
  host.qaDone("a", { verdict: "ko", defects: [{ subtask: null, text: "t1" }, { subtask: "T-2.1", text: "gone" }, { subtask: null, text: "t2" }, { subtask: "T-9.9", text: "unknown" }] });
  await turn({ tickets, host, cursor });
  const fixes = await created(tickets);
  assert.equal(fixes.length, 1);
  assert.deepEqual([fixes[0]!.kind, fixes[0]!.fixes, fixes[0]!.position], ["implementation", null, 3]);
  assert.deepEqual(items(fixes[0]!.text), ["t1", "gone", "t2", "unknown"]);
});

test("un défaut sur un correctif et un défaut sur l'implémentation qu'il corrige vont dans le même correctif", async () => {
  const { tickets, host, cursor } = await inQa();
  host.qaDone("a", { verdict: "ko", defects: [{ subtask: "T-2.1", text: "first" }] });
  await turn({ tickets, host, cursor });
  const fix = (await created(tickets))[0]!;
  await backInQa(tickets, host);
  host.qaDone("a", { verdict: "ko", defects: [{ subtask: fix.id, text: "on the fix" }, { subtask: "T-2.1", text: "on the base" }] }, "again");
  await turn({ tickets, host, cursor });
  const later = (await created(tickets)).filter((s) => s.id !== fix.id);
  assert.equal(later.length, 1);
  assert.deepEqual([later[0]!.kind, later[0]!.fixes], ["fix", "T-2.1"]);
  assert.deepEqual(items(later[0]!.text), ["on the fix", "on the base"]);
});

test("le cas de T-144 (un défaut et le même en constat) ne crée qu'un correctif", async () => {
  const { tickets, host, cursor } = await inQa();
  host.qaDone("a", {
    verdict: "ko", defects: [{ subtask: "T-2.2", text: "src/x.ts:4: wrong" }],
    review: { commit: "a".repeat(40), findings: [{ subtask: "T-2.2", file: "src/x.ts", line: 4, text: "wrong" }], notRead: [], deduced: [] },
  });
  await turn({ tickets, host, cursor });
  assert.equal((await created(tickets)).length, 1);
});

test("un évènement rejoué ne crée rien de plus ; une reprise après un arrêt ne crée que ce qui manque", async () => {
  const { tickets, host, cursor } = await inQa();
  let fail = true;
  const flaky: Connector = {
    ...tickets,
    createSubtask: async (a) => {
      if (fail && (await tickets.listSubtasks({ ticket: a.ticket })).length === 3) { fail = false; throw new ConnectorError("disk full"); }
      return tickets.createSubtask(a);
    },
  };
  host.qaDone("a", { verdict: "ko", defects: [{ subtask: "T-2.1", text: "d1" }, { subtask: "T-2.2", text: "d2" }, { subtask: null, text: "d3" }] });
  await turn({ tickets: flaky, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa");
  assert.equal((await created(tickets)).length, 1);
  await turn({ tickets: flaky, host, cursor });
  const after = await created(tickets);
  assert.deepEqual(after.map((s) => items(s.text)), [["d1"], ["d2"], ["d3"]]);
  cursor.value = 0;
  await turn({ tickets, host, cursor });
  assert.equal((await created(tickets)).length, 3);
});

test("le troisième refus de suite retient le ticket, quel que soit le nombre de défauts", async () => {
  const { tickets, host, cursor } = await inQa();
  const many = (n: number): QaDefect[] => Array.from({ length: n }, (_, i) => ({ subtask: i % 2 === 0 ? "T-2.1" : null, text: `d${n}-${i}` }));
  for (const n of [5, 1]) {
    host.qaDone("a", { verdict: "ko", defects: many(n) }, `r${n}`);
    await turn({ tickets, host, cursor });
    assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
    await backInQa(tickets, host);
  }
  host.qaDone("a", { verdict: "ko", defects: many(7) }, "r7");
  const before = (await tickets.listSubtasks({ ticket: "T-2" })).length;
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review");
  assert.equal((await tickets.listSubtasks({ ticket: "T-2" })).length, before);
});

test("50 défauts de la taille maximale : aucun coupé, chacun entier dans un seul correctif, tous dans le verdict", async () => {
  const { tickets, host, cursor } = await inQa();
  const defects: QaDefect[] = Array.from({ length: 50 }, (_, i) => ({ subtask: "T-2.1", text: `D${i}:`.padEnd(8_192, "x") }));
  host.qaDone("a", { verdict: "ko", defects });
  await turn({ tickets, host, cursor });
  const fixes = await created(tickets);
  assert.ok(fixes.length > 1, "split above the bound");
  assert.ok(fixes.every((s) => s.fixes === "T-2.1" && Buffer.byteLength(s.text) < 40_000));
  assert.deepEqual(fixes.flatMap((s) => items(s.text)), defects.map((d) => d.text));
  const verdict = (await tickets.listComments({ ticket: "T-2" })).comments.find((c) => c.text.startsWith("[forge qa]"))!;
  for (let i = 0; i < 50; i++) assert.ok(verdict.text.includes(`D${i}:`));
  // Chaque correctif tient dans une mission sans coupe.
  await turn({ tickets, host, cursor });
  const missions = host.assigned.filter((m) => m.mission.kind === "dev");
  assert.ok(missions.length > 0, "a fix mission was assigned");
  for (const m of missions) assert.ok(!m.mission.instruction.includes("[cut:"));
});
