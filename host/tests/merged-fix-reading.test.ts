// T-176 : la lecture d'un ticket (ticket.read) dit qu'un correctif répare une sous-tâche fusionnée, laquelle, et sur quelle branche il
// est posé (`repairsMerged`, calculé par le programme d'après la note de l'orchestrateur) ; une sous-tâche ordinaire n'a pas le champ,
// et le schéma du client lit les deux, un hôte d'avant aussi. Règle 2 (un contrat entre deux côtés).
import { test } from "node:test";
import assert from "node:assert/strict";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";
import { answerLine } from "../src/workstation-api/server.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { inControl, project, useHome } from "../../tests/lib/control-fixture.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { originText } from "../../shared/src/ticket/fix-origin.ts";

useHome();
const rpc = async (f: { ctx: ReturnType<typeof fakeContext> }, req: object) =>
  JSON.parse(await answerLine(f.ctx, JSON.stringify(req), { handlers: HANDLERS, project: () => loadConfig(configPath()).project, commit: () => null }));

const sub = (id: string, extra: object) => ({ id, repository: "web", position: 1, rank: 1, status: "done", kind: "implementation", pr: null, branch: null, fixes: null, reason: null, text: "a", ...extra });
const note = (text: string, author = "orchestrator") => ({ id: "c1", ticket: "T-1", author, kind: "note", subtask: null, at: "2026-12-25T10:00:00Z", text, gesture: null, by: null });
const read = async (subtasks: object[], comments: object[]) => {
  const ticket = { ticket: { id: "T-1", title: "Paginate", description: "d", status: "dev", priority: 2, repositories: [{ name: "web", base: "main" }] }, subtasks, requests: [], comments };
  const f = project(inControl(), [
    { match: "forge-team ticket T-1 --json", stdout: JSON.stringify(ticket) },
    { match: "forge-team mission T-1 --json", stdout: JSON.stringify({ spec: null, answers: null, split: null }) },
  ]);
  return rpc(f, { v: 1, verb: "ticket.read", params: { id: "T-1" } });
};

test("a fix placed for a merged sub-task is read with `repairsMerged` (the sub-task and the branch), the others without it, and the client's schema reads both", async () => {
  const fix = sub("T-1.4", { kind: "fix", fixes: "T-1.3", status: "ready" });
  const a = await read([sub("T-1.3", {}), fix], [note(originText("T-1.4", "T-1.1"))]);
  assert.equal(a.ok, true, JSON.stringify(a));
  const [ordinary, repairing] = a.data.subtasks;
  assert.equal(Object.hasOwn(ordinary, "repairsMerged"), false);
  assert.deepEqual(repairing.repairsMerged, { repairs: "T-1.1", branch: "agent/T-1.3" });
  assert.equal(VERBS["ticket.read"].result.safeParse(a.data).success, true);
});

test("the mark is the program's: a note of another author is ignored; a reading without the field (an older host) is accepted", async () => {
  const fix = sub("T-1.4", { kind: "fix", fixes: "T-1.3", status: "ready" });
  const a = await read([sub("T-1.3", {}), fix], [note(originText("T-1.4", "T-1.1"), "T-1.2")]);
  assert.equal(Object.hasOwn(a.data.subtasks[1], "repairsMerged"), false);
  const old = { ...a.data, subtasks: a.data.subtasks.map(({ repairsMerged: _r, ...rest }: Record<string, unknown>) => rest) };
  assert.equal(VERBS["ticket.read"].result.safeParse(old).success, true);
});
