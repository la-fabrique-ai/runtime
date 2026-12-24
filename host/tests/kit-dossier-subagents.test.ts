import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { holds, parseAgentSource, renderAgent, type KitTool } from "../src/services/project/kit-agents.ts";
import { referenceDir, referenceKit } from "../src/services/project/reference-kit.ts";

const TOOLS: KitTool[] = ["claude", "opencode", "codex"];
// Les sous-agents du dossier de la QA (T-147) : un par pièce.
const PIECES = ["delivery-reader", "frame-reader", "human-tests-writer", "summary-writer"];
const load = (n: string) => parseAgentSource(n, readFileSync(join(referenceDir(), "agents", `${n}.md`), "utf8"));

// Règle 1 : une frontière de sécurité. Seule la QA les lance : ils sont dans le kit de l'exécuteur, jamais du contrôle.
test("each dossier sub-agent is in the executor's kit only, and rendered for every tool", () => {
  for (const n of PIECES) {
    assert.ok(referenceKit("executor").agents.includes(n), n);
    assert.ok(!referenceKit("control").agents.includes(n), n);
    for (const t of TOOLS) assert.ok(renderAgent(t, load(n)), `${n} under ${t}`);
  }
});

// Règle 1 : aucun n'écrit ni ne lance rien, là où l'outil sait tenir la borne ; c'est l'outil qui la tient.
test("each dossier sub-agent has no write tool and no shell, under each tool that can hold the bound", () => {
  assert.ok(holds("claude", "write") && holds("opencode", "write") && holds("claude", "shell") && holds("opencode", "shell"));
  for (const n of PIECES) {
    const s = load(n);
    assert.equal(s.write, false, n);
    assert.equal(s.shell, false, n);
    assert.doesNotMatch(renderAgent("claude", s)!, /^tools:.*\b(Edit|Write|NotebookEdit|Bash)\b/m, n);
    assert.match(renderAgent("opencode", s)!, /^ {2}edit: deny$/m, n);
    assert.match(renderAgent("opencode", s)!, /^ {2}bash: deny$/m, n);
    // Codex : la borne du shell est écrite, même si l'outil n'est pas compté comme la tenant.
    assert.match(renderAgent("codex", s)!, /^shell_tool = false$/m, n);
  }
});
