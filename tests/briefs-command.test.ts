// `forge briefs` sur la machine de l'humain (plan a des briefs, tâche 3) : un
// faux hôte (ssh scripté), git réel.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdBriefs } from "../workstation/src/commands/briefs/index.ts";
import { hashFile, writeArchive } from "../shared/src/workstation-api/briefs-archive.ts";
import { receiveSet } from "../host/src/services/briefs/receive.ts";
import { saveHost, type LaptopHost } from "../workstation/src/services/host/state.ts";
import type { ExecOptions } from "../shared/src/system/context.ts";
import { git, hybridContext } from "./lib/git-layout.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "forge-briefs-cmd-")));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});

const host: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [],
};

function folder(name: string, files: Record<string, string | Buffer>): string {
  const dir = join(tmp, name);
  mkdirSync(dir, { recursive: true });
  for (const [p, data] of Object.entries(files)) {
    mkdirSync(join(dir, p, ".."), { recursive: true });
    writeFileSync(join(dir, p), data);
  }
  return dir;
}
// Ce que l'hôte a reçu : l'archive déballée par le vrai lecteur dans un dossier de briefs jetable.
function received(opts: ExecOptions | undefined): string[] {
  const store = mkdtempSync(join(tmp, "store-"));
  receiveSet(store, "got", opts!.inputFile!);
  const out: string[] = [];
  const walk = (d: string, rel: string) => {
    for (const n of readdirSync(d, { withFileTypes: true })) {
      const p = rel ? `${rel}/${n.name}` : n.name;
      if (n.isDirectory()) walk(join(d, n.name), p);
      else out.push(p);
    }
  };
  walk(join(store, "got"), "");
  return out.sort();
}
// Le relevé de ce qu'un push a envoyé, dans les données de forge de cette machine.
const recordOf = (host: string, set: string) => join(tmp, ".local", "share", "agent-forge", "briefs", host, `${set}.json`);
const RECEIVED = JSON.stringify({ added: ["a.md"], changed: [], removed: [] });

test("a push of a git work tree sends the tracked and untracked files, never an ignored one nor .git, and records what it sent", async () => {
  const dir = folder("Specs", { "a.md": "a", "epics/e1.md": "e", ".gitignore": "*.log\n", "debug.log": "x" });
  git(dir, "init", "-q");
  git(dir, "add", "a.md", ".gitignore");
  let sent: string[] = [];
  const ctx = hybridContext({ rules: [{ match: "'briefs-receive' 'specs'", stdout: `${RECEIVED}\n`, respond: (o) => { sent = received(o); } }] });
  assert.equal(await cmdBriefs(ctx, ["push", dir], { host: "forge-local" }), 0);
  assert.deepEqual(sent, [".gitignore", "a.md", "epics/e1.md"]);
  // No path in the ssh argv: the set's name only.
  const ssh = ctx.calls.find((c) => c[0] === "ssh")!;
  assert.ok(!ssh.join(" ").includes("a.md") && !ssh.join(" ").includes(dir), ssh.join(" "));
  // The record of what was sent lives in forge's data on this machine, per host and set, never in the folder:
  // a `git add .` there would commit it.
  const record = JSON.parse(readFileSync(recordOf("forge-local", "specs"), "utf8"));
  assert.deepEqual([record.set, record.host, Object.keys(record.files).sort()], ["specs", "forge-local", [".gitignore", "a.md", "epics/e1.md"]]);
  assert.ok(!existsSync(join(dir, ".forge-briefs.json")));
  assert.equal(git(dir, "status", "--porcelain", "--untracked-files=all").split("\n").filter((l) => l.includes(".forge")).length, 0);
  assert.ok(ctx.out_lines.some((l) => l.startsWith("specs: 1 added, 0 changed, 0 removed")), ctx.out_lines.join("\n"));
  // Pushed again: the record itself is never sent.
  const again = hybridContext({ rules: [{ match: "'briefs-receive' 'specs'", stdout: `${RECEIVED}\n`, respond: (o) => { sent = received(o); } }] });
  assert.equal(await cmdBriefs(again, ["push", dir], { host: "forge-local" }), 0);
  assert.ok(!sent.includes(".forge-briefs.json"));
});

test("a missed Pilot notice leaves a usable receipt and tells the operator about the deposit", async () => {
  const dir = folder("specs", { "a.md": "a" });
  const reply = { ...JSON.parse(RECEIVED), tickets: [{ ticket: "T-3", outcome: "stopped" }], pilot: "not told" };
  const ctx = hybridContext({ rules: [{ match: "'briefs-receive' 'specs'", stdout: JSON.stringify(reply) }] });
  assert.equal(await cmdBriefs(ctx, ["push", dir], { host: "forge-local" }), 0);
  assert.equal(JSON.parse(readFileSync(recordOf("forge-local", "specs"), "utf8")).files["a.md"], hashFile(join(dir, "a.md")));
  assert.match([...ctx.out_lines, ...ctx.err_lines].join("\n"), /Pilot.*(not|unconfirmed).*tell/i);
});

test("briefs distinguishes an inactive Pilot, a refusal and a lost acknowledgement across host versions", async () => {
  const dir = folder("specs", { "a.md": "a" });
  for (const [notice, why] of [
    [{ pilot: "not running" }, /not running/i],
    [{ pilot: "told" }, /host confirmed.*terminal/i],
    [{ pilot: "not running", pilotDelivery: "not told" }, /not notified/i],
    [{ pilot: "unconfirmed" }, /check.*conversation/i],
    [{ pilot: "not running", pilotDelivery: "unconfirmed" }, /check.*conversation/i],
  ] as const) {
    const reply = { ...JSON.parse(RECEIVED), tickets: [{ ticket: "T-3", outcome: "stopped" }], ...notice };
    const ctx = hybridContext({ rules: [{ match: "'briefs-receive' 'specs'", stdout: JSON.stringify(reply) }] });
    assert.equal(await cmdBriefs(ctx, ["push", dir], { host: "forge-local" }), 0);
    assert.match(ctx.err_lines.join(" "), /^pilot_notice_unconfirmed:/);
    assert.match(ctx.err_lines.join(" "), why);
  }
});

test("a local receipt failure identifies the deposit already acknowledged by the host", async () => {
  const dir = folder("specs", { "a.md": "a" });
  mkdirSync(recordOf("forge-local", "specs"), { recursive: true }); // cannot write a receipt over a directory
  const ctx = hybridContext({ rules: [{ match: "'briefs-receive' 'specs'", stdout: RECEIVED }] });
  await assert.rejects(cmdBriefs(ctx, ["push", dir], { host: "forge-local" }), /^Error: brief_receipt_failed:/);
});

test("a folder that is not a set name needs --name; a file over 25 MiB is refused here and nothing is sent", async () => {
  const dir = folder("Mes Specs", { "a.md": "a" });
  const ctx = hybridContext();
  await assert.rejects(cmdBriefs(ctx, ["push", dir], { host: "forge-local" }), /give it a name: forge briefs push <folder> --name <set>/);
  const big = folder("big", { "mock.pdf": Buffer.alloc(26 * 1024 * 1024) });
  await assert.rejects(cmdBriefs(ctx, ["push", big], { host: "forge-local" }), /brief_push_refused: .*mock\.pdf is larger than 25 MiB/);
  assert.ok(!ctx.calls.some((c) => c[0] === "ssh"), "nothing sent");
});

test("a pull writes the Pilot's new file, then refuses one that changed here since the push, and writes nothing at all", async () => {
  const dir = folder("specs", { "a.md": "a" });
  // A record left in the folder by an earlier forge: read, then moved to forge's data.
  writeFileSync(join(dir, ".forge-briefs.json"), JSON.stringify({ set: "specs", host: "forge-local", files: { "a.md": hashFile(join(dir, "a.md")) } }));
  // On the host: the Pilot wrote notes/new.md and rewrote a.md.
  const pilot = folder("pilot", { "notes/new.md": "new", "a.md": "a by the Pilot" });
  const sendArchive = (paths: string[]) => (o: ExecOptions | undefined) => writeArchive(o!.stdoutFile!, pilot, paths);
  const first = hybridContext({ rules: [{ match: "'briefs-send' 'specs'", respond: sendArchive(["a.md", "notes/new.md"]) }] });
  assert.equal(await cmdBriefs(first, ["pull", dir], { host: "forge-local" }), 0);
  assert.ok(first.out_lines.includes("specs: 2 files written."), first.out_lines.join("\n"));
  assert.ok(!existsSync(join(dir, ".forge-briefs.json")), "the old record left the folder");
  assert.ok(existsSync(recordOf("forge-local", "specs")));
  assert.equal(readFileSync(join(dir, "notes", "new.md"), "utf8"), "new");
  assert.equal(readFileSync(join(dir, "a.md"), "utf8"), "a by the Pilot");
  const confirm = first.calls.findIndex((c) => c.join(" ").includes("'briefs-sent' 'specs'"));
  assert.ok(confirm >= 0, first.calls.map((c) => c.join(" ")).join("\n"));
  assert.deepEqual(JSON.parse(first.execOptions[confirm]!.input!).map((f: { path: string }) => f.path), ["a.md", "notes/new.md"]);
  // The human changed a.md since; the Pilot wrote it again, and another file.
  writeFileSync(join(dir, "a.md"), "mine");
  writeFileSync(join(pilot, "other.md"), "other");
  const second = hybridContext({ rules: [{ match: "'briefs-send' 'specs'", respond: sendArchive(["a.md", "other.md"]) }] });
  await assert.rejects(cmdBriefs(second, ["pull", dir], { host: "forge-local" }), /a\.md changed here since your last push: keep or move it, then pull again/);
  assert.equal(readFileSync(join(dir, "a.md"), "utf8"), "mine");
  assert.ok(!existsSync(join(dir, "other.md")), "nothing written");
  assert.ok(!second.calls.some((c) => c.join(" ").includes("briefs-sent")));
});

// Relecture de la PR 215, point 3 : jamais d'écriture à travers un lien du dossier de l'humain.
test("a pull refuses to write through a parent folder that is a link in the human's folder", async () => {
  const dir = folder("specs", { "a.md": "a" });
  const elsewhere = folder("elsewhere", {});
  symlinkSync(elsewhere, join(dir, "notes"));
  const pilot = folder("pilot", { "notes/new.md": "new" });
  const ctx = hybridContext({ rules: [{ match: "'briefs-send' 'specs'", respond: (o) => writeArchive(o!.stdoutFile!, pilot, ["notes/new.md"]) }] });
  await assert.rejects(cmdBriefs(ctx, ["pull", dir], { host: "forge-local" }), /notes\/new\.md: notes is a link in your folder: pull never writes through it/);
  assert.deepEqual(readdirSync(elsewhere), []);
});

// Recette des briefs : « 1 file written », au singulier.
test("a pull of one file says 1 file written", async () => {
  const dir = folder("specs", { "a.md": "a" });
  const pilot = folder("pilot", { "one.md": "1" });
  const ctx = hybridContext({ rules: [{ match: "'briefs-send' 'specs'", respond: (o) => writeArchive(o!.stdoutFile!, pilot, ["one.md"]) }] });
  assert.equal(await cmdBriefs(ctx, ["pull", dir], { host: "forge-local" }), 0);
  assert.ok(ctx.out_lines.includes("specs: 1 file written."), ctx.out_lines.join("\n"));
});

// forge project records the briefs folder (first install, §6.3, step 5): push and pull need no argument.
test("push without a folder uses the configured one and its set, and says so; with none, the usage names forge project", async () => {
  const dir = folder("docs/briefs", { "a.md": "a" });
  saveHost({ ...host, briefs: { folder: dir, set: "product" } });
  let sent: string[] = [];
  const ctx = hybridContext({ rules: [{ match: "'briefs-receive' 'product'", stdout: `${RECEIVED}\n`, respond: (o) => { sent = received(o); } }] });
  assert.equal(await cmdBriefs(ctx, ["push"], { host: "forge-local" }), 0);
  assert.deepEqual(sent, ["a.md"]);
  assert.ok(ctx.out_lines.some((l) => l.includes(dir) && l.includes("product")), ctx.out_lines.join("\n"));

  saveHost(host);
  await assert.rejects(cmdBriefs(hybridContext({ rules: [] }), ["pull"], { host: "forge-local" }), /or set the folder with forge project/);
});

// Recette #236, constat 10.
test("a push of one file says 1 file", async () => {
  const dir = folder("specs", { "a.md": "a" });
  const ctx = hybridContext({ rules: [{ match: "'briefs-receive' 'specs'", stdout: `${RECEIVED}\n` }] });
  assert.equal(await cmdBriefs(ctx, ["push", dir], { host: "forge-local" }), 0);
  assert.ok(ctx.out_lines.some((l) => l.startsWith("Sending 1 file to forge-local")), ctx.out_lines.join("\n"));
});
