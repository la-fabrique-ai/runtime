// T-154 : la lecture d'un ticket (ticket.read) porte la sous-tâche de résolution d'un replacement avec `resolves` (la sous-tâche
// qu'elle a replacée) ; une sous-tâche ordinaire n'a pas le champ, et le schéma du client lit les deux.
// Rule 2 (a contract between two sides): an older console reads the ticket without the field.
import { test } from "node:test";
import assert from "node:assert/strict";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";
import { answerLine } from "../src/workstation-api/server.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { inControl, project, useHome } from "../../tests/lib/control-fixture.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { resolutionMark, resolutionText, resolutionTitle } from "../../shared/src/ticket/resolution.ts";

useHome();
const rpc = async (f: { ctx: ReturnType<typeof fakeContext> }, req: object) =>
  JSON.parse(await answerLine(f.ctx, JSON.stringify(req), { handlers: HANDLERS, project: () => loadConfig(configPath()).project, commit: () => null }));

const sub = (id: string, extra: object) => ({ id, repository: "web", position: 1, rank: 1, status: "done", kind: "implementation", pr: null, branch: null, fixes: null, reason: null, text: "a", ...extra });
const read = async (subtasks: object[]) => {
  const ticket = {
    ticket: { id: "T-1", title: "Paginate", description: "d", status: "dev", priority: 2, repositories: [{ name: "web", base: "main" }] },
    subtasks, requests: [], comments: [],
  };
  const f = project(inControl(), [
    { match: "forge-team ticket T-1 --json", stdout: JSON.stringify(ticket) },
    { match: "forge-team mission T-1 --json", stdout: JSON.stringify({ spec: null, answers: null, split: null }) },
  ]);
  return rpc(f, { v: 1, verb: "ticket.read", params: { id: "T-1" } });
};

test("a resolution sub-task is read with `resolves`, an ordinary one without it, and the client's schema accepts both", async () => {
  const resolution = sub("T-1.3", { rank: 3, title: resolutionTitle("T-1.1"), text: resolutionText({ replaced: "T-1.1", branch: "agent/T-1.1", event: 4, onTop: 1 }) });
  assert.ok(resolution.text.startsWith(resolutionMark("T-1.1", 4)));
  const a = await read([sub("T-1.1", {}), resolution]);
  assert.equal(a.ok, true, JSON.stringify(a));
  const [ordinary, resolving] = a.data.subtasks;
  assert.equal(Object.hasOwn(ordinary, "resolves"), false);
  assert.equal(resolving.resolves, "T-1.1");
  assert.equal(VERBS["ticket.read"].result.safeParse(a.data).success, true);
});

test("a reading without `resolves` (an older host) is accepted by the client's schema", async () => {
  const a = await read([sub("T-1.1", {})]);
  const old = { ...a.data, subtasks: a.data.subtasks.map(({ resolves: _r, ...rest }: Record<string, unknown>) => rest) };
  assert.equal(VERBS["ticket.read"].result.safeParse(old).success, true);
});
