// Un dépôt de niveau 2 : le miroir d'origine est poussé par la machine de l'humain. La commande de réception
// (forge team receive) et ce que l'hôte ne tente plus pour un tel dépôt. Le contrat de git (ce que le miroir
// accepte) est dans contract/receive.test.ts, avec le vrai git.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { isReceivableBranch, receivePackArgv } from "../src/services/git/mirror.ts";
import { repoBase } from "../src/services/git/repo-base.ts";
import { receiveCommand } from "../src/commands/team/receive.ts";
import { sync } from "../src/commands/team/sync.ts";
import { repositories } from "../src/commands/team/repositories.ts";
import { ensureRepoMirrors, repoOriginMirror } from "../src/services/project/project.ts";
import { isPushed, pushedNote, withLock } from "../src/services/project/pushed.ts";
import type { ProjectConfig } from "../../shared/src/config/project-config.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "forge-receive-unit-"));
  process.env.FORGE_MIRRORS = join(dir, "mirrors");
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.FORGE_MIRRORS;
});

const project = (over: { deployKey?: string | null; lfs?: boolean } = {}): ProjectConfig => ({
  repositories: { web: { repo: "o/web", lfs: over.lfs ?? false, specDir: null, deployKey: over.deployKey ?? null, base: null } },
  executors: { count: 1, memory: null, cpu: null, strict: false, plugins: [], env: null, kind: "container", packages: [], disk: null },
  tickets: { base: "/t", prefix: "T", adapter: null },
  briefs: { dir: "~/b" },
  control: { memory: null },
  gitIdentity: null,
});
const NOW = () => new Date("2026-12-16T10:00:00.000Z");
// The mirror `init` would have created (the fake runs no git).
const madeMirror = () => mkdirSync(repoOriginMirror("web"), { recursive: true });

test("init creates the empty mirror with its origin and notes the repository; a deploy key or LFS keeps it at the other levels", async () => {
  const ctx = fakeContext();
  assert.equal(await receiveCommand(ctx, project(), ["init", "web"], { now: NOW }), 0);
  assert.ok(ctx.calls.some((c) => c.includes("init") && c.includes("--bare")));
  assert.ok(ctx.calls.some((c) => c.includes("remote.origin.url") && c.includes("git@github.com:o/web.git")));
  assert.ok(isPushed(project(), "web"));
  await assert.rejects(receiveCommand(fakeContext(), project({ deployKey: "/k" }), ["init", "web"]), /deploy key/);
  await assert.rejects(receiveCommand(fakeContext(), project({ lfs: true }), ["init", "web"]), /LFS/);
  // A note made stale by a deploy key added later no longer counts: the host reads the repository itself.
  assert.equal(isPushed(project({ deployKey: "/k" }), "web"), false);
  assert.equal(isPushed(project({ lfs: true }), "web"), false);
});

test("init drops the old agent references a mirror kept from level 3 (the branch agent included), and only those", async () => {
  const ctx = fakeContext({ rules: [{ match: "for-each-ref", stdout: "refs/heads/agent\nrefs/heads/agent/T-1.1\nrefs/heads/agentx\n" }] });
  await receiveCommand(ctx, project(), ["init", "web"], { now: NOW });
  const dropped = ctx.calls.filter((c) => c.includes("update-ref")).map((c) => c.at(-1));
  assert.deepEqual(dropped, ["refs/heads/agent", "refs/heads/agent/T-1.1"]);
});

test("pack runs git's receive-pack on the repository's own mirror, whatever path git adds; an unnoted repository or a path as name never gets there", async () => {
  const p = project();
  const refused = fakeContext();
  await assert.rejects(receiveCommand(refused, p, ["pack", "web", "/etc"], { now: NOW }), /not pushed by your machine/);
  assert.deepEqual(refused.attachCalls, []);

  await receiveCommand(fakeContext(), p, ["init", "web"], { now: NOW });
  madeMirror();
  const ctx = fakeContext();
  assert.equal(await receiveCommand(ctx, p, ["pack", "web", "'../../../etc'"], { now: NOW }), 0);
  assert.deepEqual(ctx.attachCalls.map((a) => a.argv), [receivePackArgv(repoOriginMirror("web"))]);
  for (const name of ["../web", "/etc", "web/../web", "other"]) {
    const c = fakeContext();
    await assert.rejects(receiveCommand(c, p, ["pack", name], { now: NOW }), /not a repository of the project/);
    assert.deepEqual(c.attachCalls, []);
  }
});

test("default points the mirror at the branch and records it as the base; an agent branch or a bad name is refused; empty says the repository has no commit", async () => {
  const p = project();
  await receiveCommand(fakeContext(), p, ["init", "web"], { now: NOW });
  madeMirror();
  const ok = fakeContext({ rules: [{ match: "rev-parse --verify", stdout: "abc\n" }] });
  assert.equal(await receiveCommand(ok, p, ["default", "web"], { stdin: async () => "main\n", now: NOW }), 0);
  assert.ok(ok.calls.some((c) => c.includes("symbolic-ref") && c.includes("refs/heads/main")));
  assert.equal(repoBase(p, "web"), "main");
  for (const bad of ["agent/T-1.1", "-x", "a..b"]) {
    const c = fakeContext({ rules: [{ match: "rev-parse --verify", stdout: "abc\n" }] });
    await assert.rejects(receiveCommand(c, p, ["default", "web"], { stdin: async () => bad, now: NOW }));
    assert.ok(!c.calls.some((x) => x.includes("symbolic-ref")), bad);
  }
  assert.equal(repoBase(p, "web"), "main");
  const none = fakeContext({ rules: [{ match: "for-each-ref", stdout: "" }] });
  await receiveCommand(none, p, ["default", "web"], { stdin: async () => "", now: NOW });
  assert.equal(repoBase(p, "web"), null);
});

test("the host tries nothing for a pushed repository: no GitHub, no agent; first copy is an empty mirror; it says so to whoever asks", async () => {
  const p = project();
  await receiveCommand(fakeContext(), p, ["init", "web"], { now: NOW });
  const sc = fakeContext();
  assert.equal(await sync(sc, p, "web"), 0);
  assert.deepEqual([sc.calls, sc.attachCalls], [[], []]);

  rmSync(repoOriginMirror("web"), { recursive: true, force: true });
  const up = fakeContext();
  await ensureRepoMirrors(up, p);
  assert.ok(!up.calls.some((c) => c.includes("clone") || c.includes("fetch") || c.includes("ls-remote")));
  assert.ok(up.calls.some((c) => c.includes("remote.origin.url")));

  const out = fakeContext();
  await repositories(out, p);
  const line = JSON.parse(out.out_lines[0]!) as { repositories: { pushed: boolean; pushedAt: string | null }[] };
  assert.equal(line.repositories[0]!.pushed, true);
  // pushedAt follows the last push received.
  madeMirror();
  const traced = fakeContext();
  traced.attach = async (_a, o) => { writeFileSync(o!.env!.GIT_TRACE_PACKET!, "packet: receive-pack> 409e5a81ecbf866dc55a3c545366cb1bf3acf35b refs/heads/main\n"); return 0; };
  await receiveCommand(traced, p, ["pack", "web"], { now: NOW });
  const again = fakeContext();
  await repositories(again, p);
  assert.equal((JSON.parse(again.out_lines[0]!) as { repositories: { pushedAt: string }[] }).repositories[0]!.pushedAt, NOW().toISOString());
});

test("end puts the repository back to the other levels", async () => {
  const p = project();
  await receiveCommand(fakeContext(), p, ["init", "web"], { now: NOW });
  await receiveCommand(fakeContext(), p, ["end", "web"]);
  assert.equal(isPushed(p, "web"), false);
});

test("a note left by a removed deploy key does not come back with its old date", async () => {
  await receiveCommand(fakeContext(), project(), ["init", "web"], { now: NOW });
  assert.equal(isPushed(project({ deployKey: "/k" }), "web"), false);
  // The key is removed again: the repository is a fresh level 2 one, not the old note.
  assert.equal(isPushed(project(), "web"), false);
});

test("several processes noting pushes at once lose no date", () => {
  const names = Array.from({ length: 8 }, (_, i) => `r${i}`);
  const script = join(dir, "note.ts");
  writeFileSync(script, `import { markPushReceived } from ${JSON.stringify(new URL("../src/services/project/pushed.ts", import.meta.url).pathname)};
while (Date.now() < Number(process.argv[3])) { /* start together */ }
for (let i = 0; i < 60; i++) markPushReceived(process.argv[2] + "-" + i, new Date("2026-12-16T10:00:00.000Z"));`);
  const go = Date.now() + 1500;
  const kids = names.map((n) => spawn(process.execPath, [script, n, String(go)], { env: process.env, stdio: "ignore" }));
  return Promise.all(kids.map((k) => new Promise<number | null>((res) => k.on("exit", res)))).then((codes) => {
    assert.deepEqual(codes, names.map(() => 0));
    const saved = JSON.parse(readFileSync(join(dir, "mirrors", "pushed.json"), "utf8")) as { repositories: Record<string, unknown> };
    assert.equal(Object.keys(saved.repositories).length, names.length * 60);
  });
});

test("a push marks pushedAt only when the mirror accepted a reference or was already up to date", async () => {
  const p = project();
  await receiveCommand(fakeContext(), p, ["init", "web"], { now: NOW });
  madeMirror();
  const pushedAt = async () => {
    const out = fakeContext();
    await repositories(out, p);
    return (JSON.parse(out.out_lines[0]!) as { repositories: { pushedAt: string | null }[] }).repositories[0]!.pushedAt;
  };
  // What git's receive-pack traces (GIT_TRACE_PACKET): the client's request, then the server's report. Exit 0 in all.
  const ask = "receive-pack< 0000000000000000000000000000000000000000 409e5a81ecbf866dc55a3c545366cb1bf3acf35b refs/heads/x";
  const announce = "receive-pack> 409e5a81ecbf866dc55a3c545366cb1bf3acf35b refs/heads/main";
  const pushing = (lines: string[]) => {
    const ctx = fakeContext();
    const attach = ctx.attach;
    ctx.attach = async (argv, o) => {
      writeFileSync(o!.env!.GIT_TRACE_PACKET!, lines.map((l) => `10:00:00.000 pkt-line.c:85           packet: ${l}\n`).join(""));
      return attach(argv, o);
    };
    return ctx;
  };
  const NEXT = () => new Date("2026-12-17T10:00:00.000Z");
  await receiveCommand(pushing([announce, ask, "receive-pack> unpack ok", "receive-pack> ng refs/heads/x deny updating a hidden ref"]), p, ["pack", "web"], { now: NOW });
  assert.equal(await pushedAt(), null, "every reference refused");
  // A client cannot fake the server's report with text in its own request line (capabilities).
  await receiveCommand(pushing([announce, ask + "\0report-status receive-pack> ok refs/heads/x", "receive-pack> ng refs/heads/x denied"]), p, ["pack", "web"], { now: NOW });
  assert.equal(await pushedAt(), null, "report text inside the client's request");
  // Text before the pattern (here inside an error message of a refused reference) is not a packet.
  const prefixed = (l: string) => `10:00:00.000 pkt-line.c:85           packet: ${l}`;
  await receiveCommand(pushing([announce, ask, `receive-pack> ng refs/heads/x ${prefixed("receive-pack> ok refs/heads/x")}`]), p, ["pack", "web"], { now: NOW });
  assert.equal(await pushedAt(), null, "report text with a prefix inside a refusal message");
  await receiveCommand(pushing([announce, ask, "receive-pack> unpack eof", "receive-pack> ng refs/heads/x unpacker error"]), p, ["pack", "web"], { now: NOW });
  assert.equal(await pushedAt(), null, "history refused by fsck");
  await receiveCommand(pushing([announce, ask, "receive-pack> unpack ok", "receive-pack> ok refs/heads/x"]), p, ["pack", "web"], { now: NOW });
  assert.equal(await pushedAt(), NOW().toISOString(), "one reference accepted");
  await receiveCommand(pushing([announce]), p, ["pack", "web"], { now: NEXT });
  assert.equal(await pushedAt(), NEXT().toISOString(), "mirror already up to date");
  await receiveCommand(fakeContext(), p, ["pack", "web"], { now: () => new Date("2027-01-01T00:00:00.000Z") });
  assert.equal(await pushedAt(), NEXT().toISOString(), "no trace, no proof");
});

// Machine à états du verrou de pushed.json (règle 3).
const lockDir = () => join(dir, "mirrors", "pushed.json.lock");

test("a holder whose lock was taken over leaves the next holder's lock alone", () => {
  withLock(() => {
    // Blocked past the stale delay, the lock is taken over by the next holder while this one still runs.
    rmSync(lockDir(), { recursive: true });
    mkdirSync(lockDir());
    writeFileSync(join(lockDir(), "owner"), "the-next-holder");
  });
  assert.equal(readFileSync(join(lockDir(), "owner"), "utf8"), "the-next-holder");
});

test("a holder releases its own lock", () => {
  withLock(() => assert.ok(existsSync(lockDir())));
  assert.equal(existsSync(lockDir()), false);
});

test("a read of the notes never waits for the lock: the clean-up of a stale note is left for the next read", async () => {
  await receiveCommand(fakeContext(), project(), ["init", "web"], { now: NOW });
  mkdirSync(lockDir());
  writeFileSync(join(lockDir(), "owner"), "another-process");
  // A deploy key makes the note stale: reading it would erase it, which takes the lock.
  assert.equal(pushedNote(project({ deployKey: "/k" }), "web"), null);
  // A read that waited for the lock would end with the lock stolen after its stale delay (10 s), so the holder below would change.
  assert.equal(readFileSync(join(lockDir(), "owner"), "utf8"), "another-process");
  // Once the lock is free, the next read does the clean-up.
  rmSync(lockDir(), { recursive: true });
  assert.equal(pushedNote(project({ deployKey: "/k" }), "web"), null);
  assert.equal(pushedNote(project(), "web"), null);
});

test("the branch agent and agent/* have one fate: neither is received nor can be the default branch", () => {
  assert.equal(isReceivableBranch("agent"), false);
  assert.equal(isReceivableBranch("agent/T-1.1"), false);
  assert.equal(isReceivableBranch("agents"), true);
});
