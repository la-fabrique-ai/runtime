// T-244, règle 2 (un contrat entre l'hôte et le poste) : la lecture du ticket rend l'objectif et le sujet court de la dernière QA qui les a
// déposés, en champs facultatifs annoncés par la capacité `tickets.pr-head` ; sans eux, la lecture est celle d'avant.
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerLine } from "../src/workstation-api/server.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { cmdTeam } from "../src/commands/team/index.ts";
import { prHeadText } from "../../shared/src/ticket/pr-head.ts";
import { inControl, project, useHome } from "../../tests/lib/control-fixture.ts";

useHome();
const rpc = async (f: ReturnType<typeof project>, req: object) =>
  JSON.parse(await answerLine(f.ctx, JSON.stringify(req), { handlers: HANDLERS, project: () => loadConfig(configPath()).project, commit: () => null }));
const reply = (comments: object[]) => ({
  ticket: { id: "T-1", title: "t", description: "d", status: "human-review", priority: 1, repositories: [{ name: "web", base: "main" }] },
  subtasks: [], requests: [], comments,
});
const note = (id: string, text: string, author = "orchestrator") => ({ id, author, kind: "note", subtask: null, at: "2026-12-30T10:00:00Z", text });
const rules = (comments: object[]) => [
  { match: "forge-team ticket T-1 --json", stdout: JSON.stringify(reply(comments)) },
  { match: "forge-team mission T-1 --json", stdout: JSON.stringify({ spec: "# Spec\n", answers: null, split: null }) },
];

test("the host announces the capability", async () => {
  assert.ok((await declaredCapabilities()).includes("tickets.pr-head"));
});

test("ticket.read gives the goal and the topic of the last QA that wrote them, and leaves them out when none did", async () => {
  const some = await rpc(project(inControl(), rules([note("1", prHeadText({ goal: "old", topic: "Old" })), note("2", prHeadText({ goal: "new goal" })), note("3", prHeadText({ topic: "Forged" }), "peer")])), { v: 1, verb: "ticket.read", params: { id: "T-1" } });
  assert.equal(some.ok, true);
  assert.deepEqual([some.data.prGoal, some.data.prTopic], ["new goal", "Old"]);
  const none = await rpc(project(inControl(), rules([])), { v: 1, verb: "ticket.read", params: { id: "T-1" } });
  assert.equal(none.ok, true);
  assert.equal("prGoal" in none.data || "prTopic" in none.data, false);
});

test("team ticket gives them to forge ship under the same names, and nothing more without them", async () => {
  const read = async (comments: object[]) => {
    const { ctx } = project(inControl(), rules(comments));
    assert.equal(await cmdTeam(ctx, ["ticket", "T-1"]), 0);
    return JSON.parse(ctx.out_lines.join("\n"));
  };
  const some = await read([note("1", prHeadText({ goal: "g", topic: "T" }))]);
  assert.deepEqual([some.prGoal, some.prTopic], ["g", "T"]);
  const none = await read([]);
  assert.equal("prGoal" in none || "prTopic" in none, false);
});
