// Le réglage `ci` d'un dépôt (T-127.1) : la forme que la config accepte, ce que project-read rend, et ce que
// project-write garde, pose ou retire. Un contrat entre le poste et l'hôte (règle 2), et la commande qui
// finira dans un exécuteur : une valeur hors forme est refusée avant d'être écrite (règle 1).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { cmdTeam } from "../src/commands/team/index.ts";
import { DEFAULT_CI_TIMEOUT_SECONDS } from "../../shared/src/config/project-config.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { parseConfig } from "../src/services/config/config.ts";

const PATH = "/home/u/.config/agent-forge/config.json";
const withCi = (ci: unknown) => ({ project: { repositories: { web: { repo: "o/web", ci } }, executors: { count: 1 } } });

let home: string;
let cfgFile: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-project-ci-"));
  mkdirSync(join(home, "agent-forge"), { recursive: true });
  cfgFile = join(home, "agent-forge", "config.json");
  process.env.XDG_CONFIG_HOME = home;
  process.env.FORGE_HOME = home;
  process.env.FORGE_MIRRORS = join(home, "mirrors");
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  for (const k of ["XDG_CONFIG_HOME", "FORGE_HOME", "FORGE_MIRRORS"]) delete process.env[k];
});
const RULES: ExecRule[] = [{ match: "systemctl show -p MemoryMin", stdout: "335544320\n" }];
const run = async (verb: string, stdin?: string) => {
  const ctx = fakeContext({ rules: RULES });
  const code = await cmdTeam(ctx, [verb], stdin === undefined ? {} : { stdin: async () => stdin });
  return { code, ctx };
};
const guide = (ci?: unknown) => JSON.stringify({
  repositories: { web: { repo: "o/web", deployKey: false, base: null, ...(ci !== undefined && { ci }) } },
  executors: { count: 1, memory: null }, control: { memory: null },
});
const stored = () => JSON.parse(readFileSync(cfgFile, "utf8")).project.repositories.web;

test("config: a ci command with its time is kept, the time defaults, no ci is absent", () => {
  assert.deepEqual(parseConfig(PATH, withCi({ command: "pnpm test", timeoutSeconds: 600 })).project!.repositories.web.ci, { command: "pnpm test", timeoutSeconds: 600 });
  assert.deepEqual(parseConfig(PATH, withCi({ command: "pnpm test" })).project!.repositories.web.ci, { command: "pnpm test", timeoutSeconds: DEFAULT_CI_TIMEOUT_SECONDS });
  assert.equal(parseConfig(PATH, withCi(null)).project!.repositories.web.ci, undefined);
  assert.equal(parseConfig(PATH, withCi(undefined)).project!.repositories.web.ci, undefined);
});

test("config: a ci value outside its form is refused, naming the key", () => {
  const refused = (ci: unknown, key: RegExp) => assert.throws(() => parseConfig(PATH, withCi(ci)), (e: Error) => key.test(e.message));
  for (const command of ["", "   ", 7, ["pnpm", "test"], "a\nb", "a\0b", "x".repeat(1001)]) refused({ command }, /ci\.command/);
  refused({}, /ci\.command/);
  for (const timeoutSeconds of [0, -1, 1.5, "60", 7201]) refused({ command: "pnpm test", timeoutSeconds }, /ci\.timeoutSeconds/);
  refused({ command: "pnpm test", shell: "bash" }, /ci/);
  refused("pnpm test", /ci/);
});

test("project-write sets, keeps and removes ci; project-read gives it back", async () => {
  writeFileSync(cfgFile, JSON.stringify(withCi(undefined)));
  assert.equal((await run("project-write", guide({ command: "pnpm test", timeoutSeconds: 900 }))).code, 0);
  assert.deepEqual(stored().ci, { command: "pnpm test", timeoutSeconds: 900 });
  const read = JSON.parse((await run("project-read")).ctx.out_lines.at(-1)!);
  assert.deepEqual(read.project.repositories.web.ci, { command: "pnpm test", timeoutSeconds: 900 });
  assert.deepEqual(read.kept, []);
  // A guide that says nothing of ci (an older one) leaves it.
  assert.equal((await run("project-write", guide())).code, 0);
  assert.deepEqual(stored().ci, { command: "pnpm test", timeoutSeconds: 900 });
  assert.equal((await run("project-write", guide(null))).code, 0);
  assert.equal(stored().ci, undefined);
});

test("project-write refuses a ci outside its form and writes nothing", async () => {
  writeFileSync(cfgFile, JSON.stringify(withCi(undefined)));
  const before = readFileSync(cfgFile, "utf8");
  for (const ci of [{ command: "" }, { command: "a\nb" }, { command: "pnpm test", timeoutSeconds: 0 }, "pnpm test", { timeoutSeconds: 60 }]) {
    await assert.rejects(run("project-write", guide(ci)), /project-write.*ci/);
  }
  assert.equal(readFileSync(cfgFile, "utf8"), before);
});

test("hello announces project.ci", async () => {
  assert.ok((await declaredCapabilities()).includes("project.ci"));
});
