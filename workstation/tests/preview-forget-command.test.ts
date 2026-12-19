// forge preview forget (T-66.2) : un geste irréversible (règle 4). Il dit ce qui part, demande un oui ; un non, ou un
// dépôt dont l'hôte ne garde rien, n'envoie aucun preview-env.forget.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdPreviewForget } from "../src/commands/git/preview-forget.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { requests, rpcAnswers } from "../../tests/lib/fake-rpc.ts";

let tmp: string;
const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME"];
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-forget-"));
  process.env.FORGE_HOME = tmp;
  saveHost(HOST);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});
const HOST: LaptopHost = { name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] };
const ORPHANS = rpcAnswers("preview-env.orphans", { orphans: [{ repository: "gone", files: 1, vars: 4 }] });
const verbs = (c: ReturnType<typeof fakeContext>) => requests(c).map((r) => r.verb);

test("a yes removes the repository's values and says what left; a no removes nothing", async () => {
  const yes = fakeContext({ tty: true, answers: [1], rules: [ORPHANS, rpcAnswers("preview-env.forget", { repository: "gone", files: 1, vars: 4 })] });
  assert.equal(await cmdPreviewForget(yes, "gone", { host: "forge-local" }), 0);
  assert.deepEqual(verbs(yes), ["preview-env.orphans", "preview-env.forget"]);
  assert.deepEqual(requests(yes)[1]!.params, { repository: "gone" });
  assert.match(yes.err_lines.join("\n"), /1 file and 4 variables/);
  const no = fakeContext({ tty: true, answers: [2], rules: [ORPHANS] });
  assert.equal(await cmdPreviewForget(no, "gone", { host: "forge-local" }), 1);
  assert.deepEqual(verbs(no), ["preview-env.orphans"]);
  const quiet = fakeContext({ tty: false, rules: [ORPHANS] });
  assert.equal(await cmdPreviewForget(quiet, "gone", { host: "forge-local" }), 1);
  assert.deepEqual(verbs(quiet), ["preview-env.orphans"]);
});

test("--yes skips the question; a repository the host keeps nothing for sends no forget", async () => {
  const yes = fakeContext({ rules: [ORPHANS, rpcAnswers("preview-env.forget", { repository: "gone", files: 1, vars: 4 })] });
  assert.equal(await cmdPreviewForget(yes, "gone", { host: "forge-local", yes: true }), 0);
  const none = fakeContext({ tty: true, answers: [1], rules: [ORPHANS] });
  assert.equal(await cmdPreviewForget(none, "web", { host: "forge-local", yes: true }), 1);
  assert.deepEqual(verbs(none), ["preview-env.orphans"]);
});
