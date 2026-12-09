import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import { parseArgs } from "../src/orchestrator.ts";

const script = resolve(import.meta.dirname, "..", "src", "orchestrator.ts");

test("parseArgs lit toutes les options", () => {
  assert.deepEqual(
    parseArgs(["--base", "/b", "--socket", "/s", "--state", "/st", "--prefix", "X", "--poll-seconds", "5"]),
    { base: "/b", socket: "/s", state: "/st", prefix: "X", pollSeconds: 5, briefs: null, channel: null, channelGroup: null, human: null, adapter: null, adapterCredential: null },
  );
  assert.deepEqual(
    parseArgs(["--base", "/b", "--socket", "/s", "--state", "/st", "--channel", "/c.sock", "--channel-group", "1001", "--human", "/h.sock", "--briefs", "/br"]),
    { base: "/b", socket: "/s", state: "/st", prefix: "T", pollSeconds: 10, briefs: "/br", channel: "/c.sock", channelGroup: 1001, human: "/h.sock", adapter: null, adapterCredential: null },
  );
  assert.throws(() => parseArgs(["--base", "/b", "--socket", "/s", "--state", "/st", "--channel-group", "1001"]));
});

// Un connecteur hors de ce dépôt : --adapter remplace --base, jamais les deux.
test("parseArgs : --adapter et son fichier d'identifiants, à la place de --base", () => {
  const a = parseArgs(["--adapter", "/var/lib/forge-orch/adapter/adapter", "--adapter-credential", "/var/lib/forge-orch/adapter/credential", "--socket", "/s", "--state", "/st"]);
  assert.deepEqual([a.base, a.adapter, a.adapterCredential], [null, "/var/lib/forge-orch/adapter/adapter", "/var/lib/forge-orch/adapter/credential"]);
  assert.throws(() => parseArgs(["--base", "/b", "--adapter", "/a", "--socket", "/s", "--state", "/st"]), /--base or --adapter/);
  assert.throws(() => parseArgs(["--socket", "/s", "--state", "/st"]), /--base or --adapter/);
  assert.throws(() => parseArgs(["--base", "/b", "--adapter-credential", "/c", "--socket", "/s", "--state", "/st"]), /--adapter-credential/);
});

test("parseArgs : valeurs par défaut", () => {
  const a = parseArgs(["--base", "/b", "--socket", "/s", "--state", "/st"]);
  assert.equal(a.prefix, "T");
  assert.equal(a.pollSeconds, 10);
});

test("parseArgs refuse un intervalle trop court et un --base manquant", () => {
  assert.throws(() => parseArgs(["--base", "/b", "--socket", "/s", "--state", "/st", "--poll-seconds", "1"]));
  assert.throws(() => parseArgs(["--socket", "/s", "--state", "/st"]));
});

test("le processus distribue, puis sort 0 sur SIGTERM", async () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-orch-"));
  const base = join(dir, "base");
  const state = join(dir, "state");
  const sock = join(dir, "host.sock");
  const { mkdirSync } = await import("node:fs");
  mkdirSync(base);
  const tickets = openMarkdownBase(base);
  const t = await tickets.createTicket({ title: "t", description: "d", priority: 1, repositories: [{ name: "web", base: "main" }] });
  await tickets.setTicketStatus({ id: t.id, status: "dev" });
  await tickets.createSubtask({ ticket: t.id, repository: "web", position: 1, rank: 1, kind: "implementation", title: "A sub-task", text: "s" });
  // T-2, fini et en qa : sa QA part dans le même tour.
  const q = await tickets.createTicket({ title: "q", description: "d", priority: 2, repositories: [{ name: "web", base: "main" }] });
  await tickets.setTicketStatus({ id: q.id, status: "dev" });
  const qs = await tickets.createSubtask({ ticket: q.id, repository: "web", position: 1, rank: 1, kind: "implementation", title: "A sub-task", text: "s" });
  await tickets.setSubtaskStatus({ id: qs.id, status: "done" });
  await tickets.setTicketStatus({ id: q.id, status: "qa" });

  let assigns = 0;
  let onAssign: () => void = () => {};
  const assigned = new Promise<void>((r) => (onAssign = () => void (++assigns === 2 && r())));
  const sockets: import("node:net").Socket[] = [];
  const server = createServer((s) => {
    sockets.push(s);
    let buf = "";
    s.on("error", () => {});
    s.on("data", (d) => {
      buf += d.toString();
      if (!buf.includes("\n")) return;
      const req = JSON.parse(buf.split("\n")[0]!);
      buf = "";
      if (req.op === "status") {
        s.write(JSON.stringify({ ok: true, executors: ["ex-1", "ex-2"].map((name) => ({ name, mission: null, session: "none" })) }) + "\n");
      } else if (req.op === "stack") {
        const branches = req.branches.map((b: { branch: string }) => ({ branch: b.branch, current: true, builtOn: null, behind: false }));
        s.write(JSON.stringify({ ok: true, branches }) + "\n");
      } else if (req.op === "refresh") {
        s.write(JSON.stringify({ ok: true, refreshed: [], failed: [] }) + "\n");
      } else if (req.op === "events") {
        s.write(JSON.stringify({ ok: true, events: [], last: 0 }) + "\n");
      } else {
        if (req.op === "assign") onAssign();
        s.write(JSON.stringify({ ok: true }) + "\n");
      }
    });
  });
  await new Promise<void>((r) => server.listen(sock, r));
  const channel = join(dir, "channel.sock");
  const child = spawn(process.execPath, [script, "--base", base, "--socket", sock, "--state", state, "--channel", channel], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  const exited = new Promise<number | null>((r) => child.on("exit", (code) => r(code)));
  try {
    await assigned;
    // Le canal local répond, avec les problèmes du dernier tour.
    const { connect } = await import("node:net");
    const reply = await new Promise<string>((resolve, reject) => {
      const c = connect(channel);
      let o = "";
      c.setEncoding("utf8");
      c.on("connect", () => c.write('{"op":"problems"}\n'));
      c.on("data", (d: string) => (o += d));
      c.on("close", () => resolve(o));
      c.on("error", reject);
    });
    assert.deepEqual(JSON.parse(reply), { ok: true, problems: [] });
    child.kill("SIGTERM");
    assert.equal(await exited, 0);
    assert.match(out, /\[orchestrator\] qa T-2: started/);
    assert.match(out, /\[orchestrator\] assigned T-1\.1 to ex-2/);
    assert.equal(statSync(state).mode & 0o777, 0o700);
  } finally {
    child.kill("SIGKILL");
    sockets.forEach((s) => s.destroy());
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});

test("une ligne de problème identique n'est imprimée qu'une fois d'un tour à l'autre", async () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-orch-"));
  const base = join(dir, "base");
  const sock = join(dir, "host.sock");
  const { mkdirSync } = await import("node:fs");
  mkdirSync(base);
  const tickets = openMarkdownBase(base);
  const t = await tickets.createTicket({ title: "t", description: "d", priority: 1, repositories: [{ name: "web", base: "main" }] });
  await tickets.setTicketStatus({ id: t.id, status: "dev" });
  await tickets.createSubtask({ ticket: t.id, repository: "web", position: 1, rank: 1, kind: "implementation", title: "A sub-task", text: "s" });

  // Un fichier de sous-tâche illisible : le même problème revient à chaque tour
  // (un assign refusé, lui, attend son délai avant d'être retenté).
  writeFileSync(join(base, t.id, "subtasks", "2.md"), "pas un en-tête\n\nx");
  let statuses = 0;
  let onSecond: () => void = () => {};
  const second = new Promise<void>((r) => (onSecond = r));
  const sockets: import("node:net").Socket[] = [];
  const server = createServer((s) => {
    sockets.push(s);
    let buf = "";
    s.on("error", () => {});
    s.on("data", (d) => {
      buf += d.toString();
      if (!buf.includes("\n")) return;
      const req = JSON.parse(buf.split("\n")[0]!);
      buf = "";
      if (req.op === "status") {
        if (++statuses === 2) onSecond();
        s.write(JSON.stringify({ ok: true, executors: [{ name: "ex-1", mission: null, session: "none" }] }) + "\n");
      } else if (req.op === "refresh") {
        s.write(JSON.stringify({ ok: true, refreshed: [], failed: [] }) + "\n");
      } else if (req.op === "events") {
        s.write(JSON.stringify({ ok: true, events: [], last: 0 }) + "\n");
      } else {
        s.write(JSON.stringify({ ok: true }) + "\n");
      }
    });
  });
  await new Promise<void>((r) => server.listen(sock, r));
  const child = spawn(process.execPath, [script, "--base", base, "--socket", sock, "--state", join(dir, "state"), "--poll-seconds", "2"], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  const exited = new Promise<number | null>((r) => child.on("exit", (code) => r(code)));
  try {
    // SIGTERM pendant le second tour : il s'achève (et imprime) avant la sortie.
    await second;
    child.kill("SIGTERM");
    assert.equal(await exited, 0);
    const lines = out.split("\n").filter((l) => l.startsWith("[orchestrator] problem: "));
    assert.equal(lines.length, 1, out);
    assert.match(lines[0], /^\[orchestrator\] problem: T-1: /);
  } finally {
    child.kill("SIGKILL");
    sockets.forEach((s) => s.destroy());
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});

test("une base absente est fatale : sortie 1, [orchestrator] fatal: sur stderr", async () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-orch-"));
  try {
    const child = spawn(process.execPath, [script, "--base", join(dir, "nope"), "--socket", join(dir, "s"), "--state", join(dir, "state")], { stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => (err += d));
    const code = await new Promise<number | null>((r) => child.on("exit", (c) => r(c)));
    assert.equal(code, 1);
    assert.match(err, /^\[orchestrator\] fatal: /m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


// La forge tourne un tour complet à travers containers/control/src/markdown-adapter.ts, branché
// comme adaptateur : l'exécutable que l'orchestrateur lance à chaque appel,
// le fichier d'identifiants passé par l'environnement.
test("a full turn through containers/control/src/markdown-adapter.ts plugged in as the adapter", async () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-orch-adapter-"));
  const base = join(dir, "base");
  const state = join(dir, "state");
  const sock = join(dir, "host.sock");
  const { mkdirSync, writeFileSync } = await import("node:fs");
  mkdirSync(base);
  const tickets = openMarkdownBase(base);
  const t = await tickets.createTicket({ title: "t", description: "d", priority: 1, repositories: [{ name: "web", base: "main" }] });
  await tickets.setTicketStatus({ id: t.id, status: "dev" });
  await tickets.createSubtask({ ticket: t.id, repository: "web", position: 1, rank: 1, kind: "implementation", title: "A sub-task", text: "s" });
  const credential = join(dir, "credential");
  writeFileSync(credential, "token\n", { mode: 0o600 });
  // The adapter, as the host would install it: one executable, no argument.
  const adapter = join(dir, "adapter");
  const markdown = resolve(import.meta.dirname, "..", "src", "markdown-adapter.ts");
  writeFileSync(adapter, `#!/bin/sh\n[ "$FORGE_ADAPTER_CREDENTIAL_FILE" = "${credential}" ] || exit 3\nexec "${process.execPath}" "${markdown}" "${base}"\n`, { mode: 0o700 });

  let onAssign: () => void = () => {};
  const assigned = new Promise<void>((r) => (onAssign = r));
  const sockets: import("node:net").Socket[] = [];
  const server = createServer((s) => {
    sockets.push(s);
    let buf = "";
    s.on("error", () => {});
    s.on("data", (d) => {
      buf += d.toString();
      if (!buf.includes("\n")) return;
      const req = JSON.parse(buf.split("\n")[0]!);
      buf = "";
      if (req.op === "status") s.write(JSON.stringify({ ok: true, executors: [{ name: "ex-1", mission: null, session: "none" }] }) + "\n");
      else if (req.op === "events") s.write(JSON.stringify({ ok: true, events: [], last: 0 }) + "\n");
      else {
        if (req.op === "assign") onAssign();
        s.write(JSON.stringify({ ok: true }) + "\n");
      }
    });
  });
  await new Promise<void>((r) => server.listen(sock, r));
  const child = spawn(process.execPath, [script, "--adapter", adapter, "--adapter-credential", credential, "--socket", sock, "--state", state],
    { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  const exited = new Promise<number | null>((r) => child.on("exit", (code) => r(code)));
  try {
    await Promise.race([assigned, exited.then(() => { throw new Error(`the orchestrator exited: ${out}`); })]);
    child.kill("SIGTERM");
    assert.equal(await exited, 0);
    assert.match(out, /\[orchestrator\] assigned T-1\.1 to ex-1/);
    // The status went through the adapter, into the base.
    assert.equal((await tickets.listSubtasks({ ticket: "T-1" }))[0]!.status, "in-dev");
  } finally {
    child.kill("SIGKILL");
    sockets.forEach((s) => s.destroy());
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the Studio poller can only be enabled with the Markdown base", () => {
  const common = ["--socket", "/socket", "--state", "/state"];
  assert.equal(parseArgs([...common, "--base", "/tickets", "--studio", "/opt/forge/studio.json"]).studio, "/opt/forge/studio.json");
  assert.throws(() => parseArgs([...common, "--adapter", "/adapter", "--studio", "/studio.json"]), /--studio.*--base/);
});
