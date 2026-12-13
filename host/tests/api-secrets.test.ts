import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ensureSecret, readSecret, removeSecret, secretPath } from "../src/container-api/secrets.ts";
import { handedOutSecrets } from "../src/commands/internal/api-serve.ts";
import { parseConfig } from "../src/services/config/config.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "forge-secrets-"));
  process.env.XDG_DATA_HOME = root;
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  delete process.env.XDG_DATA_HOME;
});

// Raison 1 : le secret est l'identité d'une VM d'exécuteur ; seul l'utilisateur
// forge le lit, il ne change pas d'un appel à l'autre, et il part avec l'exécuteur.
test("an executor's secret: 32 random bytes in hex, private, stable, one per executor, removed with it", () => {
  const one = ensureSecret("agent-executor-1");
  assert.match(one, /^[0-9a-f]{64}$/);
  assert.equal(ensureSecret("agent-executor-1"), one);
  assert.equal(readSecret("agent-executor-1"), one);
  assert.notEqual(ensureSecret("agent-executor-2"), one);
  assert.equal(statSync(secretPath("agent-executor-1")).mode & 0o777, 0o600);
  assert.equal(statSync(dirname(secretPath("agent-executor-1"))).mode & 0o777, 0o700);
  removeSecret("agent-executor-1");
  assert.equal(readSecret("agent-executor-1"), null);
  assert.equal(readSecret("agent-executor-2") !== null, true);
  removeSecret("agent-executor-1");
});

test("a name that is not an instance name is refused, never a path", () => {
  for (const bad of ["../x", "a/b", "", "."]) assert.throws(() => ensureSecret(bad), /not an instance name/);
});

// Raison 1 : un texte qui porte le secret d'une VM (un compte rendu vers
// l'humain ou le Pilote) est refusé comme un autre secret distribué.
test("a VM executor's secret is one of the secrets a text may not hold", () => {
  const p = parseConfig("/c.json", { project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1, kind: "vm" } } }).project;
  const one = ensureSecret("agent-executor-1");
  assert.ok(handedOutSecrets(fakeContext(), p).includes(one));
});
