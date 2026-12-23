import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { holds, parseAgentSource, renderAgent, type KitTool } from "../src/services/project/kit-agents.ts";
import { referenceDir, referenceKit } from "../src/services/project/reference-kit.ts";

const TOOLS: KitTool[] = ["claude", "opencode", "codex"];
const READERS = ["conformity-reader", "security-reader"];
const NEW = [...READERS, "runner"];
const load = (n: string) => parseAgentSource(n, readFileSync(join(referenceDir(), "agents", `${n}.md`), "utf8"));

// Règle 1 : une frontière de sécurité. Le QA lance les trois ; ils sont dans le kit de l'exécuteur seul.
test("the QA's three sub-agents are in the executor's kit, and each is rendered for every tool", () => {
  for (const n of NEW) {
    assert.ok(referenceKit("executor").agents.includes(n), n);
    assert.ok(!referenceKit("control").agents.includes(n), n);
    for (const t of TOOLS) assert.ok(renderAgent(t, load(n)), `${n} under ${t}`);
  }
});

// Règle 1 : aucun des trois n'écrit, là où l'outil sait tenir la borne ; c'est l'outil qui la tient.
test("no new sub-agent has a write tool, under each tool that can hold the bound", () => {
  for (const n of NEW) {
    const s = load(n);
    assert.equal(s.write, false, n);
    assert.ok(holds("claude", "write") && holds("opencode", "write"));
    assert.doesNotMatch(renderAgent("claude", s)!, /^tools:.*\b(Edit|Write|NotebookEdit)\b/m, n);
    assert.match(renderAgent("opencode", s)!, /^ {2}edit: deny$/m, n);
  }
});

// Règle 1 : les lecteurs ne lancent rien ; le lanceur, lui, a un shell.
test("the readers have no shell where the tool holds it, and the runner has one", () => {
  for (const n of READERS) {
    const s = load(n);
    assert.equal(s.shell, false, n);
    assert.doesNotMatch(renderAgent("claude", s)!, /^tools:.*\bBash\b/m, n);
    assert.match(renderAgent("opencode", s)!, /^ {2}bash: deny$/m, n);
    // Codex : la borne est écrite, même si l'outil n'est pas compté comme la tenant.
    assert.match(renderAgent("codex", s)!, /^shell_tool = false$/m, n);
  }
  const runner = load("runner");
  assert.equal(runner.shell, true);
  assert.match(renderAgent("claude", runner)!, /^tools:.*\bBash\b/m);
  assert.doesNotMatch(renderAgent("opencode", runner)!, /bash: deny/);
});
