// A stand-in `forge` for the tests: it answers the commands of the runtime's
// docs/reading.md from files of the test's home, and records every call.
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
  return { version: 1, ticket: { id: "T-3", title: "Recherche", description: "Chercher une fiche", status, priority: 2, repositories: [{ name: "web", base: "main" }] },
    held: false, lastQa: null, briefs: [], subtasks: [], requests: [], comments: [], problems: [], mission: { spec: null, answers: null, split: null }, ...more };
}

export function runtime(t: TestContext, host: string | string[] | null = "forge-dev") {
  const home = mkdtempSync(join(realpathSync(tmpdir()), "mc-forge-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const path = (...p: string[]) => join(home, ...p);
  mkdirSync(path("bin"));
  const hosts = Array.isArray(host) ? host : [host ?? "forge-local"];
  writeFileSync(path("settings.json"), JSON.stringify({ runtimeHost: typeof host === "string" ? host : undefined, forge: path("bin/forge") }));
  writeFileSync(path("bin/forge"), `#!${process.execPath}
import fs from "node:fs";
import { text } from "node:stream/consumers";
const home = ${JSON.stringify(home)};
const args = process.argv.slice(2);
const stdin = (args[0] === "answer" || (args[0] === "pilot" && args[1] === "send")) ? await text(process.stdin) : "";
fs.appendFileSync(home + "/calls", JSON.stringify({ args, stdin }) + "\\n");
const hosts = ${JSON.stringify(hosts)};
const dataDir = (name) => hosts.length === 1 ? home : home + "/" + name;
const offline = (name) => fs.existsSync(dataDir(name) + "/offline");
async function waitForDeadline(point) {
  if (!fs.existsSync(home + "/expire-at") || fs.readFileSync(home + "/expire-at", "utf8") !== point) return;
  process.kill(process.ppid, "SIGUSR2");
  // Bound the lifetime of a stalled fake even when the engine fails to handle the signal.
  await new Promise(() => setTimeout(() => process.exit(1), 5_000));
}
if (args.join(" ") === "team summary --json") {
  await waitForDeadline("inventory");
  if (fs.existsSync(home + "/refuse-summary")) process.exit(1);
  const teamError = (host) => {
    const file = dataDir(host) + "/team-error";
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : offline(host) ? "no answer" : null;
  };
  console.log(JSON.stringify({ hosts: hosts.map((host) => ({ host, error: teamError(host),
    orchestrator: null, executors: { working: 0, idle: 0, free: 0 } })) }));
  process.exit(0);
}
const at = args.indexOf("--host");
const host = at < 0 && hosts.length === 1 ? hosts[0] : args[at + 1];
if (!hosts.includes(host)) process.exit(1);
if (offline(host)) process.exit(2);
const rest = (at < 0 ? args : args.slice(0, at)).filter(arg => arg !== "--bounded-pilot");
const file = (name) => dataDir(host) + "/" + name + ".json";
const read = (name) => JSON.parse(fs.readFileSync(file(name), "utf8"));
const [cmd, a, b] = rest;
if (fs.existsSync(file("forge-error"))) {
  const failure = read("forge-error");
  if (cmd === failure.command) {
    if (failure.stdout) process.stdout.write(failure.stdout);
    console.error(failure.stderr);
    process.exit(failure.code);
  }
}
if (["tickets", "ticket", "team"].includes(cmd) && !rest.includes("--json")) process.exit(1);
if (cmd === "tickets") console.log(fs.readFileSync(file("tickets"), "utf8"));
else if (cmd === "ticket") { if (!fs.existsSync(file(a))) process.exit(1); console.log(JSON.stringify(read(a))); }
else if (cmd === "team" && a === "status") {
  if (fs.existsSync(dataDir(host) + "/team-error")) process.exit(1);
  const status = read("status");
  console.log(JSON.stringify(rest.includes("--quick") ? { ...status, problems: null, tickets: null } : status));
}
else if (cmd === "pilot" && a === "messages" && rest.join(" ") === "pilot messages --typed-only --checked-send --json") {
  if (fs.existsSync(file("pilot-read-error"))) { console.error(read("pilot-read-error").stderr); process.exit(2); }
  if (!fs.existsSync(file("pilot-messages"))) {
    console.error("Error: --json only goes with team, tickets, ticket, briefs show and sync: forge team status --json, forge tickets --json");
    process.exit(1);
  }
  console.log(JSON.stringify(read("pilot-messages")));
}
else if (cmd === "pilot") {
  if (fs.existsSync(file("record-deadline"))) fs.writeFileSync(home + "/deadline-ms", process.env.FORGE_PILOT_DEADLINE_MS ?? "");
  if (fs.existsSync(file("pilot-unconfirmed"))) {
    const failure = read("pilot-unconfirmed");
    if (failure.stderr) console.error(failure.stderr);
    if (failure.stdout) process.stdout.write(failure.stdout);
    process.exit(failure.code ?? 2);
  }
  if (a === "send" && (rest.length === 2 || (rest.length === 4 && b === "--conversation"))) {
    if (fs.existsSync(home + "/draft-ms.json")) {
      process.kill(process.ppid, "SIGUSR2");
      while (!fs.existsSync(home + "/draft-cleared")) await new Promise(resolve => setTimeout(resolve, 5));
    }
    process.exit(0);
  }
  if (!fs.existsSync(file(a)) || !(rest.length === 2 || (rest.length === 3 && b === "--fresh"))) process.exit(1);
}
else if (cmd === "briefs" && a === "push") {
  if (!fs.lstatSync(b).isDirectory() || !(rest.length === 3 || (rest.length === 5 && rest[3] === "--name"))) process.exit(1);
  if (fs.existsSync(file("push-error"))) {
    console.error(read("push-error").message);
    process.exit(1);
  }
  if (fs.existsSync(file("missed-notice"))) console.error("pilot_notice_unconfirmed: tell the Pilot about the change.");
  console.log("Briefs sent.");
}
else if (cmd === "briefs" && a === "show" && rest.length === 4 && rest[3] === "--json") {
  if (!fs.existsSync(file("brief-" + b))) process.exit(1);
  console.log(JSON.stringify(read("brief-" + b)));
}
else if (cmd === "cancel" && rest.length === 3 && b === "--yes") {
  if (fs.existsSync(home + "/refuse-cancel")) process.exit(1);
  console.log(a + ": cancelled.");
}
else if (cmd === "retry" && rest.length === 2) {
  if (fs.existsSync(home + "/refuse-retry")) process.exit(1);
  console.log("The orchestrator tries again at its next turn.");
}
else if (cmd === "answer") {
  const t = read(a), r = t.requests.find((r) => r.id === b);
  if (!r || r.answer !== null) process.exit(1);
  await waitForDeadline("before-answer");
  const failure = fs.existsSync(file("answer-exit")) ? read("answer-exit") : undefined;
  if (failure?.observation !== "open") {
    r.answer = failure?.recordedAnswer ?? stdin.replace(/[\\r\\n]+$/, "");
    if (failure?.observation === "missing") t.requests = [];
    if (failure?.observation === "malformed") delete r.answer;
    fs.writeFileSync(file(a), JSON.stringify(t));
  }
  if (fs.existsSync(dataDir(host) + "/offline-after-answer")) fs.writeFileSync(dataDir(host) + "/offline", "");
  if (failure) {
    const { observation, stderr, code } = failure;
    if (observation === "offline") fs.writeFileSync(dataDir(host) + "/offline", "");
    if (stderr) console.error(stderr);
    await waitForDeadline("after-answer");
    process.exit(code ?? 2);
  }
} else process.exit(1);
await waitForDeadline("after-" + cmd);
`, { mode: 0o700 });
  const put = (name: string, value: object) => writeFileSync(path(name + ".json"), JSON.stringify(value));
  for (const alias of hosts) {
    const prefix = hosts.length === 1 ? "" : alias + "/";
    if (prefix) mkdirSync(path(alias));
    put(prefix + "tickets", { version: 1, tickets: [], problems: [] });
    put(prefix + "status", { members: [{ name: "agent-control", kind: "control", present: true, mission: null, session: "idle" }], problems: [], tickets: [] });
  }
  // The fake signals the engine exactly where forge stalls. Advance its real command's deadline on that signal.
  const clock = `import { mock } from "node:test";
    mock.timers.enable({ apis: ["setTimeout"] });
    import fs from "node:fs";
    process.on("SIGUSR2", () => {
      const draft = fs.existsSync("draft-ms.json");
      mock.timers.tick(draft ? JSON.parse(fs.readFileSync("draft-ms.json", "utf8")).ms : 180_000);
      if (draft) fs.writeFileSync("draft-cleared", "");
    });`;
  const expireAt = (point: string) => writeFileSync(path("expire-at"), point);
  const action = (name: string, payload: object = { issueKey: "T-3" }) => new Promise<any>((resolve, reject) => {
    const preload = existsSync(path("expire-at")) || existsSync(path("draft-ms.json")) ? ["--import", "data:text/javascript," + encodeURIComponent(clock)] : [];
    execFile(process.execPath, [...preload, join(import.meta.dirname, "../herdr/console/engine/cli.ts"), name, JSON.stringify(payload)],
      { cwd: home, env: { FORGE_CONSOLE_HOME: home, PATH: path("bin") + ":/usr/bin:/bin" } }, (error, stdout) => {
        try { resolve(JSON.parse(stdout)); } catch (cause) { reject(error ?? cause); }
      });
  });
  const calls = (): { args: string[]; stdin: string }[] =>
    existsSync(path("calls")) ? readFileSync(path("calls"), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  return { path, put, action, calls, expireAt };
}
