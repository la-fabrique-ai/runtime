import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { holds, parseAgentSource, renderAgent, type KitTool } from "../src/services/project/kit-agents.ts";
import { referenceDir, referenceKit } from "../src/services/project/reference-kit.ts";

const TOOLS: KitTool[] = ["claude", "opencode", "codex"];
const tour = () => parseAgentSource("tour-writer", readFileSync(join(referenceDir(), "agents", "tour-writer.md"), "utf8"));

// Règle 1 : seule la QA le lance (kit de l'exécuteur, jamais du contrôle) ; il lit le dépôt avec git mais n'écrit rien.
test("tour-writer is in the executor's kit only, has a shell and no write tool, under each tool", () => {
  assert.ok(referenceKit("executor").agents.includes("tour-writer"));
  assert.ok(!referenceKit("control").agents.includes("tour-writer"));
  const s = tour();
  assert.equal(s.shell, true);
  assert.equal(s.write, false);
  for (const t of TOOLS) assert.ok(renderAgent(t, s), t);
  assert.ok(holds("claude", "write") && holds("opencode", "write"));
  assert.doesNotMatch(renderAgent("claude", s)!, /^tools:.*\b(Edit|Write|NotebookEdit)\b/m);
  assert.match(renderAgent("opencode", s)!, /^ {2}edit: deny$/m);
});
