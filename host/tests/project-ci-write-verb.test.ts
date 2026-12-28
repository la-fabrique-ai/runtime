// Le verbe `project.ci-write` : poser ou retirer la CI d'UN dépôt, par le protocole, sur le canal de l'humain seul. Règle 1
// (une commande hors bornes, un dépôt inconnu, une valeur lue périmée refusés par l'hôte sans rien écrire ; une voie d'entrée
// par canal, aucune n'atteint le verbe), règle 2 (le schéma, les codes, la capacité), règle 5 (le cas nominal). Aucun mot.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { DEFAULT_CI_TIMEOUT_SECONDS } from "../../shared/src/config/project-config.ts";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { answerLine, type RpcDeps } from "../src/workstation-api/server.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { parseMissionRequest } from "../src/container-api/missions.ts";
import { handleChannel, type ChannelDeps } from "../../containers/control/src/orchestrator/channel.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";

const VERB = "project.ci-write";
let home: string;
let cfgFile: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-ci-write-"));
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
const seed = (ci?: unknown) => writeFileSync(cfgFile, JSON.stringify({
  project: { repositories: { web: { repo: "o/web", base: "dev", contributor: true, ...(ci !== undefined && { ci }) }, api: { repo: "o/api" } }, executors: { count: 2, memory: "4GiB" }, control: { memory: "2GiB" } },
  limits: { rootDisk: "20GiB" },
}));
const file = () => readFileSync(cfgFile, "utf8");
const call = (params: unknown) => {
  const ctx = fakeContext({ rules: RULES });
  return HANDLERS[VERB as "project.read"]!(ctx, loadConfig(configPath()).project!, params as never, null, Date.now() + 30_000) as Promise<unknown>;
};
const code = (e: unknown) => (e as { code?: string }).code;
const CI = { command: "pnpm test", timeoutSeconds: 900 };

test("the verb is a write of the table, with its refusals, announced by its own capability project.ci-write (project.ci says the field, not the verb)", async () => {
  assert.equal(VERBS[VERB as "project.read"].kind, "write");
  const codes = VERBS[VERB as "project.read"].errors;
  for (const c of ["usage", "not-found", "stale"] as const) assert.ok(codes.includes(c), c);
  assert.ok((await declaredCapabilities()).includes("project.ci-write"));
});

test("the params are strict: a repository, the new ci or null, the ci that was read or null; nothing else", () => {
  const ok = VERBS[VERB as "project.read"].params;
  assert.equal(ok.safeParse({ repository: "web", ci: CI, from: null }).success, true);
  assert.equal(ok.safeParse({ repository: "web", ci: null, from: { command: "x" } }).success, true);
  for (const bad of [{ repository: "web", ci: CI }, { repository: "web", from: null }, { repository: "../web", ci: null, from: null },
    { repository: "web", ci: null, from: null, deployKey: "create" }, { repository: "web", ci: { ...CI, shell: "sh" }, from: null }, { ci: null, from: null }]) {
    assert.equal(ok.safeParse(bad).success, false, JSON.stringify(bad));
  }
});

test("it sets the ci of one repository and answers the ci read back; nothing else of the config moves", async () => {
  seed();
  const before = JSON.parse(file());
  assert.deepEqual(await call({ repository: "web", ci: { command: "pnpm test", timeoutSeconds: 900 }, from: null }), { repository: "web", ci: CI });
  const after = JSON.parse(file());
  assert.deepEqual(after.project.repositories.web.ci, CI);
  delete after.project.repositories.web.ci;
  assert.deepEqual(after, before);
  assert.equal(loadConfig(configPath()).project!.repositories.web.ci!.command, "pnpm test");
});

test("the time defaults, and a ci that is the one that was read is replaced; null removes it", async () => {
  seed({ command: "old", timeoutSeconds: 60 });
  assert.deepEqual(await call({ repository: "web", ci: { command: "new" }, from: { command: "old", timeoutSeconds: 60 } }),
    { repository: "web", ci: { command: "new", timeoutSeconds: DEFAULT_CI_TIMEOUT_SECONDS } });
  // The default time is the same value whether the screen read it or not.
  assert.deepEqual(await call({ repository: "web", ci: null, from: { command: "new" } }), { repository: "web", ci: null });
  assert.equal(JSON.parse(file()).project.repositories.web.ci, undefined);
});

test("a command outside the bounds is refused by the host, whatever the schema let through; the file is untouched", async () => {
  seed();
  const text = file();
  for (const command of ["", "   ", "a\nb", "a\0b", "x".repeat(1001), "é".repeat(501)]) {
    await assert.rejects(call({ repository: "web", ci: { command }, from: null }), (e) => code(e) === "usage", JSON.stringify(command).slice(0, 30));
  }
  for (const timeoutSeconds of [0, -1, 1.5, 7201, "60"]) {
    await assert.rejects(call({ repository: "web", ci: { command: "pnpm test", timeoutSeconds }, from: null }), (e) => code(e) === "usage", String(timeoutSeconds));
  }
  assert.equal(file(), text);
});

test("a repository the host does not know is refused, nothing written", async () => {
  seed();
  const text = file();
  for (const repository of ["ghost", "__proto__", "constructor"]) {
    await assert.rejects(call({ repository, ci: CI, from: null }), (e) => code(e) === "not-found", repository);
  }
  assert.equal(file(), text);
});

test("a ci that changed since the screen read it is refused as stale, nothing written", async () => {
  seed({ command: "someone else", timeoutSeconds: 60 });
  const text = file();
  await assert.rejects(call({ repository: "web", ci: CI, from: null }), (e) => code(e) === "stale");
  await assert.rejects(call({ repository: "web", ci: CI, from: { command: "old", timeoutSeconds: 60 } }), (e) => code(e) === "stale");
  await assert.rejects(call({ repository: "web", ci: null, from: { command: "someone else", timeoutSeconds: 61 } }), (e) => code(e) === "stale");
  assert.equal(file(), text);
  seed();
  await assert.rejects(call({ repository: "web", ci: CI, from: { command: "pnpm test" } }), (e) => code(e) === "stale");
});

test("it reads and writes no deploy key: a repository with one keeps its path and its file, and the answer carries nothing of a key", async () => {
  const key = join(home, "key");
  writeFileSync(key, "PRIVATE-KEY-TEXT", { mode: 0o600 });
  writeFileSync(`${key}.pub`, "ssh-ed25519 PUBLIC");
  writeFileSync(cfgFile, JSON.stringify({ project: { repositories: { web: { repo: "o/web", deployKey: key }, api: { repo: "o/api" } }, executors: { count: 1 } } }));
  const answer = await call({ repository: "web", ci: CI, from: null });
  assert.deepEqual(answer, { repository: "web", ci: CI });
  assert.equal(JSON.parse(file()).project.repositories.web.deployKey, key);
  assert.equal(readFileSync(key, "utf8"), "PRIVATE-KEY-TEXT");
  assert.doesNotMatch(JSON.stringify(answer), /PRIVATE|PUBLIC|key/);
});

// Une voie d'entrée par canal : le verbe n'est que sur celui de l'humain (SSH, forge-host rpc).
test("through the human's channel: the server answers it by its name, and an old host that does not list it refuses it", async () => {
  seed();
  const deps: RpcDeps = { handlers: HANDLERS, project: () => loadConfig(configPath()).project!, commit: () => null };
  const ask = async (d: RpcDeps) => JSON.parse(await answerLine(fakeContext({ rules: RULES }), JSON.stringify({ v: 1, verb: VERB, params: { repository: "web", ci: CI, from: null } }), d));
  const a = await ask(deps);
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(VERBS[VERB as "project.read"].result.safeParse(a.data).success, true);
  seed();
  const text = file();
  const { [VERB]: _gone, ...without } = HANDLERS as Record<string, unknown>;
  const old = await ask({ ...deps, handlers: without as RpcDeps["handlers"] });
  assert.equal(old.ok, false);
  assert.equal(file(), text);
  const hello = JSON.parse(await answerLine(fakeContext(), JSON.stringify({ v: 1, verb: "hello" }), deps));
  assert.ok(hello.data.verbs.includes(VERB));
});

test("a container reaches no such verb: not an executor's, not the control's (the Pilot's socket)", () => {
  for (const from of ["executor", "control"] as const) {
    for (const op of [VERB, "project-write", "project-ci-write", "ci-write", "project.write"]) {
      assert.throws(() => parseMissionRequest(JSON.stringify({ op, repository: "web", ci: null, from: null }), from, []), /is not a verb of the/, `${from} ${op}`);
    }
  }
});

test("the Pilot's channel and the orchestrator's, and the human's own gestures to the control, have no such verb either", async () => {
  const d = { tickets: {}, problems: () => [], log: () => undefined, host: {} } as unknown as ChannelDeps;
  for (const verbs of ["pilot", "human"] as const) {
    for (const op of [VERB, "project-write", "project-ci-write", "ci-write"]) {
      const r = await handleChannel(d, JSON.stringify({ op, repository: "web", ci: null, from: null }), verbs);
      assert.deepEqual([r.ok, (r as { code?: string }).code], [false, "refused"], `${verbs} ${op}`);
    }
  }
});
