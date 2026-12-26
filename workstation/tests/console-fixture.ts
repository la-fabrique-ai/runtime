// A stand-in host for the engine's tests: a fake `ssh`, first on the engine's PATH, that
// answers `forge rpc` (the protocol, docs/superpowers/specs/2026-12-06-host-rpc-design.md)
// from files of the test's home, and records each request it received.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";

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
const FAKE_SSH = (home: string, hosts: string[]) => `#!${process.execPath}
import fs from "node:fs";
import { text } from "node:stream/consumers";
const home = ${JSON.stringify(home)};
const hosts = ${JSON.stringify(hosts)};
const args = process.argv.slice(2);
// The shared connection is always there (the door asks, src/services/host/gate.ts).
if (args.includes("-O")) process.exit(0);
const dash = args.indexOf("--");
const host = args[dash - 1];
const session = args.some((a) => /rpc.*--session/.test(a));
const dir = hosts.length === 1 ? home : home + "/" + host;
const gate = () => {
  if (!hosts.includes(host) || fs.existsSync(dir + "/offline")) process.exit(255);
  if (fs.existsSync(dir + "/outdated")) { console.error(session ? "Error: Unknown option '--session'" : "Error: unknown command 'rpc'"); process.exit(1); }
};
const file = (name) => dir + "/" + name + ".json";
const read = (name) => JSON.parse(fs.readFileSync(file(name), "utf8"));
const ok = (data) => ({ v: 1, ok: true, data });
// One request: record it, answer it (a session answers each line, an isolated request its only one).
const serve = (req, before = () => {}) => {
  fs.appendFileSync(home + "/calls", JSON.stringify({ host, verb: req.verb, params: req.params ?? {}, ...(req.by ? { by: req.by } : {}), forward: args.includes("-A") }) + "\\n");
  before();
  let answer;
  if (fs.existsSync(file(req.verb))) {
    answer = read(req.verb);
    if (Array.isArray(answer)) {
      const n = Number(fs.existsSync(file(req.verb + ".n")) ? fs.readFileSync(file(req.verb + ".n"), "utf8") : "0");
      fs.writeFileSync(file(req.verb + ".n"), String(n + 1));
      answer = answer[Math.min(n, answer.length - 1)];
    }
    if (answer && typeof answer === "object" && !("v" in answer) && !("exit" in answer)) answer = ok(answer);
  } else if (req.verb === "project.read") answer = ok({ project: { repositories: {}, executors: { count: 1, memory: null }, control: { memory: null } },
    vm: false, host: { memoryBytes: 1, cpus: 1, reserveBytes: 0 }, bases: {}, read: {}, studio: null });
  else if (req.verb === "tickets.list") answer = ok(read("tickets"));
  else if (req.verb === "status") answer = ok(read("status"));
  else if (req.verb === "ticket.read") {
    answer = fs.existsSync(file("ticket-" + req.params.id)) ? ok(read("ticket-" + req.params.id))
      : { v: 1, ok: false, error: { code: "not-found", message: "ticket not found: " + req.params.id } };
  } else if (req.verb === "pilot.start") answer = ok({ running: false });
  else if (req.verb.startsWith("pilot.")) answer = ok({});
  else answer = ok({ ticket: req.params.id ?? "T-1", already: false, phase: null, pilot: null });
  return answer;
};
if (session) {
  gate();
  const rl = (await import("node:readline")).createInterface({ input: process.stdin });
  for await (const l of rl) {
    const req = JSON.parse(l);
    const answer = serve(req);
    if ("exit" in answer) { if (answer.stderr) console.error(answer.stderr); process.exit(answer.exit); }
    console.log(JSON.stringify({ ...answer, id: req.id }));
  }
} else {
  const req = JSON.parse(await text(process.stdin));
  const answer = serve(req, gate);
  if ("exit" in answer) { if (answer.stderr) console.error(answer.stderr); process.exit(answer.exit); }
  console.log(JSON.stringify(answer));
}
`;

const HOST = (name: string) => ({ name, kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] });

export function runtime(t: TestContext, host: string | string[] | null = "forge-dev") {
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
  const action = (name: string, payload: object = { issueKey: "T-3" }) => new Promise<any>((resolve, reject) => {
    const child = execFile(process.execPath, [join(import.meta.dirname, "../console/engine/cli.ts"), name],
      { cwd: home, env: { FORGE_CONSOLE_HOME: home, XDG_CONFIG_HOME: path("config"), FORGE_HOME: home, PATH: path("bin") + ":/usr/bin:/bin" } }, (error, stdout) => {
        try { resolve(JSON.parse(stdout)); } catch (cause) { reject(error ?? cause); }
      });
    child.stdin!.end(JSON.stringify(payload)); // the engine reads its payload on stdin, never a command line
  });
  const calls = (): Request[] =>
    existsSync(path("calls")) ? readFileSync(path("calls"), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  const forgeCalls = (): string[][] =>
    existsSync(path("forge-calls")) ? readFileSync(path("forge-calls"), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  return { path, put, action, calls, forgeCalls };
}
