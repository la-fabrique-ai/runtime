// T-189 : ce que le moteur de la console garde du passage de CI d'un exécuteur que l'hôte dit (règle 2 : un champ optionnel, lu d'un hôte qui peut dire
// autre chose). Le dépôt et la branche seuls, nettoyés ; une autre forme n'est pas montrée, jamais « libre » deviné autrement.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ciOf } from "../console/engine/engine.ts";

test("the engine keeps the repository and the branch of a CI check, cleaned of control characters and bounded", () => {
  assert.deepEqual(ciOf({ repository: "web", branch: "origin/main" }), { repository: "web", branch: "origin/main" });
  const dirty = ciOf({ repository: "web", branch: `agent/x\u001b[2J${"y".repeat(300)}` })!;
  assert.ok(!dirty.branch.includes("\u001b"));
  assert.ok(dirty.branch.length <= 120);
});

test("anything else than a repository and a branch is no CI check", () => {
  for (const bad of [undefined, null, "origin/main", 3, [], {}, { repository: "web" }, { repository: 1, branch: "b" }]) assert.equal(ciOf(bad), undefined);
});
