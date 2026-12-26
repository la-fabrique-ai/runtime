// A project on a fake host whose control container answers scripted forge-team
// replies: shared by tests/team-command.test.ts and tests/protocol.test.ts.
import { before, after, beforeEach, afterEach, mock } from "node:test";
import { execFileSync } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import fs, { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "./fake-context.ts";
import { FakeIncus } from "./fake-incus.ts";

// The test's forge home, set before each test by useHome().
export let home: string;

// Registers the hooks of a test file: a fresh home and its environment for each test.
export function useHome(): void {
  // These tests run a Linux host command directly on the developer's machine.
  // On macOS ask the kernel for the opened file's path via the inherited fd.
  if (process.platform === "darwin") {
    const readlink = fs.readlinkSync;
    before(() => {
      mock.method(fs, "readlinkSync", (...args: Parameters<typeof readlink>) => {
        const fd = typeof args[0] === "string" && args.length === 1 && /^\/proc\/self\/fd\/(\d+)$/.exec(args[0]);
        if (!fd) return Reflect.apply(readlink, fs, args);
        const script = "import fcntl, sys; sys.stdout.buffer.write(fcntl.fcntl(3, fcntl.F_GETPATH, bytes(1024)).split(bytes(1))[0])";
        return execFileSync("python3", ["-c", script], { stdio: ["ignore", "pipe", "pipe", Number(fd[1])], encoding: "utf8" });
      });
      syncBuiltinESMExports();
    });
    after(() => { mock.restoreAll(); syncBuiltinESMExports(); });
  }
  // The orchestrator's sockets live under home and a Unix socket path holds 107 bytes:
  // a long TMPDIR falls back to /tmp.
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir().length <= 16 ? tmpdir() : "/tmp", "ftc-"));
    mkdirSync(join(home, "agent-forge"), { recursive: true });
    writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify({
      project: { repositories: { web: { repo: "o/web" }, api: { repo: "o/API" } }, executors: { count: 2 } },
    }));
    mkdirSync(join(home, ".config", "agent-forge"), { recursive: true });
    writeFileSync(join(home, ".config", "agent-forge", "claude-token"), "tok-test\n");
    process.env.XDG_CONFIG_HOME = home;
    // Un XDG_DATA_HOME de la machine l'emporterait sur FORGE_HOME.
    delete process.env.XDG_DATA_HOME;
    process.env.FORGE_HOME = home;
    process.env.FORGE_REPO_DIR = join(import.meta.dirname, "..", "..");
    process.env.FORGE_WORKSPACES = join(home, "workspaces");
    process.env.FORGE_MIRRORS = join(home, "mirrors");
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
    for (const k of ["XDG_CONFIG_HOME", "FORGE_HOME", "FORGE_REPO_DIR", "FORGE_WORKSPACES", "FORGE_MIRRORS"]) delete process.env[k];
  });
}

export const RULES: ExecRule[] = [
  // Chaque dépôt a une branche par défaut, `main`, sauf quand un test dit autre chose.
  { match: "ls-remote --symref", stdout: "ref: refs/heads/main\tHEAD\n" },
  // Chaque miroir d'origine a une branche : le dépôt n'est pas vide.
  { match: "for-each-ref --count=1", stdout: "refs/heads/main\n" },
  // Avant de préparer un clone, l'hôte regarde si un git tourne (aucun) et lève les verrous orphelins (aucun).
  { match: "-o comm=", stdout: "bash\nps\n" },
  { match: "index.lock", stdout: "[]" },
  { match: "git config --global --includes user.name", stdout: "Host User\n" },
  { match: "git config --global --includes user.email", stdout: "host@example.com\n" },
  // Avant une mission neuve, le contrôle de sortie (T-183) : l'exécuteur atteint le fournisseur, sauf quand un test dit autre chose.
  { match: "api.anthropic.com", stdout: '{"ok":true}\n' },
];

export const PROJECT = { limits: { memory: "1GiB" }, project: { repositories: { web: { repo: "o/web" }, api: { repo: "o/API" } }, executors: { count: 2 } } };

// The rules a control built by inControl(opts) brings with it.
const controlRules = new WeakMap<FakeIncus, ExecRule[]>();
const CLIENT = "/opt/forge/containers/control/src/human-client.ts";

export function project(fake = FakeIncus.withRuntime({ proxy: true }), rules: ExecRule[] = [], answers?: (number | string | boolean | null)[]) {
  writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify(PROJECT));
  const ctx = fakeContext({ incus: fake, rules: [...rules, ...(controlRules.get(fake) ?? []), ...RULES], answers });
  return {
    fake, ctx,
    // Each request the reserved channel's client received on stdin, in order.
    get humanRequests(): Record<string, unknown>[] {
      return ctx.calls.flatMap((c, i) => (c.join(" ").includes(CLIENT) ? [JSON.parse(ctx.execOptions[i]!.input!) as Record<string, unknown>] : []));
    },
  };
}

// A running control container. With options, its reserved channel answers `human`
// (or its client exits `humanExit`), and the Pilot's session is idle; `hcSendFails`
// makes typing in it fail.
export type ControlOptions = { human?: Record<string, unknown>; humanExit?: number; hcSendFails?: boolean };
export const inControl = (opts?: ControlOptions): FakeIncus => {
  const fake = FakeIncus.withRuntime({ proxy: true });
  fake.addInstance("agent-forge", "agent-control", { status: "Running", config: { "user.forge.role": "control" } });
  if (opts !== undefined) {
    const refused = opts.human !== undefined && opts.human.ok === false;
    const client: ExecRule = opts.humanExit !== undefined
      ? { match: CLIENT, code: opts.humanExit, stderr: "no answer\n" }
      : { match: CLIENT, stdout: `${JSON.stringify(opts.human ?? { ok: true })}\n`, code: refused ? 1 : 0, ...(refused ? { stderr: `${String(opts.human!.error)}\n` } : {}) };
    // The immediate pass of the Pilot's line rule (T-161.2): the orchestrator typed the line (the fake session is idle), unless typing fails.
    const pass: ExecRule = opts.hcSendFails
      ? { match: CLIENT, input: '"pilot-pass"', code: 1, stderr: "the host does not answer\n" }
      : { match: CLIENT, input: '"pilot-pass"', stdout: `${JSON.stringify({ ok: true, ticket: "T-1", told: true, started: false, state: "rest" })}\n` };
    controlRules.set(fake, [
      pass,
      { match: "id -u forge-orch", stdout: "1002\n" }, { match: "id -g forge-orch", stdout: "1002\n" }, client,
      { match: "-- hc get agent", stdout: '{"address":"t7","pid":21,"argv":["forge-agent"],"state":"live","status":{"state":"idle"}}' },
      opts.hcSendFails ? { match: "-- hc send --json agent", code: 1, stderr: "hc: no such terminal\n" } : { match: "-- hc send --json agent", stdout: '{"turn":1}' },
    ]);
  }
  return fake;
};
