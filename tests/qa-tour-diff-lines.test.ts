// T-166 : le contrôle de la visite lit le diff fichier par fichier, avec git pour de vrai (un dépôt jetable). Règle 1 (une frontière :
// le contenu d'un fichier ne décide de rien dans le texte de git), règle 2 (le recoupement avec les comptes de git, les causes fermées de
// « non vérifié »), règle 7 (le niveau de l'étape que le programme ajoute).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { controlTour, TourUncheckedError, TOUR_DIFF_FILES_MAX, type TourEnv, type TourOutcome } from "../host/src/container-api/qa-tour.ts";
import type { QaTour } from "../shared/src/container-api/qa-tour.ts";

let dir: string;
let base: string;
let tip: string;
const run = (...args: string[]) => {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const write = (path: string, text: string | Buffer) => { mkdirSync(join(dir, path, ".."), { recursive: true }); writeFileSync(join(dir, path), text); };

// Line separators other than the line feed, and text shaped like the lines of a patch: all of it is content.
const ODD = ["a\rdiff --git a/x b/x\rb", "c diff --git a/y b/y d", "e\u0085diff --git a/z b/z\u000bf\u000cg", "@@ -1 +1 @@\r@@ -9 +9 @@"];

before(() => {
  dir = mkdtempSync(join(tmpdir(), "forge-tour-lines-"));
  run("init", "-q", "-b", "main");
  write("one.txt", "1\n2\n3\n");
  write("two.txt", "x\n");
  run("add", "-A"); run("commit", "-q", "-m", "base");
  base = run("rev-parse", "HEAD");
  write("one.txt", `1\n${ODD.join("\n")}\n3\n`);
  write("two.txt", `x\n${ODD.join("\n")}\n`);
  write("three.txt", `${ODD.join("\n")}\n`);
  run("add", "-A"); run("commit", "-q", "-m", "ticket");
  tip = run("rev-parse", "HEAD");
});
after(() => rmSync(dir, { recursive: true, force: true }));

const real: TourEnv["git"] = async (_l, ...args) => {
  const r = spawnSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_LITERAL_PATHSPECS: "1" }, maxBuffer: 1 << 26 });
  return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
};
const env = (over: Partial<TourEnv> = {}): TourEnv => ({ git: real, tip, baseTip: base, ships: [], ...over });
const step = (title: string, files: unknown[], over: Record<string, unknown> = {}) => ({ title, text: `${title}.`, files, sensitivity: "normal", reason: "it is plain", ...over });
const ALL = [{ path: "one.txt" }, { path: "two.txt" }, { path: "three.txt" }];
const checked = (o: TourOutcome): QaTour => { assert.equal(o.kind, "checked", JSON.stringify(o)); return (o as { tour: QaTour }).tour; };
const cause = (o: TourOutcome): string => { assert.equal(o.kind, "unchecked"); return (o as { cause: string }).cause; };

test("a file whose content holds other line separators, or the look of a patch header, does not change what the diff says", async () => {
  const tour = checked(await controlTour({ commit: tip, steps: [step("All", ALL)] }, env(), [], 0));
  assert.equal(tour.complete, undefined);
  // The ranges are exact: a part covers the lines it changed, and nothing is invented from the content.
  const partial = await controlTour({ commit: tip, steps: [step("One", [{ path: "one.txt", ranges: [{ from: 2, to: 5 }] }, { path: "two.txt" }, { path: "three.txt" }])] }, env(), [], 0);
  assert.equal(checked(partial).complete, undefined);
});

test("hunks that do not add up to the counts of git leave the walkthrough unchecked, with the cause unreadable diff", async () => {
  const lying: TourEnv["git"] = async (l, ...args) => {
    const r = await real(l, ...args);
    return args.includes("--numstat") ? { ...r, stdout: r.stdout.replace(/^\d+/, "99") } : r;
  };
  assert.equal(cause(await controlTour({ commit: tip, steps: [step("All", ALL)] }, env({ git: lying }), [], 0)), "unreadable-diff");
  const dropped: TourEnv["git"] = async (l, ...args) => {
    const r = await real(l, ...args);
    return args.includes("--numstat") ? { ...r, stdout: r.stdout.slice(r.stdout.indexOf("\0") + 1) } : r;
  };
  assert.equal(cause(await controlTour({ commit: tip, steps: [step("All", ALL)] }, env({ git: dropped }), [], 0)), "unreadable-diff");
});

test("the closed causes: a git that times out, answers too much, errors, and a ticket past the file bound, are never a refusal", async () => {
  const failing = (e: Error): TourEnv["git"] => async () => { throw e; };
  assert.equal(cause(await controlTour({ commit: tip, steps: [step("All", ALL)] }, env({ git: failing(new TourUncheckedError("timeout", "slow")) }), [], 0)), "timeout");
  assert.equal(cause(await controlTour({ commit: tip, steps: [step("All", ALL)] }, env({ git: failing(new TourUncheckedError("too-large", "big")) }), [], 0)), "too-large");
  const exit1: TourEnv["git"] = async (l, ...args) => (args[0] === "diff" ? { code: 1, stdout: "", stderr: "" } : real(l, ...args));
  assert.equal(cause(await controlTour({ commit: tip, steps: [step("All", ALL)] }, env({ git: exit1 }), [], 0)), "git-error");
  const many: TourEnv["git"] = async (l, ...args) => {
    if (args.includes("--raw")) return { code: 0, stdout: Array.from({ length: TOUR_DIFF_FILES_MAX + 1 }, (_, i) => `:100644 100644 aaa bbb M\0f${i}.txt\0`).join(""), stderr: "" };
    return real(l, ...args);
  };
  assert.equal(cause(await controlTour({ commit: tip, steps: [step("All", ALL)] }, env({ git: many }), [], 0)), "too-many-files");
});

test("the step forge adds is never under the level of the other steps", async () => {
  const high = checked(await controlTour({ commit: tip, steps: [step("Rights", [{ path: "one.txt" }], { sensitivity: "high", reason: "a critical file" })] }, env(), [], 2));
  assert.deepEqual(high.steps.map((s) => s.sensitivity), ["high", "high"]);
  assert.equal(high.steps.at(-1)!.generated, true);
  const low = checked(await controlTour({ commit: tip, steps: [step("Names", [{ path: "one.txt" }], { sensitivity: "low" })] }, env(), [], 2));
  assert.equal(low.steps.at(-1)!.sensitivity, "low");
  const none = checked(await controlTour({ commit: tip, steps: [] }, env(), [], 2));
  assert.deepEqual(none.steps.map((s) => s.sensitivity), ["normal"]);
});
