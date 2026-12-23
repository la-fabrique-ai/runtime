// Les options d'un brief (T-136) : le fichier que l'hôte écrit est lisible par le groupe de l'orchestrateur, quel que soit
// l'umask (règle 6) ; une lecture qui échoue ne coche rien et le dit (règle 1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeBriefOptions } from "../src/services/briefs/options.ts";
import { briefOptionsPath, optionsOfBriefs, readSetOptions } from "../../shared/src/ticket/brief-options.ts";

const given = { by: "human", options: ["launch" as const] };

test("an options file written under a strict umask is readable by the group and the others, and so is its folder", () => {
  const store = mkdtempSync(join(tmpdir(), "briefs-"));
  mkdirSync(join(store, "shop"), { recursive: true });
  writeFileSync(join(store, "shop", "a.md"), "a");
  const old = process.umask(0o077);
  try {
    writeBriefOptions(store, "shop", ["a.md"], given);
  } finally {
    process.umask(old);
  }
  const path = briefOptionsPath(store, "shop");
  assert.equal(statSync(path).mode & 0o044, 0o044);
  assert.equal(statSync(join(store, ".forge", "options")).mode & 0o055, 0o055);
  assert.deepEqual(Object.keys(optionsOfBriefs(store, ["shop/a.md"])), ["launch"]);
});

test("an options file that cannot be read gives no option, and says so", () => {
  const store = mkdtempSync(join(tmpdir(), "briefs-"));
  mkdirSync(join(store, ".forge", "options"), { recursive: true });
  const path = briefOptionsPath(store, "shop");
  writeFileSync(path, "{not json");
  const said: string[] = [];
  assert.deepEqual(optionsOfBriefs(store, ["shop/a.md"], (m) => said.push(m)), {});
  assert.equal(said.length, 1);
  assert.deepEqual(readSetOptions(store, "shop"), {});
  // Absent : aucune option, rien à dire.
  const none: string[] = [];
  readSetOptions(store, "other", (m) => none.push(m));
  assert.deepEqual(none, []);
  chmodSync(path, 0o600);
});
