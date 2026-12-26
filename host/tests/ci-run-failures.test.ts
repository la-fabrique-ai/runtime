// Ce que l'hôte garde d'un rouge (T-186.1) : les lignes des tests en échec, où qu'elles soient dans la sortie, passent en
// tête, la fin suit, dans la même borne et avec le même nettoyage (règles 6 et 7). Le script est lancé pour de bon, sur
// la sortie réelle du lanceur de tests de Node, pas sur un faux.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readOutcome, WRAPPER } from "../src/container-api/ci-run.ts";
import { CI_OUTPUT_MAX, cleanCiOutputWithFailures, parseCiResult } from "../../shared/src/container-api/ci.ts";

const NONCE = "forge-ci-test";

// Lance le script de l'hôte sur une commande, comme l'exécuteur : le même argument pour chaque valeur.
function runWrapper(command: string): ReturnType<typeof readOutcome> {
  const dir = mkdtempSync(join(tmpdir(), "forge-ci-fail-"));
  const r = spawnSync("bash", ["-c", WRAPPER, "_", dir, "60", command, "20000", NONCE], { encoding: "utf8", env: { ...process.env, NODE_TEST_CONTEXT: undefined } });
  return readOutcome(r.stdout, NONCE, 60, r.status ?? -1);
}

// Un fichier de test qui échoue tout de suite, puis un bruit long : le nom du test est à plus de 20 000 octets de la fin.
function failingThenNoise(): string {
  const dir = mkdtempSync(join(tmpdir(), "forge-ci-src-"));
  const file = join(dir, "early.test.mjs");
  writeFileSync(file, `import { test } from "node:test";
import assert from "node:assert/strict";
test("engine starts a detached engine", () => { assert.deepEqual({ down: true }, { up: 1 }); });
test("another good one", () => {});
`);
  return `node --test --test-reporter=spec ${file}; rc=$?; i=0; while [ $i -lt 4000 ]; do echo "noise line $i padding padding padding"; i=$((i+1)); done; exit $rc`;
}

test("a failure far above the end of a long output still names the test, in the bound and cleaned", () => {
  const got = runWrapper(failingThenNoise());
  assert.equal(got.kind, "ran");
  if (got.kind !== "ran") return;
  assert.notEqual(got.code, 0);
  assert.ok(!got.output.includes("engine starts"), "the end of the output is only noise");
  const kept = cleanCiOutputWithFailures(got.output, got.failures ?? "", ["noise line 3999"]);
  assert.ok(kept.includes("✖ engine starts a detached engine"));
  assert.ok(kept.includes("AssertionError"));
  assert.ok(kept.includes("noise line 3998"), "the end follows");
  assert.ok(kept.includes("[removed]"), "secrets are still masked");
  assert.ok(Buffer.byteLength(kept, "utf8") <= CI_OUTPUT_MAX + 16);
  assert.ok(kept.indexOf("✖ engine") < kept.indexOf("noise line 3998"));
});

test("the kept result keeps its exact shape, with the failing test in its output", () => {
  const got = runWrapper(failingThenNoise());
  assert.equal(got.kind, "ran");
  if (got.kind !== "ran") return;
  const result = {
    repository: "web", branch: "agent/T-1.1", tip: "a".repeat(40), outcome: "red", reason: null, exitCode: got.code,
    output: cleanCiOutputWithFailures(got.output, got.failures ?? "", []), seconds: got.seconds, finishedAt: "2026-12-26T10:00:00.000Z",
  };
  assert.notEqual(parseCiResult(result), null);
});

test("failure lines are data: escape sequences, direction marks and a repeated line of the end do not get through", () => {
  const kept = cleanCiOutputWithFailures("tail\n✖ in the end", "\u001b[31m✖ named above\u001b[0m\u202e\n✖ in the end\n✖ named above", []);
  assert.equal(kept.split("✖ named above").length, 2);
  assert.equal(kept.split("✖ in the end").length, 2);
  assert.ok(!kept.includes("\u001b") && !kept.includes("\u202e"));
});

test("without failure lines the kept output is the end alone, as before", () => {
  assert.equal(cleanCiOutputWithFailures("some end", "", []), "some end");
});

test("a command that passes keeps nothing to filter, and a script with no markers is read as before", () => {
  const green = runWrapper("echo fine");
  assert.equal(green.kind, "ran");
  if (green.kind === "ran") { assert.equal(green.code, 0); assert.equal(green.failures, ""); }
  const old = readOutcome(`some output\n${NONCE} 2 5\n`, NONCE, 60, 2);
  assert.equal(old.kind === "ran" ? old.failures : "x", undefined);
});
