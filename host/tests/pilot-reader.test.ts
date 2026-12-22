import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { parseAgentSource, renderAgent, type KitTool } from "../src/services/project/kit-agents.ts";
import { installReferenceKit, referenceDir, referenceKit } from "../src/services/project/reference-kit.ts";

const source = () => parseAgentSource("pilot-reader", readFileSync(join(referenceDir(), "agents", "pilot-reader.md"), "utf8"));
const DEST: Record<KitTool, string> = {
  claude: "/home/aiuser/.claude/agents/pilot-reader.md",
  opencode: "/home/aiuser/.config/opencode/agents/pilot-reader.md",
  codex: "/home/aiuser/.codex/agents/pilot-reader.toml",
};

// Règle 1 : le Pilote lit des textes écrits par d'autres ; le lecteur qu'il lance n'a ni shell ni
// écriture, dans l'en-tête que chaque outil analyse, et les deux bornes sont exigées.
test("pilot-reader has no shell and no write in each tool's own header, or is not posed", () => {
  const s = source();
  assert.deepEqual([s.shell, s.write, s.required, s.size], [false, false, ["shell", "write"], "session"]);
  const claude = renderAgent("claude", s)!;
  assert.match(claude, /^tools: Read, Grep, Glob$/m);
  assert.doesNotMatch(claude, /^model:/m);
  const opencode = renderAgent("opencode", s)!;
  assert.match(opencode, /^permission:\n  bash: deny\n  edit: deny$/m);
  assert.doesNotMatch(opencode, /^model:/m);
  // Codex ne tient aucune des deux bornes : pas de sous-agent, le Pilote lit lui-même.
  assert.equal(renderAgent("codex", s), null);
});

// Règle 2 : le kit posé dans le conteneur de contrôle contient le sous-agent pour chaque outil qui le reçoit,
// et aucun exécuteur ne l'a.
test("the control's kit pushes pilot-reader for each tool that receives it; the executor's kit does not name it", async () => {
  assert.ok(referenceKit("control").agents.includes("pilot-reader"));
  assert.ok(!referenceKit("executor").agents.includes("pilot-reader"));
  for (const tool of ["claude", "opencode", "codex"] as const) {
    const c = fakeContext();
    await installReferenceKit(c, { name: "control", reference: referenceKit("control"), agent: tool });
    const pushed = c.calls.map((x) => x.join(" ")).some((x) => x.includes("node -e") && x.includes(` ${DEST[tool]} 644 `));
    assert.equal(pushed, tool !== "codex", tool);
  }
});
