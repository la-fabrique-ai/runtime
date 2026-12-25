import { test } from "node:test";
import assert from "node:assert/strict";
import { isResolution, resolutionMark, resolutionText, resolutionTitle } from "../src/ticket/resolution.ts";

// T-154.3 (règle 7 : un parseur dont plusieurs lecteurs dépendent ; règle 1 : un texte d'agent ne se fait pas passer pour la marque).
const s = (over: Partial<{ id: string; kind: "implementation" | "fix"; title: string | null; text: string }> = {}) =>
  ({ id: "T-1.3", kind: "implementation" as const, title: resolutionTitle("T-1.2"), text: resolutionText({ replaced: "T-1.2", branch: "agent/T-1.2", event: 7, onTop: 1 }), ...over });

test("the mark written by forge is read back", () => {
  assert.deepEqual(isResolution(s()), true);
});

test("the same first line under another kind or another title is not a resolution: a defect text written by an agent cannot take the mark", () => {
  assert.equal(isResolution(s({ kind: "fix" })), false);
  assert.equal(isResolution(s({ title: "Fix of T-1.2" })), false);
  assert.equal(isResolution(s({ title: null })), false);
  assert.equal(isResolution(s({ text: `${resolutionMark("not an id!", 1)}\nx` })), false);
  assert.equal(isResolution(s({ text: `x\n${resolutionMark("T-1.2", 1)}` })), false);
});
