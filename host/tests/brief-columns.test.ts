// Le verbe `briefs.columns`, côté hôte : ses paramètres (règle 1), sa capacité et sa réponse (règle 2).
import assert from "node:assert/strict";
import { test } from "node:test";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";
import type { ProjectConfig } from "../../shared/src/config/project-config.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { inControl, project, useHome } from "../../tests/lib/control-fixture.ts";

useHome();

const studio = (): ProjectConfig => {
  const p = loadConfig(configPath()).project!;
  return { ...p, briefs: { ...p.briefs, studio: { folder: "", set: "specs" } } };
};
const call = (params: Record<string, unknown>, human: Record<string, unknown>) => {
  const f = project(inControl({ human }));
  return { ctx: f.ctx, done: HANDLERS["briefs.columns"]!(f.ctx, studio(), params as never, null, Date.now() + 30_000) };
};
const code = (e: unknown) => (e as { code?: string }).code;

test("briefs.columns: names and values are checked by the schema; the capability is declared", async () => {
  const ok = (params: unknown) => VERBS["briefs.columns"].params.safeParse(params).success;
  assert.equal(ok({ set: "specs", path: "Needs/a.md", values: { Priority: null, Tags: ["a"] } }), true);
  for (const bad of [{ set: "../x", path: "a.md", values: { a: 1 } }, { set: "specs", path: "../a.md", values: { a: 1 } }, { set: "specs", path: "a.md", values: {} },
    { set: "specs", path: "a.md", values: [1] }, { set: "specs", path: "a.md", values: { a: "x".repeat(70_000) } }]) assert.equal(ok(bad), false, JSON.stringify(bad).slice(0, 60));
  assert.ok((await declaredCapabilities()).includes("briefs.columns"));
});

test("briefs.columns: only the Studio's set reaches the reserved channel, and its answer is read by field", async () => {
  const reply = { ok: true, columns: ["Priority"], ignored: [], reread: false, replaced: [{ column: "Priority", value: "High", more: "x" }], more: "x" };
  const good = call({ set: "specs", path: "a.md", values: { Priority: "Low" } }, reply);
  assert.deepEqual(await good.done, { set: "specs", path: "a.md", columns: ["Priority"], ignored: [], reread: false, replaced: [{ column: "Priority", value: "High" }] });
  const other = call({ set: "shop", path: "a.md", values: { Priority: "Low" } }, reply);
  await assert.rejects(other.done, (e) => code(e) === "refused");
  assert.ok(!other.ctx.calls.some((c) => c.join(" ").includes("human-client")));
  await assert.rejects(call({ set: "specs", path: "../a.md", values: { a: 1 } }, reply).done, (e) => code(e) === "usage");
});
