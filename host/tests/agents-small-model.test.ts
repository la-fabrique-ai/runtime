// Le petit modèle des sous-agents du kit (T-121) dans les réglages des agents : le champ du profil.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ForgeError } from "../../shared/src/system/context.ts";
import { parseProfile, parseSettings, profileArgs, readAgentSettings, writeAgentSettings, defaultSettings, applyChange } from "../src/services/project/agents.ts";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";

// Règle 2 : le champ du profil dans agents.json, l'hôte l'écrit et le relit ; un fichier d'avant n'en a pas.
test("smallModel is written to agents.json, read back, and absent for a profile without one", () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-small-"));
  try {
    const path = join(dir, "agents.json");
    const s = applyChange(defaultSettings(), { role: "dev" }, { agent: "codex", model: null, effort: null, smallModel: "gpt-6.2-mini" });
    writeAgentSettings(s, path);
    assert.equal(JSON.parse(readFileSync(path, "utf8")).roles.dev.smallModel, "gpt-6.2-mini");
    assert.equal(readAgentSettings(path).roles.dev.smallModel, "gpt-6.2-mini");
    assert.ok(!("smallModel" in readAgentSettings(path).roles.qa));
    assert.ok(!("smallModel" in parseProfile({ agent: "claude", model: null, effort: null }, "p")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Règle 1 : un nom hors forme est refusé avant d'être écrit (il arrive dans un fichier et un argument de forge-agent).
test("a malformed small model is refused like a role's model", () => {
  const p = (agent: string, smallModel: unknown) => () => parseProfile({ agent, model: null, effort: null, smallModel }, "p");
  for (const bad of ["a b", "x\nmodel: y", "-x", 'a"b', "", 3]) assert.throws(p("claude", bad), ForgeError, String(bad));
  // OpenCode : fournisseur/modèle.
  assert.throws(p("opencode", "claude-haiku-5-5"), ForgeError);
  assert.equal(p("opencode", "anthropic/claude-haiku-5-5")().smallModel, "anthropic/claude-haiku-5-5");
  assert.throws(() => parseSettings({ version: 1, roles: { dev: { agent: "codex", smallModel: "a b" } } }, "f"), ForgeError);
});

// Règle 2 : ce que forge-agent reçoit ; un profil par défaut ne reçoit rien.
test("the small model goes to forge-agent as --forge-small-model, and only when set", () => {
  assert.deepEqual(profileArgs({ agent: "opencode", model: null, effort: null, smallModel: "anthropic/claude-haiku-5-5" }),
    ["--forge-agent", "opencode", "--forge-small-model", "anthropic/claude-haiku-5-5"]);
  assert.deepEqual(profileArgs({ agent: "claude", model: null, effort: null, smallModel: null }), []);
  assert.deepEqual(profileArgs({ agent: "claude", model: null, effort: null, smallModel: "haiku" }), ["--forge-agent", "claude", "--forge-small-model", "haiku"]);
});

// Règle 2 : le contrat du protocole : le champ est optionnel dans le profil que le poste envoie, et l'hôte le déclare.
test("agents.write accepts a profile with or without smallModel, and the host declares the capability", async () => {
  const ok = (profile: object) => VERBS["agents.write"].params.safeParse({ target: "dev", profile }).success;
  assert.ok(ok({ agent: "codex", model: null, effort: null }));
  assert.ok(ok({ agent: "codex", model: null, effort: null, smallModel: "gpt-6.2-mini" }));
  assert.ok(!ok({ agent: "codex", model: null, effort: null, smallModel: "" }));
  assert.ok((await declaredCapabilities()).includes("agents.small-model"));
});
