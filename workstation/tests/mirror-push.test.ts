// Niveau 2, la poussée du miroir : ce qu'elle ne fait jamais dans le clone de l'humain (règle 1 : aucun hook du clone
// ne tourne) et la borne de temps de ses commandes (règle 3 : une poussée qui pend s'arrête et le dit).
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { pushRepository, COMMAND_TIMEOUT_MS, PUSH_TIMEOUT_MS } from "../src/services/git/mirror-push.ts";
import { ghReady, readDeclared } from "../src/services/git/mirror-levels.ts";
import type { LaptopHost } from "../src/services/host/state.ts";

const host: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [], clones: { web: "/clones/web" },
};
const WEB = { name: "web", repo: "o/web", deployKey: false };
const OK: ExecRule[] = [
  { match: "--get-url ssh://", stdout: "ssh://forge-local/web\n" },
  { match: "for-each-ref", stdout: "refs/forge/mirror/heads/agent/T-1\n" },
  { match: "ls-remote", stdout: "ref: refs/heads/main\tHEAD\nabc\tHEAD\n" },
];

test("the push runs no hook of the human's clone: every git run there turns hooks off", async () => {
  const ctx = fakeContext({ rules: OK });
  assert.equal(await pushRepository(ctx, host, WEB, "/clones/web"), null);
  const gits = ctx.calls.filter((c) => c[0] === "git");
  // for-each-ref, update-ref (a reference-transaction hook), fetch, ls-remote, push: none without the switch.
  for (const verb of ["for-each-ref", "update-ref", "fetch", "ls-remote", "push"]) {
    const c = gits.find((g) => g.includes(verb));
    assert.ok(c, `no git ${verb} was run`);
    assert.ok(c.join(" ").includes("core.hooksPath=/dev/null"), c.join(" "));
  }
  assert.ok(gits.every((g) => g.join(" ").includes("core.hooksPath=/dev/null")), gits.map((g) => g.join(" ")).join("\n"));
});

test("every command of a push is bounded in time: 5 minutes, and 30 for the push itself; a cut push says it timed out", async () => {
  const ctx = fakeContext({ rules: [{ match: " push ", code: 124, timedOut: true }, ...OK] });
  const error = await pushRepository(ctx, host, WEB, "/clones/web");
  assert.match(error ?? "", /timed out/);
  assert.ok(ctx.calls.length > 0);
  ctx.calls.forEach((c, i) => {
    const isPush = c.includes("push") && c[0] === "git";
    assert.equal(ctx.execOptions[i]?.timeoutMs, isPush ? PUSH_TIMEOUT_MS : COMMAND_TIMEOUT_MS, c.join(" "));
  });
  assert.equal(COMMAND_TIMEOUT_MS, 5 * 60_000);
  assert.equal(PUSH_TIMEOUT_MS, 30 * 60_000);
});

test("the push never takes a submodule along", async () => {
  const ctx = fakeContext({ rules: OK });
  await pushRepository(ctx, host, WEB, "/clones/web");
  const push = ctx.calls.find((c) => c[0] === "git" && c.includes("push"));
  assert.ok(push?.includes("--no-recurse-submodules"), push?.join(" "));
});

test("what forge sync --watch runs before the pushes is bounded too: the host's list, gh --version, gh auth token, gh auth status", async () => {
  const ctx = fakeContext({ rules: [{ match: "repositories", stdout: '{"version":1,"repositories":[]}' }] });
  await readDeclared(ctx, host);
  assert.equal(ctx.execOptions.at(-1)?.timeoutMs, COMMAND_TIMEOUT_MS);
  const gh = fakeContext({ rules: [] });
  assert.equal(await ghReady(gh), null);
  assert.equal(gh.calls.length, 3);
  for (const o of gh.execOptions) assert.equal(o?.timeoutMs, COMMAND_TIMEOUT_MS);
  const hung = fakeContext({ rules: [{ match: "gh --version", code: 124, timedOut: true }] });
  assert.match((await ghReady(hung)) ?? "", /timed out/);
});

test("gh that is absent and gh that times out are told apart, on its version and on its token", async () => {
  const absent = (await ghReady(fakeContext({ rules: [{ match: "gh --version", code: 127 }] }))) ?? "";
  assert.match(absent, /not installed/);
  const slowVersion = (await ghReady(fakeContext({ rules: [{ match: "gh --version", code: 124, timedOut: true }] }))) ?? "";
  assert.match(slowVersion, /timed out/);
  assert.doesNotMatch(slowVersion, /not installed/);
  const slowToken = (await ghReady(fakeContext({ rules: [{ match: "gh auth token", code: 124, timedOut: true }] }))) ?? "";
  assert.match(slowToken, /timed out/);
  assert.doesNotMatch(slowToken, /not (installed|logged)/);
});

test("the branch agent is left out of the push like agent/*: the host refuses both, so they have one fate", async () => {
  const ctx = fakeContext({ rules: [{ match: "--get-url ssh://", stdout: "ssh://forge-local/web\n" }, { match: "for-each-ref", stdout: "refs/forge/mirror/heads/agent\nrefs/forge/mirror/heads/agent/T-1\nrefs/forge/mirror/heads/agents\n" },
    { match: "ls-remote", stdout: "ref: refs/heads/main\tHEAD\nabc\tHEAD\n" }] });
  assert.equal(await pushRepository(ctx, host, WEB, "/clones/web"), null);
  const dropped = ctx.calls.filter((c) => c.includes("update-ref")).map((c) => c.at(-1));
  assert.deepEqual(dropped, ["refs/forge/mirror/heads/agent", "refs/forge/mirror/heads/agent/T-1"]);
});

test("a clone that rewrites the host's address (insteadOf) gets no push: the objects go only where the alias says", async () => {
  const ctx = fakeContext({ rules: [{ match: "--get-url ssh://", stdout: "ssh://elsewhere.example/web\n" }, ...OK] });
  assert.match(await pushRepository(ctx, host, WEB, "/clones/web") ?? "", /insteadOf/);
  assert.ok(!ctx.calls.some((c) => c.includes("push")));
});

test("no program is asked for a password by the git runs in the clone", async () => {
  const ctx = fakeContext({ rules: OK });
  assert.equal(await pushRepository(ctx, host, WEB, "/clones/web"), null);
  const gits = ctx.calls.filter((c) => c[0] === "git");
  assert.ok(gits.every((g) => g.includes("core.askPass=")), gits.map((g) => g.join(" ")).join("\n"));
  assert.ok(ctx.execOptions.every((o) => o?.env === undefined || o.env.GIT_ASKPASS === ""));
});

test("a pushInsteadOf rule of the clone that covers the host's address gets no push either", async () => {
  const ctx = fakeContext({ rules: [{ match: "--get-regexp", stdout: "url.ssh://elsewhere.example/.pushinsteadof\nssh://forge-local/\0" }, ...OK] });
  assert.match(await pushRepository(ctx, host, WEB, "/clones/web") ?? "", /insteadOf/);
  assert.ok(!ctx.calls.some((c) => c.includes("push")));
});

test("a pushInsteadOf rule whose base address holds a space is read whole, not cut at its first space", async () => {
  const ctx = fakeContext({ rules: [{ match: "--get-regexp", stdout: "url.ssh://elsewhere.example/a b/.pushinsteadof\nssh://forge-local/\0" }, ...OK] });
  assert.match(await pushRepository(ctx, host, WEB, "/clones/web") ?? "", /insteadOf/);
  assert.ok(!ctx.calls.some((c) => c.includes("push")));
  // A rule on another prefix, even with a space, lets the push through.
  const other = fakeContext({ rules: [{ match: "--get-regexp", stdout: "url.ssh://x y/.pushinsteadof\nssh://other-host/\0" }, ...OK] });
  assert.equal(await pushRepository(other, host, WEB, "/clones/web"), null);
});

test("the reads and the push set the switches the security page lists: hooks, fsmonitor, askPass, and no extra http header", async () => {
  const ctx = fakeContext({ rules: OK });
  assert.equal(await pushRepository(ctx, host, WEB, "/clones/web"), null);
  const gits = ctx.calls.filter((c) => c[0] === "git").map((g) => g.join(" "));
  for (const g of gits) for (const k of ["core.fsmonitor=false", "core.askPass="]) assert.ok(g.includes(k), g);
  assert.ok(gits.filter((g) => g.includes(" fetch ") || g.includes("ls-remote --symref")).every((g) => g.includes("http.extraHeader=")));
});

test("a pushInsteadOf rule with an empty prefix covers every address, so it gets no push", async () => {
  const ctx = fakeContext({ rules: [{ match: "--get-regexp", stdout: "url.ssh://elsewhere.example/.pushinsteadof\n\0" }, ...OK] });
  assert.match(await pushRepository(ctx, host, WEB, "/clones/web") ?? "", /insteadOf/);
});

// A repository that does not answer: the human is told what is waited for and since when, and one Ctrl-C passes to
// the next repository (a state machine, rule 3). The fake never answers the fetch until the command is cut.
function hanging(onFetch: () => void) {
  const ctx = fakeContext({ rules: OK });
  const base = ctx.exec;
  ctx.exec = async (argv, opts) => {
    if (argv[0] !== "git" || !argv.includes("fetch")) return base(argv, opts);
    ctx.calls.push(argv);
    onFetch();
    while (opts?.expired?.() !== true) await new Promise((r) => setTimeout(r, 5));
    return { code: 124, stdout: "", stderr: "", timedOut: true };
  };
  return ctx;
}

test("a read that hangs is told after a while; one Ctrl-C then skips the repository, which is said late and never goes on to the push", async () => {
  let interrupt = () => {};
  const interrupts = { on: (fn: () => void) => { interrupt = fn; return () => {}; } };
  const ctx = hanging(() => setTimeout(interrupt, 40));
  const error = await pushRepository(ctx, host, WEB, "/clones/web", { interrupts, afterMs: 10 });
  assert.match(error ?? "", /skipped by you/);
  assert.ok(ctx.err_lines.some((l) => l.includes("still waiting for git fetch since ") && l.includes("web")), ctx.err_lines.join("\n"));
  assert.ok(!ctx.calls.some((c) => c.includes("push")), "a skipped repository starts no further command");
});

test("a Ctrl-C before any wait is told is not taken: the repository is not skipped", async () => {
  let interrupt = () => {};
  const interrupts = { on: (fn: () => void) => { interrupt = fn; return () => {}; } };
  const ctx = fakeContext({ rules: OK });
  const base = ctx.exec;
  let ended = false;
  const kill = process.kill;
  process.kill = (() => { ended = true; return true; }) as typeof process.kill;
  try {
    ctx.exec = async (argv, opts) => { if (argv.includes("fetch")) interrupt(); return base(argv, opts); };
    assert.equal(await pushRepository(ctx, host, WEB, "/clones/web", { interrupts }), null);
    assert.ok(ended, "the usual effect of Ctrl-C (SIGINT to forge) is kept");
  } finally {
    process.kill = kill;
  }
});
