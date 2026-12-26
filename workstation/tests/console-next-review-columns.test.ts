// T-180.3: the diff laid out in two columns (rule 7: a logic the screen leans on, its nominal cases): an added line, a removed line, a run of removals facing a run of additions, a new file, a file that
// ends without a line break. The two sides share one row, so they scroll together.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePatch } from "../../shared/src/console-engine/code-diff.ts";
import { splitRows } from "../console/screen-next/ticket/diff-columns.ts";

const rows = (patch: string) => splitRows(parsePatch(patch)[0]!.lines).map((r) => r.kind === "hunk" ? "@" : `${r.left.kind}:${r.left.n ?? "-"}|${r.right.kind}:${r.right.n ?? "-"}`);

test("a context line is on both sides; a removal faces the addition that follows it; the side with fewer lines gets empty cells", () => {
  const patch = ["diff --git a/f b/f", "--- a/f", "+++ b/f", "@@ -1,4 +1,5 @@", " one", "-two", "+TWO", "+TWO-B", "-three", " four", ""].join("\n");
  assert.deepEqual(rows(patch), ["@", "ctx:1|ctx:1", "del:2|add:2", "empty:-|add:3", "del:3|empty:-", "ctx:4|ctx:4"]);
});

test("an addition alone has an empty left cell and a removal alone an empty right one", () => {
  const added = ["diff --git a/f b/f", "--- a/f", "+++ b/f", "@@ -1,1 +1,2 @@", " one", "+two", ""].join("\n");
  assert.deepEqual(rows(added), ["@", "ctx:1|ctx:1", "empty:-|add:2"]);
  const removed = ["diff --git a/f b/f", "--- a/f", "+++ b/f", "@@ -1,2 +1,1 @@", " one", "-two", ""].join("\n");
  assert.deepEqual(rows(removed), ["@", "ctx:1|ctx:1", "del:2|empty:-"]);
});

test("a new file has only its right side; the missing line break at the end of a file stays on its line", () => {
  const fresh = ["diff --git a/n b/n", "new file mode 100644", "--- /dev/null", "+++ b/n", "@@ -0,0 +1,2 @@", "+a", "+b", ""].join("\n");
  assert.deepEqual(rows(fresh), ["@", "empty:-|add:1", "empty:-|add:2"]);
  const noEol = ["diff --git a/f b/f", "--- a/f", "+++ b/f", "@@ -1,1 +1,1 @@", "-old", "+new", "\\ No newline at end of file", ""].join("\n");
  const last = splitRows(parsePatch(noEol)[0]!.lines).at(-1)!;
  assert.ok(last.kind === "pair" && last.right.noEol && !last.left.noEol);
});
