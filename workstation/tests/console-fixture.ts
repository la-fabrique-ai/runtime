// A stand-in host for the engine's tests: a fake `ssh`, first on the engine's PATH, that
// answers `forge rpc` (the protocol, docs/superpowers/specs/2026-12-06-host-rpc-design.md)
// from files of the test's home, and records each request it received.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { callEngine, inEngine } from "./console-engine-host.ts";

export function subtask(id: string, status: string, more: object = {}) {
  return { id, repository: "web", position: Number(id.split(".")[1]), rank: 1, status, kind: "implementation", fixes: null, reason: null,
    branch: "agent/" + id, pr: null, text: `Recherche ${id}\n\nFiltrer les fiches.`, ...more };
}

export function whole(status: string, more: object = {}) {
  return { ticket: { id: "T-3", title: "Recherche", description: "Chercher une fiche", status, priority: 2, repositories: [{ name: "web", base: "main" }] },
    held: false, lastQa: null, briefs: [], subtasks: [], requests: [], comments: [], problems: [], mission: { spec: null, answers: null, split: null }, actions: [], ...more };
}

export type Request = { host: string; verb: string; params: Record<string, unknown>; by?: string; forward: boolean };

// The host's answer to a verb, from `<verb>.json` in the host's folder:
// - an object with `v`: the answer line, as it is;
// - an object with `exit`: no answer line, that exit code (and `stderr`);
// - an array: one of the above per call, in order (the last one repeats);
// - anything else: the data of an `ok` answer.
// Without a file: tickets.list and status read `tickets.json` and `status.json`, ticket.read
// reads `ticket-<id>.json` (else not-found), pilot.start answers it started the Pilot, the
// other pilot.* answer ok, a gesture answers ok with no data of note.
// The `ssh` of a process (the fake is written once, tests/console-fake-ssh.ts, which the engine's own process also loads).
const FAKE_SSH = (home: string, hosts: string[]) => `#!${process.execPath}
import { runFakeSsh } from ${JSON.stringify(join(import.meta.dirname, "console-fake-ssh.ts"))};
await runFakeSsh({ home: ${JSON.stringify(home)}, hosts: ${JSON.stringify(hosts)} }, process.argv.slice(2));
`;

const HOST = (name: string) => ({ name, kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] });

/** `more`: environment variables of the engine's gestures (the same in the engine as a process), for a test that needs one (T-241.3: `FORGE_REPO_DIR`, the clone the console works in). */
export function runtime(t: TestContext, host: string | string[] | null = "forge-dev", more: Record<string, string> = {}) {
  const home = mkdtempSync(join(realpathSync(tmpdir()), "mc-forge-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const path = (...p: string[]) => join(home, ...p);
  mkdirSync(path("bin"));
  const hosts = Array.isArray(host) ? host : [host ?? "forge-local"];
  writeFileSync(path("settings.json"), JSON.stringify({ runtimeHost: typeof host === "string" ? host : undefined, forge: path("bin/forge") }));
  // The checkout's hosts, as forge install writes them (workstation/src/services/host/state.ts).
  mkdirSync(path("config", "agent-forge"), { recursive: true });
  writeFileSync(path("config", "agent-forge", "hosts.json"), JSON.stringify(hosts.map(HOST)));
  writeFileSync(path("bin/ssh"), FAKE_SSH(home, hosts), { mode: 0o700 });
  // briefs.push still runs the console's `forge`: a stand-in that records it.
  writeFileSync(path("bin/forge"), `#!${process.execPath}
import fs from "node:fs";
const home = ${JSON.stringify(home)};
const args = process.argv.slice(2);
fs.appendFileSync(home + "/forge-calls", JSON.stringify(args) + "\\n");
if (args[0] === "sync") { console.log(JSON.stringify({ version: 1, repositories: [{ name: "web", refreshed: true, by: "agent", error: null }, { name: "api", refreshed: null, by: "deploy-key", error: null }] })); process.exit(0); }
// A scripted answer of the command for project prepare (T-169): { stdout, code }.
if (args[0] === "project" && fs.existsSync(home + "/forge-project.json")) { const a = JSON.parse(fs.readFileSync(home + "/forge-project.json", "utf8")); console.log(a.stdout); process.exit(a.code ?? 0); }
if (fs.existsSync(home + "/push-error.json")) { console.error(JSON.parse(fs.readFileSync(home + "/push-error.json", "utf8")).message); process.exit(1); }
if (fs.existsSync(home + "/missed-notice.json")) console.error("pilot_notice_unconfirmed: tell the Pilot about the change.");
console.log("Briefs sent.");
`, { mode: 0o700 });
  const put = (name: string, value: unknown) => writeFileSync(path(name + ".json"), JSON.stringify(value));
  for (const alias of hosts) {
    const prefix = hosts.length === 1 ? "" : alias + "/";
    if (prefix) mkdirSync(path(alias));
    put(prefix + "tickets", { tickets: [], problems: [] });
    put(prefix + "status", { members: [{ name: "agent-control", kind: "control", present: true, mission: null, session: "idle" }], problems: null, tickets: null });
  }
  // The engine runs in this process (tests/console-engine-host.ts), as a new one for each gesture (what the process per gesture was): its environment is the test's, set for the call, and the
  // tests of a file run one after the other (node:test, no concurrency) so that none reads another's. The ambient variables the
  // engine reads are cleared, as the child of the old helper had none.
  const env = { FORGE_CONSOLE_HOME: home, XDG_CONFIG_HOME: path("config"), FORGE_HOME: home, PATH: path("bin") + ":/usr/bin:/bin",
    MISSION_CONTROL_HOME: undefined, HERDR_APP_HOME: undefined, FORGE_REPO_DIR: undefined, FORGE_INVOKED_AS: undefined, ...more };
  const action = (name: string, payload: object = { issueKey: "T-3" }) => callEngine(env, { home, hosts }, name, payload);
  // The same engine, without forgetting what the last gesture left in its memory: the daemon's case, one process for several gestures.
  const actionKeeping = (name: string, payload: object = { issueKey: "T-3" }) => callEngine(env, { home, hosts }, name, payload, true);
  // The engine as one new process for all of `work`, which may start several calls at once.
  const together = <T>(work: () => Promise<T>) => inEngine(env, { home, hosts }, work);
  // The engine as a process of its own, as the console starts it (engine.sh): for a test whose proof is the process.
  const processAction = (name: string, payload: object = { issueKey: "T-3" }) => new Promise<any>((resolve, reject) => {
    const child = execFile(process.execPath, [join(import.meta.dirname, "../console/engine/cli.ts"), name],
      { cwd: home, env: { FORGE_CONSOLE_HOME: home, XDG_CONFIG_HOME: path("config"), FORGE_HOME: home, PATH: path("bin") + ":/usr/bin:/bin", ...more } }, (error, stdout) => {
        try { resolve(JSON.parse(stdout)); } catch (cause) { reject(error ?? cause); }
      });
    child.stdin!.end(JSON.stringify(payload)); // the engine reads its payload on stdin, never a command line
  });
  const calls = (): Request[] =>
    existsSync(path("calls")) ? readFileSync(path("calls"), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  const forgeCalls = (): string[][] =>
    existsSync(path("forge-calls")) ? readFileSync(path("forge-calls"), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  return { path, put, action, actionKeeping, together, processAction, calls, forgeCalls };
}
