// `brief-options-spent` (T-139) : l'hôte retire l'entrée dont l'orchestrateur a passé les options, seulement si elle porte
// encore l'empreinte donnée (un nouvel envoi entre-temps garde ses options), et il n'est écrit que pour le contrôle.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spendBriefOptions, writeBriefOptions } from "../src/services/briefs/options.ts";
import { entryHash, readSetOptions } from "../../shared/src/ticket/brief-options.ts";

function store(): string {
  const s = mkdtempSync(join(tmpdir(), "forge-spent-"));
  mkdirSync(join(s, "shop"));
  writeFileSync(join(s, "shop", "a.md"), "a\n");
  writeFileSync(join(s, "shop", "b.md"), "b\n");
  return s;
}

test("only the entries given are retired, and only when they still carry the hash given", () => {
  const s = store();
  writeBriefOptions(s, "shop", ["a.md", "b.md"], { by: "alice", options: ["launch"] });
  const hash = entryHash(s, "shop", "a.md")!;
  assert.equal(spendBriefOptions(s, [{ set: "shop", name: "a.md", hash: "0".repeat(64) }]), 0);
  assert.deepEqual(Object.keys(readSetOptions(s, "shop")), ["a.md", "b.md"]);
  assert.equal(spendBriefOptions(s, [{ set: "shop", name: "a.md", hash }]), 1);
  assert.deepEqual(Object.keys(readSetOptions(s, "shop")), ["b.md"]);
});

test("a malformed list is refused whole", () => {
  const s = store();
  for (const bad of [null, "x", [{ set: "shop", name: "a.md" }], [{ set: "../x", name: "a.md", hash: "0".repeat(64) }], [{ set: "shop", name: "a.md", hash: "0".repeat(64), extra: 1 }]]) {
    assert.throws(() => spendBriefOptions(s, bad), /entries must be/);
  }
});
