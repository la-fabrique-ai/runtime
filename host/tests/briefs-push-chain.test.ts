// `forge team briefs-push … options={"chain":true}` (T-136, règle 1) : « enchaîner » est gardé avec les options du brief,
// par celui qui a envoyé ; une valeur qui n'est pas `true`, ou une clé inconnue, refuse tout.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parsePushOptions, writeBriefOptions } from "../src/services/briefs/options.ts";
import { chainOfBriefs, optionsOfBriefs, readSetOptions } from "../../shared/src/ticket/brief-options.ts";

const at = () => "2026-12-23T08:00:00.000Z";

test("chain given at the push is kept for the brief, with who and when, and is not one of the three options", () => {
  const store = mkdtempSync(join(tmpdir(), "briefs-"));
  mkdirSync(join(store, "shop"), { recursive: true });
  for (const n of ["a.md", "b.md"]) writeFileSync(join(store, "shop", n), n);
  writeBriefOptions(store, "shop", ["a.md", "b.md"], parsePushOptions('{"by":"alice","options":[],"chain":true}'), at);
  assert.deepEqual(chainOfBriefs(store, ["shop/a.md"]), { by: "alice", at: at() });
  assert.deepEqual(optionsOfBriefs(store, ["shop/a.md"]), {});
  // Un ticket qui cite deux briefs n'est enchaîné que si chacun l'a.
  writeBriefOptions(store, "shop", ["b.md"], null);
  assert.equal(chainOfBriefs(store, ["shop/a.md", "shop/b.md"]), undefined);
  assert.notEqual(chainOfBriefs(store, ["shop/a.md"]), undefined);
  assert.deepEqual(Object.keys(readSetOptions(store, "shop")), ["a.md"]);
});

test("a chain that is not true is refused", () => {
  for (const arg of ['{"by":"alice","options":[],"chain":false}', '{"by":"alice","options":[],"chain":"yes"}']) {
    assert.throws(() => parsePushOptions(arg), /options=<JSON>/, arg);
  }
});
