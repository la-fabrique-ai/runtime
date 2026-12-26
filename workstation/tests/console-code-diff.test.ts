// T-180.2 (rule 7: a logic several callers depend on): the cut of git's patch text into lines, and the marks for control characters. Pure: strings in, data out.
import assert from "node:assert/strict";
import { test } from "node:test";
import { LINE_MAX, parsePatch, visible } from "../../shared/src/console-engine/code-diff.ts";

const modified = `diff --git a/a.txt b/a.txt
index 111..222 100644
--- a/a.txt
+++ b/a.txt
@@ -1,3 +1,3 @@ context
 keep
-old
+new
 end
\\ No newline at end of file
`;

test("a modified file: added, removed and context lines carry their numbers on each side, and the missing end of line is marked on its line", () => {
  const [file] = parsePatch(modified);
  assert.deepEqual([file!.status, file!.oldPath, file!.newPath, file!.binary], ["modified", "a.txt", "a.txt", false]);
  assert.deepEqual(file!.lines.map((l) => [l.kind, l.old, l.new, l.text, l.noEol === true]), [
    ["hunk", null, null, "@@ -1,3 +1,3 @@ context", false], ["ctx", 1, 1, "keep", false], ["del", 2, null, "old", false], ["add", null, 2, "new", false], ["ctx", 3, 3, "end", true],
  ]);
});

test("a new file, a deleted file, a rename and a binary file", () => {
  const files = parsePatch(`diff --git a/n.txt b/n.txt
new file mode 100644
--- /dev/null
+++ b/n.txt
@@ -0,0 +1,2 @@
+one
+two
diff --git a/d.txt b/d.txt
deleted file mode 100644
--- a/d.txt
+++ /dev/null
@@ -1 +0,0 @@
-gone
diff --git a/x.txt b/y.txt
similarity index 90%
rename from x.txt
rename to y.txt
diff --git a/b.bin b/b.bin
Binary files a/b.bin and b/b.bin differ
`);
  assert.deepEqual(files.map((x) => [x.status, x.oldPath, x.newPath, x.binary, x.lines.length]), [
    ["added", null, "n.txt", false, 3], ["deleted", "d.txt", null, false, 2], ["renamed", "x.txt", "y.txt", false, 0], ["modified", null, null, true, 0],
  ]);
});

test("a line of content that looks like git's own header does not start a file, and an empty patch has no file", () => {
  const [file] = parsePatch(`diff --git a/a b/a
--- a/a
+++ b/a
@@ -1 +1 @@
-diff --git a/fake b/fake
+--- a/fake
`);
  assert.deepEqual(file!.lines.map((l) => [l.kind, l.text]), [["hunk", "@@ -1 +1 @@"], ["del", "diff --git a/fake b/fake"], ["add", "--- a/fake"]]);
  assert.deepEqual(parsePatch(""), []);
});

test("controls, bidirectional and invisible characters become marks; a tab and ordinary text stay; a line over the bound is cut and says so", () => {
  assert.deepEqual(visible("a\tb"), { text: "a\tb", marked: false });
  assert.deepEqual(visible("x\u001b[2Jy\u202e\u200b\u007f\r"), { text: "x⟦U+001B⟧[2Jy⟦U+202E⟧⟦U+200B⟧⟦U+007F⟧⟦U+000D⟧", marked: true });
  const [file] = parsePatch(`diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -0,0 +1 @@\n+${"x".repeat(LINE_MAX + 5)}\n`);
  const line = file!.lines[1]!;
  assert.deepEqual([line.text.length, line.cut], [LINE_MAX, true]);
});
