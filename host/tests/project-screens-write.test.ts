// T-232 : le réglage `screens` s'écrit par `writeProject` (le geste de `forge project`), comme `ci` : posé, gardé quand l'écriture ne
// le dit pas, retiré par null, refusé entier quand il est mal formé ; et l'hôte décide « change un écran » sur un vrai diff git.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { createContext } from "../../shared/src/system/context.ts";
import { readProject, writeProject } from "../src/services/project/write.ts";
import { stackChangesScreen } from "../src/container-api/qa-screens.ts";

const screens = { widths: [1440, 960], command: "sh shot.sh", dirs: ["app/screen"] };
const project = (extra: Record<string, unknown>) => JSON.stringify({
  repositories: { web: { repo: "o/web", deployKey: false, base: null, ...extra } }, executors: { count: 1, memory: null }, control: { memory: null },
});
const config = () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-screens-"));
  const path = join(dir, "config.json");
  writeFileSync(path, JSON.stringify({ limits: { memory: "64MiB" }, project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { base: "~/t" } } }));
  return { dir, path };
};
const screensOf = async (path: string) => (await readProject(fakeContext(), path)).project!.repositories.web!.screens;

test("screens is written, kept by a write that does not say it, removed by null, and read back", async () => {
  const { dir, path } = config();
  try {
    const ctx = fakeContext();
    await writeProject(ctx, path, project({ screens }));
    assert.deepEqual(await screensOf(path), screens);
    await writeProject(ctx, path, project({ ci: { command: "pnpm test" } }));
    assert.deepEqual(await screensOf(path), screens);
    await writeProject(ctx, path, project({ screens: null }));
    assert.equal(await screensOf(path), undefined);
    assert.equal(JSON.parse(readFileSync(path, "utf8")).project.repositories.web.screens, undefined);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a malformed screens setting is refused whole and the config stays as it was", async () => {
  const { dir, path } = config();
  try {
    const before = readFileSync(path, "utf8");
    await assert.rejects(writeProject(fakeContext(), path, project({ screens: { ...screens, widths: [] } })), /screens/);
    await assert.rejects(writeProject(fakeContext(), path, project({ screens: { ...screens, dirs: ["../x"] } })), /screens/);
    assert.equal(readFileSync(path, "utf8"), before);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the host decides on the files of the diff: a screen folder, not another folder, not a project without the setting", async () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-screens-git-"));
  try {
    const git = (...a: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" }).trim();
    git("init", "-q", "-b", "main");
    writeFileSync(join(dir, "a.txt"), "a");
    git("add", "."); git("commit", "-qm", "base");
    const base = git("rev-parse", "HEAD");
    mkdirSync(join(dir, "docs"));
    writeFileSync(join(dir, "docs", "x.md"), "x");
    git("add", "."); git("commit", "-qm", "docs");
    const docs = git("rev-parse", "HEAD");
    mkdirSync(join(dir, "app/screen"), { recursive: true });
    writeFileSync(join(dir, "app/screen/main.ts"), "x");
    git("add", "."); git("commit", "-qm", "screen");
    const top = git("rev-parse", "HEAD");
    const ctx = createContext();
    const at = join(dir, ".git");
    assert.equal(await stackChangesScreen(ctx, screens, at, at + "/objects", base, top), true);
    assert.equal(await stackChangesScreen(ctx, screens, at, at + "/objects", base, docs), false);
    assert.equal(await stackChangesScreen(ctx, undefined, at, at + "/objects", base, top), false);
    assert.equal(await stackChangesScreen(ctx, screens, at, at + "/objects", "0".repeat(40), top), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
