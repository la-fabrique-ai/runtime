import { test } from "node:test";
import assert from "node:assert/strict";
import { answerLine } from "../src/workstation-api/server.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { inControl, project, useHome } from "../../tests/lib/control-fixture.ts";

// T-221.4, règle 6 : un ticket fini ou annulé n'a plus de pile, et `forge sync` y cherche pourtant son dépôt pour fermer une pull request sans objet.
useHome();
const rpc = async (f: ReturnType<typeof project>, req: object) =>
  JSON.parse(await answerLine(f.ctx, JSON.stringify(req), { handlers: HANDLERS, project: () => loadConfig(configPath()).project, commit: () => null }));

const line = (id: string, status: string, over: object = {}) => ({ id, title: id, status, priority: 1, waiting: 0, held: false, lastQa: null, prs: [],
  subtasks: { ready: 0, inDev: 0, done: 1, cancelled: 0 }, stack: null, rebasing: false, ...over });
const ticketReply = (status: string, repositories: object[]) => ({
  ticket: { id: "T-1", title: "t", description: "d", status, priority: 1, repositories },
  subtasks: [], requests: [], comments: [],
});
const mission = { spec: "# Spec\n", answers: null, split: null };

test("tickets.list gives a done and a cancelled ticket's repository without a stack, and nothing else of the base", async () => {
  const f = project(inControl(), [{ match: "forge-team tickets", stdout: JSON.stringify({ problems: [], tickets: [
    line("T-1", "done", { repositoryName: "web" }),
    line("T-2", "cancelled", { repositoryName: "web" }),
    line("T-3", "done", { repositoryName: "elsewhere" }),
    line("T-4", "done"),
  ] }) }]);
  const out = await rpc(f, { v: 1, verb: "tickets.list", params: { statuses: ["done", "cancelled"] } });
  assert.equal(out.ok, true);
  assert.deepEqual(out.data.tickets.map((t: Record<string, unknown>) => [t.id, t.base, t.baseBranch, t.repository]), [
    ["T-1", null, null, "o/web"], ["T-2", null, null, "o/web"], ["T-3", null, null, null], ["T-4", null, null, null],
  ]);
  assert.ok(out.data.tickets.every((t: Record<string, unknown>) => !("repositoryName" in t) && !("stack" in t)));
});

test("tickets.list keeps the stack's repository when there is one", async () => {
  const f = project(inControl(), [{ match: "forge-team tickets", stdout: JSON.stringify({ problems: [], tickets: [
    line("T-1", "human-review", { stack: { repository: "api", branch: "agent/T-1.1", base: "main" }, repositoryName: "api" }),
  ] }) }]);
  const out = await rpc(f, { v: 1, verb: "tickets.list" });
  assert.equal(out.data.tickets[0].repository, "o/API");
  assert.equal(out.data.tickets[0].baseBranch, "main");
});

for (const status of ["done", "cancelled"]) {
  test(`ticket.read gives a ${status} ticket's repository without a stack`, async () => {
    const read = async (repositories: object[]) => {
      const f = project(inControl(), [
        { match: "forge-team ticket T-1 --json", stdout: JSON.stringify(ticketReply(status, repositories)) },
        { match: "forge-team mission T-1 --json", stdout: JSON.stringify(mission) },
      ]);
      const out = await rpc(f, { v: 1, verb: "ticket.read", params: { id: "T-1" } });
      assert.equal(out.ok, true);
      return [out.data.base, out.data.baseBranch, out.data.repository];
    };
    assert.deepEqual(await read([{ name: "web", base: "main" }]), [null, null, "o/web"]);
    assert.deepEqual(await read([{ name: "elsewhere", base: "main" }]), [null, null, null]);
  });
}
