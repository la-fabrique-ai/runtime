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
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "forge-team-cmd-"));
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
    process.env.FORGE_REPO_DIR = process.cwd();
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
  { match: "git config --global --includes user.name", stdout: "Host User\n" },
  { match: "git config --global --includes user.email", stdout: "host@example.com\n" },
];

export const PROJECT = { project: { repositories: { web: { repo: "o/web" }, api: { repo: "o/API" } }, executors: { count: 2 } } };

export function project(fake = FakeIncus.withRuntime(), rules: ExecRule[] = []) {
  writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify(PROJECT));
  return { fake, ctx: fakeContext({ incus: fake, rules: [...rules, ...RULES] }) };
}

// A running control container.
export const inControl = (): FakeIncus => {
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", "agent-control", { status: "Running", config: { "user.forge.role": "control" } });
  return fake;
};
