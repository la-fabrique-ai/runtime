import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { ForgeError } from "../../shared/src/system/context.ts";
import { ensurePr, mergedElsewhere, prState, prTitle, reachedBase, requireGh } from "../src/services/git/pr.ts";
import { createLayout, git, hybridContext, type Layout } from "../../tests/lib/git-layout.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";

const OR = "acme/widgets";
const LIST = `gh pr list --repo ${OR} --head agent/t --state all --json url,state,baseRefName,mergeCommit`;
const url = "https://github.com/acme/widgets/pull/7";
const json = (...prs: [string, string][]) => JSON.stringify(prs.map(([u, state]) => ({ url: u, state, baseRefName: "main" })));

let layout: Layout;
beforeEach(() => { layout = createLayout("agent-acme-widgets"); });
afterEach(() => layout.cleanup());

// Puts agent/t on origin with the given commit messages, fetched into the clone.
function branch(...messages: string[]) {
  const c = layout.clone;
  git(c, "checkout", "-q", "-b", "agent/t", "main");
  for (const m of messages) git(c, "commit", "-q", "--allow-empty", "-m", m);
  git(c, "push", "-q", "origin", "agent/t");
  git(c, "checkout", "-q", "main");
  git(c, "branch", "-q", "-D", "agent/t");
  git(c, "fetch", "-q", "origin");
}

test("requireGh: gh missing", async () => {
  const ctx = fakeContext({ rules: [{ match: "gh --version", code: 127 }] });
  await assert.rejects(requireGh(ctx, "/r"), (e: Error) => e instanceof ForgeError && /install the GitHub CLI/.test(e.message));
});

test("requireGh: not logged in", async () => {
  const ctx = fakeContext({ rules: [{ match: "gh auth status", code: 1 }] });
  await assert.rejects(requireGh(ctx, "/r"), (e: Error) => e instanceof ForgeError && /gh auth login/.test(e.message));
});

test("requireGh: ok", async () => {
  const ctx = fakeContext();
  await requireGh(ctx, "/r");
  // github.com only: a stale login on another GitHub host does not block shipping.
  assert.deepEqual(ctx.calls, [["gh", "--version"], ["gh", "auth", "status", "--hostname", "github.com"]]);
});

test("prState: an open PR", async () => {
  const ctx = fakeContext({ rules: [{ match: LIST, stdout: json([url, "OPEN"]) }] });
  assert.deepEqual(await prState(ctx, "/r", OR, "agent/t"), { open: url, openInto: "main", merged: false, mergedUrl: undefined, mergedInto: [], mergeCommits: [] });
  assert.equal(ctx.execOptions[0]?.cwd, "/r");
});

test("prState: merged only, with the merged PR's URL", async () => {
  const ctx = fakeContext({ rules: [{ match: LIST, stdout: json([url, "MERGED"]) }] });
  assert.deepEqual(await prState(ctx, "/r", OR, "agent/t"), { open: undefined, openInto: undefined, merged: true, mergedUrl: url, mergedInto: ["main"], mergeCommits: [] });
});

test("prState: none, and closed unmerged", async () => {
  const none = fakeContext({ rules: [{ match: LIST, stdout: "[]" }] });
  assert.deepEqual(await prState(none, "/r", OR, "agent/t"), { open: undefined, openInto: undefined, merged: false, mergedUrl: undefined, mergedInto: [], mergeCommits: [] });
  const closed = fakeContext({ rules: [{ match: LIST, stdout: json([url, "CLOSED"]) }] });
  assert.deepEqual(await prState(closed, "/r", OR, "agent/t"), { open: undefined, openInto: undefined, merged: false, mergedUrl: undefined, mergedInto: [], mergeCommits: [] });
});

test("a PR merged into the branch below reaches the base only if the base holds its merge commit", async () => {
  const oid = "b".repeat(40);
  const listed = { match: LIST, stdout: JSON.stringify([{ url, state: "MERGED", baseRefName: "agent/s", mergeCommit: { oid } }]) };
  const compare = `gh api repos/${OR}/compare/main...${oid}`;
  const apart = fakeContext({ rules: [listed, { match: compare, stdout: "diverged\n" }] });
  const pr = await prState(apart, "/r", OR, "agent/t");
  assert.equal(await reachedBase(apart, "/r", OR, pr, "main"), false);
  assert.match(mergedElsewhere(pr, "main"), /merged into agent\/s, not into main/);
  // A stack merged at once: its merge commit is in main.
  const together = fakeContext({ rules: [listed, { match: compare, stdout: "behind\n" }] });
  assert.equal(await reachedBase(together, "/r", OR, await prState(together, "/r", OR, "agent/t"), "main"), true);
});

test("prState: gh failure", async () => {
  const ctx = fakeContext({ rules: [{ match: LIST, code: 1, stderr: "boom" }] });
  await assert.rejects(prState(ctx, "/r", OR, "agent/t"), /boom/);
});

test("ensurePr: reuses the open PR", async () => {
  const ctx = fakeContext({ rules: [{ match: LIST, stdout: json([url, "OPEN"]) }] });
  assert.deepEqual(await ensurePr(ctx, "/r", OR, "agent/t", "main"), { url, created: false });
  assert.ok(!ctx.calls.some((c) => c.includes("create")));
});

test("ensurePr: one commit gives its subject and body", async () => {
  branch("feat: add widget\n\nLonger explanation.");
  const ctx = hybridContext({ rules: [
    { match: "gh pr list", stdout: "[]" },
    { match: "gh pr create", stdout: `Creating pull request...\n${url}\n` },
  ] });
  assert.deepEqual(await ensurePr(ctx, layout.clone, OR, "agent/t", "main"), { url, created: true });
  const create = ctx.calls.find((c) => c.includes("create"))!;
  assert.deepEqual(create, [
    "gh", "pr", "create", "--repo", OR, "--base", "main", "--head", "agent/t",
    "--title", "feat: add widget", "--body", "Longer explanation.",
  ]);
});

test("ensurePr: one commit without body", async () => {
  branch("fix: tiny");
  const ctx = hybridContext({ rules: [{ match: "gh pr list", stdout: "[]" }, { match: "gh pr create", stdout: url }] });
  await ensurePr(ctx, layout.clone, OR, "agent/t", "main");
  const create = ctx.calls.find((c) => c.includes("create"))!;
  assert.deepEqual(create.slice(-4), ["--title", "fix: tiny", "--body", ""]);
});

test("ensurePr: several commits give the task name and a list, oldest first", async () => {
  branch("feat: one", "fix: two", "docs: three");
  const ctx = hybridContext({ rules: [{ match: "gh pr list", stdout: "[]" }, { match: "gh pr create", stdout: url }] });
  await ensurePr(ctx, layout.clone, OR, "agent/t", "main");
  const create = ctx.calls.find((c) => c.includes("create"))!;
  assert.deepEqual(create.slice(-4), ["--title", "t", "--body", "- feat: one\n- fix: two\n- docs: three"]);
  assert.ok(!create.includes("--fill"));
});

test("ensurePr: a tag named like origin/<base> does not change the description", async () => {
  branch("feat: add widget");
  git(layout.clone, "tag", "origin/main", "refs/remotes/origin/agent/t");
  const ctx = hybridContext({ rules: [{ match: "gh pr list", stdout: "[]" }, { match: "gh pr create", stdout: url }] });
  await ensurePr(ctx, layout.clone, OR, "agent/t", "main");
  const create = ctx.calls.find((c) => c.includes("create"))!;
  assert.deepEqual(create.slice(-4), ["--title", "feat: add widget", "--body", ""]);
});

test("ensurePr: a base missing from the clone is an error, not a tag of that name", async () => {
  branch("feat: add widget");
  git(layout.clone, "tag", "refs/remotes/origin/gone", "refs/remotes/origin/agent/t");
  const ctx = hybridContext({ rules: [{ match: "gh pr list", stdout: "[]" }, { match: "gh pr create", stdout: url }] });
  await assert.rejects(ensurePr(ctx, layout.clone, OR, "agent/t", "gone"),
    new ForgeError("origin/gone is not in this clone: no PR opened"));
  assert.ok(!ctx.calls.some((c) => c.includes("create")));
});

test("ensurePr: a failing create carries gh's stderr", async () => {
  branch("fix: tiny");
  const ctx = hybridContext({ rules: [
    { match: "gh pr list", stdout: "[]" },
    { match: "gh pr create", code: 1, stderr: "GraphQL: no commits between" },
  ] });
  await assert.rejects(ensurePr(ctx, layout.clone, OR, "agent/t", "main"),
    (e: Error) => e instanceof ForgeError && /no commits between/.test(e.message));
});

// Le titre d'une PR vient de la première ligne de la sous-tâche, souvent un
// paragraphe : 100 caractères au plus, coupé sur une frontière de mot.
test("prTitle keeps a short line, and cuts a paragraph at 100 characters on a word boundary with an ellipsis", () => {
  assert.equal(prTitle("Paginate the list"), "Paginate the list");
  const long = "Paginate the list of orders on the account page, twenty per page, with a next and a previous link, and keep the filters across pages.";
  const t = prTitle(long);
  assert.ok([...t].length <= 100, t);
  assert.ok(t.endsWith("…"), t);
  assert.ok(long.startsWith(t.slice(0, -1)), t);
  assert.equal(long[t.length - 1], " ", "cut on a word boundary");
  assert.equal(prTitle("é".repeat(150)).length, 100);
});
