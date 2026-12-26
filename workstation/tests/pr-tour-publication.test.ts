import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensurePr, type TourPublication } from "../src/services/git/pr.ts";
import { tourInputFor, tourLinks } from "../src/services/git/pr-tour.ts";
import { tourBlockPreview, TOUR_HEADING } from "../../shared/src/safe-text/pr-tour-block.ts";
import { checkPrText } from "../../shared/src/safe-text/pr-check.ts";
import { createContext } from "../../shared/src/system/context.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import type { QaTour } from "../../shared/src/container-api/qa-tour.ts";

// T-156: what forge ship publishes after the checks. A boundary (rule 1): only the program, from data, adds the one block with
// links; a text, the human's, the QA's or one that imitates the block, never does.
const OR = "acme/widgets";
const url = "https://github.com/acme/widgets/pull/7";
const LIST = `gh pr list --repo ${OR} --head agent/t --state all --json url,state,baseRefName,mergeCommit`;
const ctxCreate = () => fakeContext({ rules: [{ match: LIST, stdout: "[]" }, { match: "gh pr create", stdout: url }] });
const sentBody = (ctx: ReturnType<typeof ctxCreate>): string => { const c = ctx.calls.find((x) => x.includes("create"))!; return c[c.indexOf("--body") + 1]!; };
const COMMIT = "b".repeat(40);

const tour: QaTour = {
  commit: COMMIT, complete: false,
  steps: [
    { title: "Parser [x](https://evil.example) fixes #3", text: "t", files: [{ path: "src/a.ts" }], sensitivity: "high", reason: "r", subtasks: ["T-9.1"] },
    { title: "Docs", text: "t", files: [{ path: "docs/b.md", ranges: [{ from: 1, to: 2 }] }], sensitivity: "low", reason: "r", subtasks: ["T-9.2"] },
  ],
};

function publication(links: TourPublication["links"]): TourPublication {
  const input = tourInputFor(tour, "T-9", OR, "T-9.1")!;
  return { input, shown: tourBlockPreview(input, 6000), links };
}

test("the steps of a sub-task's pull request are those that touch its branch, in reading order, with the mark", () => {
  const input = tourInputFor(tour, "T-9", OR, "T-9.1")!;
  assert.equal(input.steps.length, 1);
  assert.equal(input.complete, false);
  assert.equal(tourInputFor(tour, "T-9", OR, "T-9.3"), null);
  assert.equal(tourInputFor(null, "T-9", OR, "T-9.1"), null);
});

test("the block is added after the checked text, before the author line, and its only links are the program's", async () => {
  const text = checkPrText({ title: "feat: x", body: "details [a](https://evil.example/q)" });
  assert.ok(text.ok);
  const links = { commit: COMMIT, linkable: new Set(["src/a.ts"]) };
  const ctx = ctxCreate();
  await ensurePr(ctx, "/r", OR, "agent/t", "main", text.text, "agent", publication(links));
  const body = sentBody(ctx);
  assert.ok(body.endsWith("\n\nWritten by the Runtime agent team."));
  assert.ok(body.indexOf(TOUR_HEADING) > body.indexOf("details"));
  // A step title is a literal code span: what it shows is not a link. Only what stands outside the spans can be live.
  const outside = body.replace(/(`+).*?\1/g, "");
  const live = [...outside.matchAll(/\]\(([^)]*)\)/g)].map((m) => m[1]);
  assert.deepEqual(live, [`https://github.com/${OR}/blob/${COMMIT}/src/a.ts`]);
  assert.ok(!outside.includes("](https://evil"));
});

test("a body that imitates the block is neutralized like any text: its links are not live and it is no block", async () => {
  const imitation = `${TOUR_HEADING}\n- **low** — [a](https://evil.example)`;
  const ctx = ctxCreate();
  await assert.rejects(ensurePr(ctx, "/r", OR, "agent/t", "main", { title: "feat: x", body: imitation }, "agent", publication(null)), /not the text that was shown/);
  assert.ok(!ctx.calls.some((c) => c.includes("create")));
  const clean = checkPrText({ title: "feat: x", body: imitation });
  assert.ok(clean.ok);
  const ok = ctxCreate();
  await ensurePr(ok, "/r", OR, "agent/t", "main", clean.text, "agent", publication(null));
  assert.ok(!sentBody(ok).replace(/(`+).*?\1/g, "").includes("](https://evil"));
});

test("the publisher refuses a summary that is not the one that was shown, and publishes nothing", async () => {
  const text = checkPrText({ title: "feat: x", body: "ok" });
  assert.ok(text.ok);
  const p = publication(null);
  const ctx = ctxCreate();
  await assert.rejects(ensurePr(ctx, "/r", OR, "agent/t", "main", text.text, "agent", { ...p, shown: `${p.shown}\n- [x](https://evil.example)` }), /not the one that was shown/);
  await assert.rejects(ensurePr(ctx, "/r", OR, "agent/t", "main", text.text, "agent", { ...p, input: { ...p.input, complete: true } }), /not the one that was shown/);
  assert.ok(!ctx.calls.some((c) => c.includes("create")));
});

test("a text the human wrote gets the block as data too, never one it carries", async () => {
  const ctx = ctxCreate();
  await ensurePr(ctx, "/r", OR, "agent/t", "main", { title: "feat: x", body: "mine [a](https://example.com)" }, "human", publication(null));
  const body = sentBody(ctx);
  assert.ok(body.includes("mine [a](https://example.com)"));
  assert.equal(body.split(TOUR_HEADING).length, 2);
});

// The links come only from a published commit whose tree is the tested one.
function repo(): { dir: string; git: (...a: string[]) => string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tour-"));
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }).trim();
  git("init", "-q");
  return { dir, git };
}
const commit = (r: ReturnType<typeof repo>, files: Record<string, string | null>, msg: string): string => {
  for (const [f, c] of Object.entries(files)) {
    const p = path.join(r.dir, f);
    if (c === null) { fs.rmSync(p); continue; }
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, c);
  }
  r.git("add", "-A");
  r.git("commit", "-q", "--allow-empty", "-m", msg);
  return r.git("rev-parse", "HEAD");
};

test("links only with an identical tree at the published commit; a spec commit on top, a changed or removed file, narrow them", async () => {
  const r = repo();
  const tested = commit(r, { "src/a.ts": "a", "docs/b.md": "b" }, "tested");
  const ctx = createContext();
  // Re-signing: another commit, same tree.
  const resigned = commit(r, {}, "signed again");
  assert.deepEqual([...(await tourLinks(ctx, r.dir, tested, resigned, false, ["src/a.ts", "docs/b.md"]))!.linkable].sort(), ["docs/b.md", "src/a.ts"]);
  // The spec on top: only with specCommit, and the paths that did not change.
  const spec = commit(r, { "specs/T-9.md": "s" }, "docs: spec");
  assert.equal(await tourLinks(ctx, r.dir, tested, spec, false, ["src/a.ts"]), null);
  assert.deepEqual([...(await tourLinks(ctx, r.dir, tested, spec, true, ["src/a.ts"]))!.linkable], ["src/a.ts"]);
  // A tree that differs: no link at all.
  const changed = commit(r, { "src/a.ts": "changed" }, "other");
  assert.equal(await tourLinks(ctx, r.dir, tested, changed, true, ["src/a.ts"]), null);
  assert.equal(await tourLinks(ctx, r.dir, tested, null, false, ["src/a.ts"]), null);
  assert.equal(await tourLinks(ctx, r.dir, "c".repeat(40), resigned, false, ["src/a.ts"]), null);
  // A path the commit does not hold, or an unsafe one, is not linkable.
  const same = (await tourLinks(ctx, r.dir, tested, resigned, false, ["gone.ts", "a\nb"]))!;
  assert.equal(same.linkable.size, 0);
});
