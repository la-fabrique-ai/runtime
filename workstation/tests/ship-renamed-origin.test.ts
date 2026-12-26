// Un clone dont origin garde l'ancien nom du dépôt (renommé sur GitHub) : forge fetch <ticket> et forge ship le
// refusent, sans rien pousser, avec la cause et la ligne qui répare. Raison 1 : un clone d'un autre dépôt n'est
// jamais pris pour celui du dépôt déclaré (forge ship pousse vers origin).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cmdFetch } from "../src/commands/git/fetch.ts";
import { cmdShip } from "../src/commands/git/ship.ts";
import { loadHosts, saveHost } from "../src/services/host/state.ts";
import { createLayout, git, hybridContext, type Layout } from "../../tests/lib/git-layout.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
let layout: Layout;

beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "forge-renamed-test-"));
  process.env.FORGE_HOME = tmp;
  saveHost({
    name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
    adminKey: "/keys/admin", exposure: "public", done: [],
  });
  // The project declares acme/widgets; the clone's origin still names the old name.
  layout = createLayout("web", "acme/widgets");
  git(layout.clone, "remote", "set-url", "origin", "git@github.com:acme/old-widgets.git");
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  fs.rmSync(tmp, { recursive: true, force: true });
  layout.cleanup();
});

const repositories = { match: "'forge-host' 'team' 'repositories'", stdout: `${JSON.stringify({ version: 1, repositories: [{ name: "web", repo: "acme/widgets", deployKey: false, base: "main" }] })}\n` };
const SET_URL = /^git remote set-url origin git@github\.com:acme\/widgets\.git$/m;

test("forge fetch <ticket> from a clone of the old name, no path configured: names both repositories and the line", async () => {
  const ctx = hybridContext({ rules: [repositories] });
  await assert.rejects(cmdFetch(ctx, { ticket: "T-1", cwd: layout.clone }),
    (e: Error) => /acme\/old-widgets/.test(e.message) && /acme\/widgets/.test(e.message) && SET_URL.test(e.message) && !/has no clone set/.test(e.message));
  assert.equal(loadHosts()[0]!.clones, undefined);
  assert.equal(git(layout.clone, "config", "remote.origin.url"), "git@github.com:acme/old-widgets.git");
});

test("forge ship from a clone of the old name, no path configured: refused with the same line, nothing pushed", async () => {
  const ctx = hybridContext({ rules: [repositories] });
  await assert.rejects(cmdShip(ctx, "T-1", { cwd: layout.clone, sign: false }),
    (e: Error) => /acme\/old-widgets/.test(e.message) && SET_URL.test(e.message));
  assert.ok(!ctx.calls.some((c) => c.includes("push")));
  assert.equal(loadHosts()[0]!.clones, undefined);
});
