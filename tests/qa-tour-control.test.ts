// T-156 : le contrôle de la visite guidée par l'hôte, avec git pour de vrai (un dépôt jetable, aucune QA ne dit ce qui est couvert).
// Règle 1 (un chemin hors du dépôt, absent, un lien symbolique, un sous-module, un secret), règle 2 (un niveau hors de la liste,
// le renvoi deux fois au plus, le troisième passage marqué « pas complète » et jamais refusé), règle 7 (ce qui est couvert par
// morceau de diff : plage partielle, renommé, supprimé, binaire ; la sensibilité par sous-tâche et pour le ticket).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { controlTour, type TourEnv, type TourOutcome } from "../host/src/container-api/qa-tour.ts";
import { subtaskSensitivity, ticketSensitivity, tourReading, type QaTour } from "../shared/src/container-api/qa-tour.ts";
import { describeMissing, parseRaw, readPatch, uncovered, citationsOf } from "../shared/src/container-api/qa-tour-coverage.ts";

let dir: string;
let base: string;
let tip: string;
const run = (...args: string[]) => {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const write = (path: string, text: string | Buffer) => { mkdirSync(join(dir, path, ".."), { recursive: true }); writeFileSync(join(dir, path), text); };
const lines = (n: number, tag = "l") => Array.from({ length: n }, (_, i) => `${tag}${i + 1}`).join("\n") + "\n";

before(() => {
  dir = mkdtempSync(join(tmpdir(), "forge-tour-"));
  run("init", "-q", "-b", "main");
  write("keep.txt", lines(10));
  write("edit.txt", lines(40));
  write("old-name.txt", lines(5, "r"));
  write("gone.txt", lines(3, "g"));
  write("blob.bin", Buffer.from([0, 1, 2, 3]));
  write("pure-removal.txt", lines(20, "p"));
  run("add", "-A"); run("commit", "-q", "-m", "base");
  base = run("rev-parse", "HEAD");
  // The ticket: edits far apart in a file (two hunks), a rename, a deletion, a binary change, a new file, a pure removal,
  // a symbolic link and a submodule entry.
  write("edit.txt", lines(40).replace("l3\n", "L3\n").replace("l35\n", "L35\n"));
  run("mv", "old-name.txt", "new-name.txt");
  run("rm", "-q", "gone.txt");
  write("blob.bin", Buffer.from([0, 9, 9, 9]));
  write("added.txt", lines(6, "a"));
  write("pure-removal.txt", lines(20, "p").replace("p10\n", ""));
  symlinkSync("keep.txt", join(dir, "link.txt"));
  run("add", "-A");
  run("update-index", "--add", "--cacheinfo", `160000,${base},sub`);
  run("commit", "-q", "-m", "ticket");
  tip = run("rev-parse", "HEAD");
});
after(() => rmSync(dir, { recursive: true, force: true }));

const env = (over: Partial<TourEnv> = {}): TourEnv => ({
  git: async (_l, ...args) => {
    const r = spawnSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_LITERAL_PATHSPECS: "1" }, maxBuffer: 1 << 26 });
    return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
  },
  tip, baseTip: base, ships: [], ...over,
});
const step = (title: string, files: unknown[], over: Record<string, unknown> = {}) => ({ title, text: `${title}.`, files, sensitivity: "normal", reason: "it is plain", ...over });
const ALL = [
  { path: "edit.txt" }, { path: "old-name.txt" }, { path: "new-name.txt" }, { path: "gone.txt" }, { path: "blob.bin" }, { path: "added.txt" },
  { path: "pure-removal.txt" },
];
const tourOf = (steps: unknown[], commit = tip) => ({ commit, steps });
const refused = (o: TourOutcome): string => { assert.equal(o.kind, "refused"); return (o as { message: string }).message; };
const checked = (o: TourOutcome): QaTour => { assert.equal(o.kind, "checked", JSON.stringify(o)); return (o as { tour: QaTour }).tour; };

test("a changed symbolic link and a changed submodule stay in the list of what nothing covers: they cannot be cited", async () => {
  const msg = refused(await controlTour(tourOf([step("All", ALL)]), env(), [], 0));
  assert.match(msg, /link\.txt/);
  assert.match(msg, /sub /);
  assert.doesNotMatch(msg, /edit\.txt/);
});

test("a path outside the repository, or absent at the tested commit, is refused", async () => {
  for (const path of ["../etc/passwd", "/etc/passwd", "a/../b", "a//b", "dir/", ".git/config", "nope.txt", "a\\b", "a\nb"]) {
    const msg = refused(await controlTour(tourOf([step("x", [{ path }])]), env(), [], 0));
    assert.match(msg, /to fix/, path);
  }
});

test("a symbolic link and a submodule are refused as paths, a directory too", async () => {
  for (const [path, word] of [["link.txt", "symbolic link"], ["sub", "submodule"]] as const) {
    assert.match(refused(await controlTour(tourOf([step("x", [{ path }])]), env(), [], 0)), new RegExp(word));
  }
  assert.match(refused(await controlTour(tourOf([step("x", [{ path: "sub" }, { path: "keep.txt" }])]), env(), [], 0)), /submodule/);
});

test("a level outside the closed list, a secret, a wrong commit and a range past the end of the file are refused", async () => {
  assert.match(refused(await controlTour(tourOf([step("x", [{ path: "keep.txt" }], { sensitivity: "critical" })]), env(), [], 0)), /sensitivity must be one of high, normal, low/);
  const value = "hunter2-the-value-forge-handed-out";
  const secret = refused(await controlTour(tourOf([step("x", [{ path: "keep.txt" }], { text: `Uses ${value}` })]), env(), [value], 0));
  assert.doesNotMatch(secret, new RegExp(value));
  assert.match(secret, /text/);
  assert.match(refused(await controlTour(tourOf([step("x", [{ path: "keep.txt" }])], "b".repeat(40)), env(), [], 0)), /not the top of the stack/);
  assert.match(refused(await controlTour(tourOf([step("x", [{ path: "keep.txt", ranges: [{ from: 1, to: 99 }] }])]), env(), [], 0)), /has 10 lines/);
  assert.match(refused(await controlTour(tourOf([step("x", [{ path: "blob.bin", ranges: [{ from: 1, to: 1 }] }])]), env(), [], 0)), /binary/);
});

test("what nothing covers is never counted covered: the refusal lists it exactly, a partial range leaves the other hunk", async () => {
  // Only the first hunk of edit.txt (line 3) is cited: the one at line 35 stays, a whole-file citation covers both.
  const partial = refused(await controlTour(tourOf([step("x", [{ path: "edit.txt", ranges: [{ from: 1, to: 20 }] }])]), env(), [], 0));
  assert.match(partial, /edit\.txt lines 35-35/);
  assert.doesNotMatch(partial, /edit\.txt lines 3-3/);
  assert.doesNotMatch(partial, /edit\.txt \(the whole/);
  // A range is a fact about the final version: two ranges that touch cover a hunk between them.
  const both = refused(await controlTour(tourOf([step("x", [{ path: "edit.txt", ranges: [{ from: 3, to: 3 }, { from: 35, to: 35 }] }])]), env(), [], 0));
  assert.doesNotMatch(both, /edit\.txt/);
});

test("a rename is an addition plus a deletion: both paths are needed; a deleted file is cited by its path, read at the base", async () => {
  const only = refused(await controlTour(tourOf([step("x", [{ path: "new-name.txt" }])]), env(), [], 0));
  assert.match(only, /old-name\.txt/);
  assert.doesNotMatch(only, /new-name\.txt/);
  const deleted = refused(await controlTour(tourOf([step("x", [{ path: "gone.txt", ranges: [{ from: 1, to: 1 }] }])]), env(), [], 0));
  assert.match(deleted, /deleted by the ticket: cite its path without ranges/);
  assert.doesNotMatch(refused(await controlTour(tourOf([step("x", [{ path: "gone.txt" }])]), env(), [], 0)), /gone\.txt \(the whole/);
});

test("a binary change, and a pure removal, are covered by their path or by a range that touches the position", async () => {
  const none = refused(await controlTour(tourOf([step("x", [{ path: "keep.txt" }])]), env(), [], 0));
  assert.match(none, /blob\.bin \(the whole file/);
  assert.match(none, /pure-removal\.txt \(lines removed after line 9\)/);
  const touching = refused(await controlTour(tourOf([step("x", [{ path: "pure-removal.txt", ranges: [{ from: 10, to: 12 }] }])]), env(), [], 0));
  assert.doesNotMatch(touching, /pure-removal/);
  const far = refused(await controlTour(tourOf([step("x", [{ path: "pure-removal.txt", ranges: [{ from: 1, to: 5 }] }])]), env(), [], 0));
  assert.match(far, /pure-removal\.txt \(lines removed after line 9\)/);
});

test("a walkthrough goes back to the QA twice at most; the third done is never refused: the program puts the rest in a last step, not complete", async () => {
  const raw = tourOf([step("Edit", [{ path: "edit.txt" }])]);
  assert.match(refused(await controlTour(raw, env(), [], 0)), /1 of 2/);
  assert.match(refused(await controlTour(raw, env(), [], 1)), /2 of 2/);
  const third = checked(await controlTour(raw, env(), [], 2));
  assert.equal(third.complete, false);
  assert.equal(third.commit, tip);
  const last = third.steps.at(-1)!;
  assert.equal(last.generated, true);
  const paths = last.files.map((f) => f.path).sort();
  assert.deepEqual(paths, ["added.txt", "blob.bin", "gone.txt", "link.txt", "new-name.txt", "old-name.txt", "pure-removal.txt", "sub"]);
  // The step the QA wrote stays as it was written; a step that did not pass is dropped, never kept.
  assert.equal(third.steps[0]!.title, "Edit");
  const dropped = checked(await controlTour(tourOf([step("Bad", [{ path: "nope.txt" }], { sensitivity: "low" }), step("Edit", [{ path: "edit.txt" }])]), env(), [], 2));
  assert.deepEqual(dropped.steps.map((s) => s.title), ["Edit", "Not covered by the walkthrough"]);
  assert.equal(dropped.complete, false);
});

test("a miscellaneous step is accepted; the entries that cannot be cited are the only ones the program has to hold", async () => {
  // link.txt and sub cannot be cited: the walkthrough stays refused until the third done, where the program holds them.
  const third = checked(await controlTour(tourOf([step("Everything", [...ALL]), step("Miscellaneous", [{ path: "keep.txt" }])]), env(), [], 2));
  assert.deepEqual(third.steps.at(-1)!.files.map((f) => f.path).sort(), ["link.txt", "sub"]);
});

test("without links in the change a full walkthrough is complete; each step touches the sub-tasks whose branch changes its files", async () => {
  // A second repository state: the ticket without the link and the submodule.
  const clean = run("commit-tree", "-p", base, "-m", "clean", `${tip}^{tree}`);
  run("update-ref", "refs/heads/clean", clean);
  const cleanTree = run("rev-parse", `${clean}^{tree}`);
  assert.equal(cleanTree, run("rev-parse", `${tip}^{tree}`));
  // The mirror in which the sub-tasks live: two branches, one changing edit.txt, one changing added.txt.
  write("scratch", "x");
  run("rm", "-q", "--cached", "-f", "link.txt", "sub");
  run("commit", "-q", "-m", "drop the entries");
  const top = run("rev-parse", "HEAD");
  const one = run("commit-tree", "-p", base, "-m", "one", `${top}^{tree}`);
  const two = run("commit-tree", "-p", top, "-m", "two", `${top}^{tree}`);
  const fork = env({ tip: top, ships: [{ id: "T-9.1", tip: one, baseTip: base }, { id: "T-9.2", tip: two, baseTip: top }] });
  const highStep = step("Rights", [{ path: "edit.txt" }], { sensitivity: "high", reason: "a critical file" });
  const lowStep = step("Names", [{ path: "old-name.txt" }, { path: "new-name.txt" }, { path: "gone.txt" }, { path: "blob.bin" }, { path: "added.txt" }, { path: "pure-removal.txt" }], { sensitivity: "low" });
  const tour = checked(await controlTour({ commit: top, steps: [highStep, lowStep] }, fork, [], 0));
  assert.equal(tour.complete, undefined);
  // `one` changes everything the ticket changes, `two` nothing: the sub-tasks are computed by git, not written by the QA.
  assert.deepEqual(tour.steps.map((s) => s.subtasks), [["T-9.1"], ["T-9.1"]]);
  assert.equal(subtaskSensitivity(tour, "T-9.1"), "high");
  assert.equal(subtaskSensitivity(tour, "T-9.2"), null);
  assert.equal(ticketSensitivity(tour), "high");
  const reading = tourReading(tour)!;
  assert.deepEqual([reading.complete, reading.sensitivity, reading.subtasks], [true, "high", { "T-9.1": "high" }]);
});

test("a git that does not answer never refuses the QA: the walkthrough is not kept", async () => {
  const out = await controlTour(tourOf([step("x", [{ path: "keep.txt" }])]), env({ git: async () => { throw new (await import("../shared/src/system/context.ts")).ForgeError("git timed out"); } }), [], 0);
  assert.equal(out.kind, "unchecked");
  assert.equal((await controlTour(undefined, env(), [], 0)).kind, "none");
});

// Reads a whole patch as the per-file patches the host asks for: the section of a file is the text from its header to the next one.
function readEach(raw: string, patch: string) {
  const changes = parseRaw(raw);
  const sections = patch.split(/\n(?=diff --git )/);
  let at = 0;
  const counts = new Map<string, { added: number; deleted: number }>();
  for (const c of changes) {
    const mine = c.status === "T" ? sections.slice(at, at + 2) : sections.slice(at, at + 1);
    at += mine.length;
    const text = mine.join("\n");
    let added = 0, deleted = 0;
    for (const l of text.split("\n")) { const h = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(l); if (h) { deleted += h[1] === undefined ? 1 : Number(h[1]); added += h[2] === undefined ? 1 : Number(h[2]); } }
    counts.set(c.path, { added, deleted });
    readPatch(c, text, counts.get(c.path));
  }
  return changes;
}

test("the hunk reader and the coverage rule, on a diff as git prints it", () => {
  const raw = ":100644 100644 aaa bbb M\0f.txt\0:000000 100644 000 ccc A\0n.txt\0";
  const patch = "diff --git a/f.txt b/f.txt\n--- a/f.txt\n+++ b/f.txt\n@@ -2,0 +3,2 @@\n+x\n+y\n@@ -9 +11 @@\n-a\n+b\ndiff --git a/n.txt b/n.txt\nnew file mode 100644\n--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1,3 @@\n+1\n+2\n+3\n";
  const changes = readEach(raw, patch);
  assert.deepEqual(changes.map((c) => c.hunks), [[{ newStart: 3, newCount: 2 }, { newStart: 11, newCount: 1 }], [{ newStart: 1, newCount: 3 }]]);
  const missing = uncovered(changes, citationsOf([{ path: "f.txt", ranges: [{ from: 3, to: 4 }] }]));
  assert.deepEqual(missing.map(describeMissing), ["f.txt lines 11-11", "n.txt lines 1-3"]);
});

test("a file that becomes a symbolic link, and the reverse, is read as one changed file that only its path covers", () => {
  const repo = mkdtempSync(join(tmpdir(), "forge-tour-type-"));
  const git = (...args: string[]) => {
    const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: repo, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  try {
    git("init", "-q", "-b", "main");
    writeFileSync(join(repo, "a"), lines(3));
    writeFileSync(join(repo, "b"), lines(3));
    symlinkSync("a", join(repo, "l"));
    git("add", "-A");
    git("commit", "-q", "-m", "one");
    rmSync(join(repo, "a"));
    symlinkSync("b", join(repo, "a"));
    rmSync(join(repo, "l"));
    writeFileSync(join(repo, "l"), lines(2));
    git("add", "-A");
    git("commit", "-q", "-m", "two");
    const raw = git("diff", "--raw", "-z", "--no-renames", "HEAD~1", "HEAD");
    const patch = git("diff", "-U0", "--no-renames", "--no-color", "HEAD~1", "HEAD");
    const changes = readEach(raw, patch);
    assert.deepEqual(changes.map((c) => [c.path, c.status, c.mode]), [["a", "T", "120000"], ["l", "T", "100644"]]);
    assert.deepEqual(changes[1]!.hunks, [{ newStart: 1, newCount: 2 }]);
    assert.deepEqual(uncovered(changes, citationsOf([])).map((m) => m.path), ["a", "l"]);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});
