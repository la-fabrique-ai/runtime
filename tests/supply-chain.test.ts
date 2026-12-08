import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Les réglages de pnpm contre la chaîne d'approvisionnement
// (docs/superpowers/specs/2026-12-06-host-rpc-design.md, §6b) : lus comme du texte.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("pnpm-workspace.yaml keeps the supply-chain settings", () => {
  const y = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8");
  assert.match(y, /^minimumReleaseAge: 10080$/m);
  assert.match(y, /^trustPolicy: no-downgrade$/m);
  assert.doesNotMatch(y, /dangerouslyAllowAllBuilds/);
  assert.doesNotMatch(y, /^strictDepBuilds: false$/m);
  assert.doesNotMatch(y, /^blockExoticSubdeps: false$/m);
  // allowBuilds is absent, or present and empty.
  assert.doesNotMatch(y, /^allowBuilds:\s*\n\s+\S/m);
});

test("package.json pins pnpm and every runtime dependency exactly", () => {
  const p = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.match(p.packageManager, /^pnpm@\d+\.\d+\.\d+$/);
  for (const v of Object.values(p.dependencies ?? {})) assert.match(v as string, /^\d+\.\d+\.\d+$/);
  assert.equal(existsSync(join(root, "package-lock.json")), false);
});
