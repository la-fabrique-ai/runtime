import { test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { assertNoHostGitIn } from "../../tests/lib/host-git.ts";
import { FROM_HOST_ENV } from "../src/container-api/pause-marks.ts";
import { cmdUploadPack } from "../src/commands/internal/upload-pack.ts";
import { uploadPackArgv } from "../src/services/incus/incus.ts";
import { workspacesDir } from "../src/services/config/paths.ts";

const P = ["incus", "--project", "agent-forge"];
const BASE_ARGV = [
  ...P, "exec", "agent-x", "--force-noninteractive",
  "--user", "1001", "--group", "1001", "--cwd", "/workspace",
  "--env", "HOME=/home/aiuser",
];

const rules = (status: string, repo = "o/r") => [
  { match: "agent-x user.forge.repo", stdout: repo },
  { match: "incus --project agent-forge list", stdout: JSON.stringify([{ name: "agent-x", status }]) },
];

test("argv runs git-upload-pack in the container as aiuser", () => {
  assert.deepEqual(uploadPackArgv("agent-x", undefined), [...BASE_ARGV, "--", "git-upload-pack", "/workspace"]);
});

test("GIT_PROTOCOL=version=2 adds --env GIT_PROTOCOL=version=2 before --", () => {
  assert.deepEqual(uploadPackArgv("agent-x", "version=2"), [
    ...BASE_ARGV, "--env", "GIT_PROTOCOL=version=2", "--", "git-upload-pack", "/workspace",
  ]);
});

test("version=2:x and x are dropped", () => {
  for (const v of ["version=2:x", "x", "", "version=12", "version=2\nfoo"]) {
    assert.deepEqual(uploadPackArgv("agent-x", v), [...BASE_ARGV, "--", "git-upload-pack", "/workspace"], v);
  }
});

test("a stopped container is started, and nothing goes to stdout", async () => {
  const c = fakeContext({ rules: rules("Stopped") });
  assert.equal(await cmdUploadPack(c, "agent-x", undefined), 0);
  const start = c.calls.findIndex((a) => a.join(" ") === [...P, "start", "agent-x"].join(" "));
  const attach = c.calls.findIndex((a) => a.includes("git-upload-pack"));
  assert.ok(start >= 0 && attach > start, "incus start must precede the attach");
  assert.deepEqual(c.out_lines, []);
});

test("a running container is not started", async () => {
  const c = fakeContext({ rules: rules("Running") });
  await cmdUploadPack(c, "agent-x", undefined);
  assert.ok(!c.calls.some((a) => a.join(" ") === [...P, "start", "agent-x"].join(" ")), c.calls.join("\n"));
  assert.ok(c.calls.some((a) => a.includes("git-upload-pack")));
});

test("a container without user.forge.repo is refused", async () => {
  const c = fakeContext({ rules: rules("Running", "") });
  await assert.rejects(() => cmdUploadPack(c, "agent-x", undefined), /not a forge container/);
  assert.ok(!c.calls.some((a) => a.includes("git-upload-pack")));
});

test("an invalid container name is refused before any call", async () => {
  const c = fakeContext({ rules: rules("Running") });
  await assert.rejects(() => cmdUploadPack(c, "agent-x;id", undefined), /container must be/);
  assert.deepEqual(c.calls, []);
});

test("a missing container name is refused before any call", async () => {
  const c = fakeContext();
  await assert.rejects(() => cmdUploadPack(c, undefined, undefined), /container must be/);
  assert.deepEqual(c.calls, []);
});

test("the exit code of upload-pack is returned", async () => {
  const c = fakeContext({ rules: rules("Running"), attachCode: 5 });
  assert.equal(await cmdUploadPack(c, "agent-x", undefined), 5);
});

test("no host git runs", async () => {
  const c = fakeContext({ rules: rules("Stopped") });
  await cmdUploadPack(c, "agent-x", "version=2");
  assertNoHostGitIn(c.calls, workspacesDir());
  assert.ok(!c.calls.some((a) => a[0] === "git"));
});

// Un exécuteur de projet (sans user.forge.repo) : le chemin que git ajoute nomme
// le clone servi, /workspace/<dépôt>, et rien d'autre.
const executor = [
  { match: "agent-x user.forge.repo", stdout: "" },
  { match: "agent-x user.forge.role", stdout: "executor\n" },
  { match: "incus --project agent-forge list", stdout: JSON.stringify([{ name: "agent-x", status: "Running" }]) },
];

test("an executor serves the clone named by the path, /workspace/<declared repository> only", async () => {
  const home = mkdtempSync(join(tmpdir(), "forge-upload-pack-"));
  mkdirSync(join(home, ".config", "agent-forge"), { recursive: true });
  writeFileSync(join(home, ".config", "agent-forge", "config.json"), JSON.stringify({
    project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { base: "~/tickets" } },
  }));
  process.env.FORGE_HOME = home;
  // Les runners de CI définissent XDG_CONFIG_HOME, qui l'emporterait sur FORGE_HOME.
  const xdg = process.env.XDG_CONFIG_HOME;
  delete process.env.XDG_CONFIG_HOME;
  try {
    await executorServes();
  } finally {
    if (xdg !== undefined) process.env.XDG_CONFIG_HOME = xdg;
    delete process.env.FORGE_HOME;
    rmSync(home, { recursive: true, force: true });
  }
});

async function executorServes(): Promise<void> {
  const c = fakeContext({ rules: executor });
  assert.equal(await cmdUploadPack(c, "agent-x", undefined, "/workspace/web"), 0);
  const attach = c.calls.find((a) => a.includes("git-upload-pack"))!;
  assert.deepEqual(attach.slice(attach.indexOf("--cwd"), attach.indexOf("--cwd") + 2), ["--cwd", "/workspace/web"]);
  assert.deepEqual(attach.slice(-2), ["git-upload-pack", "/workspace/web"]);
  for (const bad of [undefined, "/workspace", "/workspace/../etc", "/workspace/web/x", "/home/aiuser", "/workspace/api", "/workspace/web-", "/workspace/a--b"]) {
    await assert.rejects(() => cmdUploadPack(fakeContext({ rules: executor }), "agent-x", undefined, bad), /\/workspace\/<repository>/, String(bad));
  }
}

test("without a readable project, only the path form counts: a trailing or double dash is refused", async () => {
  const home = mkdtempSync(join(tmpdir(), "forge-upload-pack-"));
  process.env.FORGE_HOME = home;
  const xdg = process.env.XDG_CONFIG_HOME;
  delete process.env.XDG_CONFIG_HOME;
  try {
    assert.equal(await cmdUploadPack(fakeContext({ rules: executor }), "agent-x", undefined, "/workspace/web-2"), 0);
    for (const bad of ["/workspace/web-", "/workspace/a--b"]) {
      await assert.rejects(() => cmdUploadPack(fakeContext({ rules: executor }), "agent-x", undefined, bad), /\/workspace\/<repository>/, bad);
    }
  } finally {
    if (xdg !== undefined) process.env.XDG_CONFIG_HOME = xdg;
    delete process.env.FORGE_HOME;
    rmSync(home, { recursive: true, force: true });
  }
});

// Règle 1 : l'hôte (la copie du miroir d'équipe) ne démarre pas un exécuteur en pause ; le `git fetch` de l'humain, si.
test("a stopped executor marked paused is not started by a copy of the host, but is for the human's fetch", async () => {
  const paused = (): ReturnType<typeof fakeContext> => fakeContext({ rules: [
    ...rules("Stopped"),
    { match: "agent-x user.forge.paused", stdout: '{"at":"2026-12-14T10:00:00.000Z","session":null}' },
  ] });
  const started = (c: ReturnType<typeof fakeContext>) => c.calls.some((a) => a.join(" ") === [...P, "start", "agent-x"].join(" "));
  process.env[FROM_HOST_ENV] = "1";
  try {
    const c = paused();
    await assert.rejects(() => cmdUploadPack(c, "agent-x", undefined), /is paused/);
    assert.ok(!started(c) && !c.calls.some((a) => a.includes("git-upload-pack")));
  } finally {
    delete process.env[FROM_HOST_ENV];
  }
  const h = paused();
  assert.equal(await cmdUploadPack(h, "agent-x", undefined), 0);
  assert.ok(started(h));
});

// Règle 1 : la marque de drain seule refuse aussi la copie de l'hôte, et une lecture des marques qui échoue refuse
// (jamais un démarrage sur le doute).
test("a copy of the host is refused for a drain mark alone, and when the marks cannot be read", async () => {
  const started = (c: ReturnType<typeof fakeContext>) => c.calls.some((a) => a.join(" ") === [...P, "start", "agent-x"].join(" "));
  process.env[FROM_HOST_ENV] = "1";
  try {
    const drain = fakeContext({ rules: [...rules("Stopped"), { match: "agent-x user.forge.drain", stdout: "2026-12-14T10:00:00.000Z" }] });
    await assert.rejects(() => cmdUploadPack(drain, "agent-x", undefined), /is paused/);
    assert.ok(!started(drain) && !drain.calls.some((a) => a.includes("git-upload-pack")));
    const broken = fakeContext({ rules: [...rules("Stopped"), { match: "config get agent-x user.forge.drain", code: 1, stderr: "boom" }] });
    await assert.rejects(() => cmdUploadPack(broken, "agent-x", undefined), /config get user.forge.drain/);
    assert.ok(!started(broken) && !broken.calls.some((a) => a.includes("git-upload-pack")));
  } finally {
    delete process.env[FROM_HOST_ENV];
  }
});
