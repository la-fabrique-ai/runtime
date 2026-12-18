// `forge briefs` sur la machine de l'humain (plan a des briefs, tâche 3) : un
// faux hôte (ssh scripté), git réel.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdBriefs } from "../workstation/src/commands/briefs/index.ts";
import { hashFile, writeArchive } from "../shared/src/workstation-api/briefs-archive.ts";
import { deposit as receiveSet } from "./lib/briefs-deposit.ts";
import { saveHost, type LaptopHost } from "../workstation/src/services/host/state.ts";
import type { ExecOptions } from "../shared/src/system/context.ts";
import { git, hybridContext } from "./lib/git-layout.ts";
import { rpcAnswers } from "./lib/fake-rpc.ts";
import { readRecord } from "../workstation/src/services/briefs/local.ts";
import { hostBriefs, standings, versionsText } from "../workstation/src/services/briefs/state.ts";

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
const RECEIVED = JSON.stringify({ added: ["a.md"], changed: [], removed: [], entries: { "a.md": { version: 1, outcome: "pushed" } } });

test("a push of a git work tree sends the tracked and untracked files, never an ignored one nor .git, and records what it sent", async () => {
  const dir = folder("Specs", { "a.md": "a", "epics/e1.md": "e", ".gitignore": "*.log\n", "debug.log": "x" });
  git(dir, "init", "-q");
  git(dir, "add", "a.md", ".gitignore");
  let sent: string[] = [];
  const ctx = hybridContext({ rules: [{ match: "'briefs-push' 'specs'", stdout: `${RECEIVED}\n`, respond: (o) => { sent = received(o); } }] });
  assert.equal(await cmdBriefs(ctx, ["push", dir], { host: "forge-local" }), 0);
  assert.deepEqual(sent, [".gitignore", "a.md", "epics/e1.md"]);
  // No path in the ssh argv: the set's name, and the brief names with the version seen of each (none: never seen).
  const ssh = ctx.calls.find((c) => c[0] === "ssh")!;
  assert.ok(!ssh.join(" ").includes("e1.md") && !ssh.join(" ").includes(dir), ssh.join(" "));
  assert.ok(ssh.join(" ").includes(`'{".gitignore":null,"a.md":null,"epics":null}'`), ssh.join(" "));
  // The record of what was sent lives in forge's data on this machine, per host and set, never in the folder:
  // a `git add .` there would commit it.
  const record = JSON.parse(readFileSync(recordOf("forge-local", "specs"), "utf8"));
  assert.deepEqual([record.set, record.host, Object.keys(record.files).sort()], ["specs", "forge-local", [".gitignore", "a.md", "epics/e1.md"]]);
  assert.deepEqual(record.versions, { "a.md": 1 }, "the version the host gave is kept");
  assert.ok(!existsSync(join(dir, ".forge-briefs.json")));
  assert.equal(git(dir, "status", "--porcelain", "--untracked-files=all").split("\n").filter((l) => l.includes(".forge")).length, 0);
  assert.ok(ctx.out_lines.some((l) => l.includes("1 added")), ctx.out_lines.join("\n"));
  // Pushed again with nothing changed: nothing is sent. One brief changed: it alone goes, with the version seen.
  const quiet = hybridContext();
  assert.equal(await cmdBriefs(quiet, ["push", dir], { host: "forge-local" }), 0);
  assert.ok(!quiet.calls.some((c) => c[0] === "ssh"), "nothing changed, nothing sent");
  writeFileSync(join(dir, "a.md"), "a2");
  const again = hybridContext({ rules: [{ match: "'briefs-push' 'specs'", stdout: `${RECEIVED}\n`, respond: (o) => { sent = received(o); } }] });
  assert.equal(await cmdBriefs(again, ["push", dir], { host: "forge-local" }), 0);
  assert.deepEqual(sent, ["a.md"]);
  assert.ok(again.calls.find((c) => c[0] === "ssh")!.join(" ").includes(`'{"a.md":1}'`));
});

test("a missed Pilot notice leaves a usable receipt and tells the operator about the deposit", async () => {
  const dir = folder("specs", { "a.md": "a" });
  const reply = { ...JSON.parse(RECEIVED), tickets: [{ ticket: "T-3", outcome: "stopped" }], pilot: "not told" };
  const ctx = hybridContext({ rules: [{ match: "'briefs-push' 'specs'", stdout: JSON.stringify(reply) }] });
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
    rmSync(recordOf("forge-local", "specs"), { force: true });
    const ctx = hybridContext({ rules: [{ match: "'briefs-push' 'specs'", stdout: JSON.stringify(reply) }] });
    assert.equal(await cmdBriefs(ctx, ["push", dir], { host: "forge-local" }), 0);
    assert.match(ctx.err_lines.join(" "), /^pilot_notice_unconfirmed:/);
    assert.match(ctx.err_lines.join(" "), why);
  }
});

test("a local receipt failure identifies the deposit already acknowledged by the host", async () => {
  const dir = folder("specs", { "a.md": "a" });
  // Cannot write a receipt under a file: the host's folder in forge's data is one.
  mkdirSync(join(recordOf("forge-local", "specs"), ".."), { recursive: true });
  rmSync(join(recordOf("forge-local", "specs"), ".."), { recursive: true });
  writeFileSync(join(recordOf("forge-local", "specs"), ".."), "not a folder");
  const ctx = hybridContext({ rules: [{ match: "'briefs-push' 'specs'", stdout: RECEIVED }] });
  await assert.rejects(cmdBriefs(ctx, ["push", dir], { host: "forge-local" }), /^Error: brief_receipt_failed:/);
});

test("a folder that is not a set name needs --name; a file over 25 MiB is refused here and nothing is sent", async () => {
  const dir = folder("Mes Specs", { "a.md": "a" });
  const ctx = hybridContext();
  await assert.rejects(cmdBriefs(ctx, ["push", dir], { host: "forge-local" }), /give it a name/);
  const big = folder("big", { "mock.pdf": Buffer.alloc(26 * 1024 * 1024) });
  await assert.rejects(cmdBriefs(ctx, ["push", big], { host: "forge-local" }), /brief_push_refused: .*mock\.pdf is larger/);
  assert.ok(!ctx.calls.some((c) => c[0] === "ssh"), "nothing sent");
});

test("a pull from a host before versions writes the Pilot's new file, then leaves a brief that changed here too, said, and writes the others", async () => {
  const dir = folder("specs", { "a.md": "a" });
  // A record left in the folder by an earlier forge: read, then moved to forge's data.
  writeFileSync(join(dir, ".forge-briefs.json"), JSON.stringify({ set: "specs", host: "forge-local", files: { "a.md": hashFile(join(dir, "a.md")) } }));
  // On the host: the Pilot wrote notes/new.md and rewrote a.md.
  const pilot = folder("pilot", { "notes/new.md": "new", "a.md": "a by the Pilot" });
  const sendArchive = (paths: string[]) => (o: ExecOptions | undefined) => writeArchive(o!.stdoutFile!, pilot, paths);
  const first = hybridContext({ rules: [{ match: "'briefs-send' 'specs'", respond: sendArchive(["a.md", "notes/new.md"]) }] });
  assert.equal(await cmdBriefs(first, ["pull", dir], { host: "forge-local" }), 0);
  assert.ok(first.out_lines.some((l) => l.includes("2 files written")), first.out_lines.join("\n"));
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
  assert.equal(await cmdBriefs(second, ["pull", dir], { host: "forge-local" }), 1);
  assert.equal(readFileSync(join(dir, "a.md"), "utf8"), "mine", "never overwritten");
  assert.equal(readFileSync(join(dir, "other.md"), "utf8"), "other");
  assert.ok(second.out_lines.some((l) => l.includes("forge briefs show specs/a.md")), second.out_lines.join("\n"));
  const sentCall = second.calls.findIndex((c) => c.join(" ").includes("'briefs-sent' 'specs'"));
  assert.deepEqual(JSON.parse(second.execOptions[sentCall]!.input!).map((f: { path: string }) => f.path), ["other.md"], "only what was written is confirmed");
});

// Relecture de la PR 215, point 3 : jamais d'écriture à travers un lien du dossier de l'humain.
test("a pull refuses to write through a parent folder that is a link in the human's folder", async () => {
  const dir = folder("specs", { "a.md": "a" });
  const elsewhere = folder("elsewhere", {});
  symlinkSync(elsewhere, join(dir, "notes"));
  const pilot = folder("pilot", { "notes/new.md": "new" });
  const ctx = hybridContext({ rules: [{ match: "'briefs-send' 'specs'", respond: (o) => writeArchive(o!.stdoutFile!, pilot, ["notes/new.md"]) }] });
  await assert.rejects(cmdBriefs(ctx, ["pull", dir], { host: "forge-local" }), /notes is a link in your folder/);
  assert.deepEqual(readdirSync(elsewhere), []);
});

// forge project records the briefs folder (first install, §6.3, step 5): push and pull need no argument.
test("push without a folder uses the configured one and its set, and says so; with none, the usage names forge project", async () => {
  const dir = folder("docs/briefs", { "a.md": "a" });
  saveHost({ ...host, briefs: { folder: dir, set: "product" } });
  let sent: string[] = [];
  const ctx = hybridContext({ rules: [{ match: "'briefs-push' 'product'", stdout: `${RECEIVED}\n`, respond: (o) => { sent = received(o); } }] });
  assert.equal(await cmdBriefs(ctx, ["push"], { host: "forge-local" }), 0);
  assert.deepEqual(sent, ["a.md"]);
  assert.ok(ctx.out_lines.some((l) => l.includes(dir) && l.includes("product")), ctx.out_lines.join("\n"));

  saveHost(host);
  await assert.rejects(cmdBriefs(hybridContext({ rules: [] }), ["pull"], { host: "forge-local" }), /forge project/);
});

test("a pull creates the missing folder, parents included, and fills it; a file in its place is refused, nothing written", async () => {
  const pilot = folder("pilot", { "a.md": "a" });
  const ctx = hybridContext({ rules: [{ match: "'briefs-send' 'specs'", respond: (o) => writeArchive(o!.stdoutFile!, pilot, ["a.md"]) }] });
  const dir = join(tmp, "deep", "er", "specs");
  assert.equal(await cmdBriefs(ctx, ["pull", dir], { host: "forge-local" }), 0);
  assert.equal(readFileSync(join(dir, "a.md"), "utf8"), "a");
  // A file where the folder should be, and push still refuses a missing folder.
  const file = join(tmp, "afile");
  writeFileSync(file, "x");
  await assert.rejects(cmdBriefs(hybridContext(), ["pull", file], { host: "forge-local", name: "specs" }), /is not a folder/);
  assert.equal(readFileSync(file, "utf8"), "x");
  await assert.rejects(cmdBriefs(hybridContext(), ["push", join(tmp, "missing")], { host: "forge-local", name: "specs" }), /is not a folder/);
  assert.ok(!existsSync(join(tmp, "missing")));
});

// --- T-41 : un brief à la fois, et la version vue.
const sshOf = (ctx: { calls: string[][] }) => ctx.calls.find((c) => c[0] === "ssh")!.join(" ");
const savedRecord = (dir: string, files: Record<string, string>, versions?: Record<string, number>) => {
  mkdirSync(join(recordOf("forge-local", "specs"), ".."), { recursive: true });
  writeFileSync(recordOf("forge-local", "specs"), JSON.stringify({ set: "specs", host: "forge-local", files: Object.fromEntries(Object.entries(files).map(([p, t]) => [p, hashFile(join(dir, t))])), ...(versions ? { versions } : {}) }));
};

test("a push sends only the briefs that changed here, never one that is missing here, and keeps the record of the others", async () => {
  const dir = folder("specs", { "a.md": "a", "d/x.md": "x", "d/y.md": "y" });
  // The host has a.md at 2, d at 4 and b.md (absent here) at 1; this machine saw them all.
  mkdirSync(join(tmp, "rec"), { recursive: true });
  writeFileSync(join(tmp, "rec", "b.md"), "b");
  savedRecord(dir, { "a.md": "a.md", "d/x.md": "d/x.md", "d/y.md": "d/y.md", "b.md": "../rec/b.md" }, { "a.md": 2, d: 4, "b.md": 1 });
  writeFileSync(join(dir, "d", "y.md"), "y2");
  rmSync(join(dir, "d", "x.md"));
  let sent: string[] = [];
  const reply = JSON.stringify({ added: [], changed: ["d/y.md"], removed: ["d/x.md"], entries: { d: { version: 5, outcome: "pushed" } } });
  const ctx = hybridContext({ rules: [{ match: "'briefs-push' 'specs'", stdout: reply, respond: (o) => { sent = received(o); } }] });
  assert.equal(await cmdBriefs(ctx, ["push", dir], { host: "forge-local" }), 0);
  assert.deepEqual(sent, ["d/y.md"], "d is sent whole as it is here; a.md did not change; b.md is missing here and goes nowhere");
  assert.ok(sshOf(ctx).includes(`'{"d":4}'`), sshOf(ctx));
  const record = JSON.parse(readFileSync(recordOf("forge-local", "specs"), "utf8"));
  assert.deepEqual(record.versions, { "a.md": 2, d: 5, "b.md": 1 });
  assert.deepEqual(Object.keys(record.files).sort(), ["a.md", "b.md", "d/y.md"]);
});

test("--brief pushes the one brief named; one that is not in the folder is refused and nothing is sent", async () => {
  const dir = folder("specs", { "a.md": "a", "b.md": "b" });
  let sent: string[] = [];
  const ctx = hybridContext({ rules: [{ match: "'briefs-push' 'specs'", stdout: RECEIVED, respond: (o) => { sent = received(o); } }] });
  assert.equal(await cmdBriefs(ctx, ["push", dir], { host: "forge-local", brief: "a.md" }), 0);
  assert.deepEqual(sent, ["a.md"]);
  const none = hybridContext();
  for (const brief of ["nope.md", "../a.md", "a.md/x"]) await assert.rejects(cmdBriefs(none, ["push", dir], { host: "forge-local", brief }), /is not a brief of/);
  assert.ok(!none.calls.some((c) => c[0] === "ssh"));
  await assert.rejects(cmdBriefs(none, ["pull", dir], { host: "forge-local", brief: "a.md" }), /--brief only goes with push/);
});

test("a refusal by the host is said as it is, and the record keeps the version seen", async () => {
  const dir = folder("specs", { "a.md": "a" });
  savedRecord(dir, { "a.md": "a.md" }, { "a.md": 1 });
  writeFileSync(join(dir, "a.md"), "mine");
  const before = readFileSync(recordOf("forge-local", "specs"), "utf8");
  const refused = hybridContext({ rules: [{ match: "'briefs-push' 'specs'", code: 1, stderr: "Error: the deposit is refused: a.md is at version 2 on the host, you last saw 1: forge briefs pull first, then push again\n" }] });
  await assert.rejects(cmdBriefs(refused, ["push", dir], { host: "forge-local" }), /refused the push: .*a\.md is at version 2 on the host, you last saw 1.*forge briefs pull first/);
  assert.equal(readFileSync(recordOf("forge-local", "specs"), "utf8"), before);
});

test("a host from before versions answers its usage: the push says to update it, sends no whole set, and records nothing", async () => {
  const dir = folder("specs", { "a.md": "a" });
  const old = hybridContext({ rules: [{ match: "'briefs-push' 'specs'", code: 1, stderr: "Usage: forge-host team converge | status | sync | briefs-receive <set>\n" }] });
  await assert.rejects(cmdBriefs(old, ["push", dir], { host: "forge-local" }), /older forge, which does not know forge team briefs-push/);
  assert.ok(!old.calls.some((c) => c.join(" ").includes("briefs-receive")), "the old verb, which replaces the whole set, is never called");
  assert.ok(!existsSync(recordOf("forge-local", "specs")));
});

test("a record an older forge wrote (files, no versions) is read as version 0 of the briefs it holds, and a brief it does not hold is never seen", async () => {
  const dir = folder("specs", { "a.md": "a", "b.md": "b" });
  savedRecord(dir, { "a.md": "a.md" });
  writeFileSync(join(dir, "a.md"), "a2");
  const ctx = hybridContext({ rules: [{ match: "'briefs-push' 'specs'", stdout: RECEIVED }] });
  assert.equal(await cmdBriefs(ctx, ["push", dir], { host: "forge-local" }), 0);
  assert.ok(sshOf(ctx).includes(`'{"a.md":0,"b.md":null}'`), sshOf(ctx));
});

test("a pull keeps the versions of the record, and takes the host's version of a brief only when this folder holds exactly what the host holds of it", async () => {
  const dir = folder("specs", { "a.md": "a", "d/x.md": "x" });
  savedRecord(dir, { "a.md": "a.md", "d/x.md": "d/x.md" }, { "a.md": 1, d: 1 });
  const pilot = folder("pilot", { "d/new.md": "new", "d/x.md": "x" });
  const a = hashFile(join(dir, "a.md"));
  const hosts = JSON.stringify({ entries: { "a.md": { version: 2, files: { "a.md": a } }, d: { version: 3, files: { "d/x.md": hashFile(join(dir, "d/x.md")), "d/new.md": hashFile(join(pilot, "d/new.md")) } } } });
  const ctx = hybridContext({ rules: [
    { match: "'briefs-send' 'specs'", respond: (o) => writeArchive(o!.stdoutFile!, pilot, ["d/x.md", "d/new.md"]) },
    { match: "'briefs-versions' 'specs'", stdout: `${hosts}\n` },
  ] });
  assert.equal(await cmdBriefs(ctx, ["pull", dir], { host: "forge-local" }), 0);
  // d now holds what the host holds of it: its version is seen. a.md here is what the host has of a.md: seen too.
  assert.deepEqual(JSON.parse(readFileSync(recordOf("forge-local", "specs"), "utf8")).versions, { "a.md": 2, d: 3 });
  // The host changed d/x.md since: the folder differs from the host's d, the number stays what it was.
  writeFileSync(join(dir, "d", "x.md"), "mine");
  const changed = hybridContext({ rules: [
    { match: "'briefs-send' 'specs'", respond: (o) => writeArchive(o!.stdoutFile!, pilot, ["d/new.md"]) },
    { match: "'briefs-versions' 'specs'", stdout: `${JSON.stringify({ entries: { d: { version: 9, files: { "d/x.md": "0".repeat(64), "d/new.md": hashFile(join(pilot, "d/new.md")) } } } })}\n` },
  ] });
  await cmdBriefs(changed, ["pull", dir], { host: "forge-local" }).catch(() => {});
  assert.equal(JSON.parse(readFileSync(recordOf("forge-local", "specs"), "utf8")).versions.d, 3);
});

// T-41.2. Un faux hôte qui tient `entries` (le contenu `files` de chaque brief, son numéro) : ce que dit briefs-versions,
// et ce que briefs-send rend d'une archive de ces fichiers.
function hostHolding(entries: Record<string, { version: number; files: Record<string, string> }>) {
  const content = folder(`host-${Math.random().toString(36).slice(2)}`, Object.assign({}, ...Object.values(entries).map((e) => e.files)));
  const versions = JSON.stringify({ entries: Object.fromEntries(Object.entries(entries).map(([n, e]) => [n, { version: e.version, files: Object.fromEntries(Object.keys(e.files).map((p) => [p, hashFile(join(content, p))])) }])) });
  return [
    { match: "'briefs-versions' 'specs'", stdout: `${versions}\n` },
    { match: "'briefs-send' 'specs'", respond: (o: ExecOptions | undefined) => writeArchive(o!.stdoutFile!, content, Object.keys(Object.assign({}, ...Object.values(entries).map((e) => e.files)))) },
  ];
}

test("a pull brings back a brief the host changed and this folder did not, removes the file the host dropped from it, and records its version", async () => {
  const dir = folder("specs", { "a.md": "a", "d/x.md": "x", "d/old.md": "old" });
  savedRecord(dir, { "a.md": "a.md", "d/x.md": "d/x.md", "d/old.md": "d/old.md" }, { "a.md": 1, d: 1 });
  const rules = hostHolding({ "a.md": { version: 1, files: { "a.md": "a" } }, d: { version: 2, files: { "d/x.md": "x2", "d/new.md": "new" } }, "c.md": { version: 1, files: { "c.md": "c" } } });
  // The file the host dropped is only removed here after a yes: a no leaves it, and d is then not recorded as seen.
  const kept = hybridContext({ rules, answers: [false] });
  assert.equal(await cmdBriefs(kept, ["pull", dir], { host: "forge-local" }), 0, kept.out_lines.join("\n"));
  assert.equal(readFileSync(join(dir, "d/old.md"), "utf8"), "old");
  assert.equal(JSON.parse(readFileSync(recordOf("forge-local", "specs"), "utf8")).versions.d, 1);
  const ctx = hybridContext({ rules, answers: [true] });
  assert.equal(await cmdBriefs(ctx, ["pull", dir], { host: "forge-local" }), 0, ctx.out_lines.join("\n"));
  assert.equal(readFileSync(join(dir, "d/x.md"), "utf8"), "x2");
  assert.equal(readFileSync(join(dir, "d/new.md"), "utf8"), "new");
  assert.ok(!existsSync(join(dir, "d/old.md")), "the host dropped it, and a yes removed it here");
  assert.equal(readFileSync(join(dir, "c.md"), "utf8"), "c", "a brief never seen is brought back");
  assert.deepEqual(JSON.parse(readFileSync(recordOf("forge-local", "specs"), "utf8")).versions, { "a.md": 1, d: 2, "c.md": 1 });
  // The briefs asked for are named to the host: the one that did not change is not.
  const asked = (c: { calls: string[][] }) => c.calls.map((x) => x.join(" ")).find((x) => x.includes("'briefs-send'"))!;
  assert.ok(asked(kept).includes(`'["c.md","d"]'`), asked(kept));
  assert.ok(asked(ctx).includes(`'["d"]'`), asked(ctx));
});

test("a pull never overwrites a brief changed on both sides: it says so, leaves the file, shows how to see the host's, and exits 1; the others are still brought back", async () => {
  const dir = folder("specs", { "a.md": "a", "b.md": "b" });
  savedRecord(dir, { "a.md": "a.md", "b.md": "b.md" }, { "a.md": 1, "b.md": 1 });
  writeFileSync(join(dir, "a.md"), "mine");
  const rules = hostHolding({ "a.md": { version: 2, files: { "a.md": "theirs" } }, "b.md": { version: 2, files: { "b.md": "b by another" } } });
  const ctx = hybridContext({ rules });
  assert.equal(await cmdBriefs(ctx, ["pull", dir], { host: "forge-local" }), 1);
  assert.equal(readFileSync(join(dir, "a.md"), "utf8"), "mine");
  assert.equal(readFileSync(join(dir, "b.md"), "utf8"), "b by another");
  const said = ctx.out_lines.join("\n");
  assert.match(said, /a\.md: changed here and on the host \(version 1 here, 2 on the host\)/);
  assert.match(said, /forge briefs show specs\/a\.md/);
  // Nothing of a.md is recorded as seen, and its record keeps the hash of what was last synchronised.
  const rec = JSON.parse(readFileSync(recordOf("forge-local", "specs"), "utf8"));
  assert.deepEqual(rec.versions, { "a.md": 1, "b.md": 2 });
  const sent = ctx.calls.findIndex((c) => c.join(" ").includes("'briefs-sent' 'specs'"));
  assert.deepEqual(JSON.parse(ctx.execOptions[sent]!.input!).map((f: { path: string }) => f.path), ["b.md"]);
});

test("where each brief stands: up to date, changed here, changed on the host, on both sides, absent here, no longer on the host; a host without versions tells none of the host's", async () => {
  const dir = folder("specs", { "ok.md": "ok", "here.md": "here", "host.md": "host", "both.md": "both", "gone.md": "gone" });
  savedRecord(dir, { "ok.md": "ok.md", "here.md": "here.md", "host.md": "host.md", "both.md": "both.md", "gone.md": "gone.md" }, { "ok.md": 3, "here.md": 3, "host.md": 3, "both.md": 3, "gone.md": 3 });
  writeFileSync(join(dir, "here.md"), "here2");
  writeFileSync(join(dir, "both.md"), "both2");
  const other = folder("other", { "ok.md": "ok", "here.md": "here", "host.md": "host by another", "both.md": "both by another", "away.md": "away" });
  const h = (p: string) => hashFile(join(other, p));
  const theirs = {
    "ok.md": { version: 3, files: { "ok.md": h("ok.md") } }, "here.md": { version: 3, files: { "here.md": h("here.md") } },
    "host.md": { version: 4, files: { "host.md": h("host.md") } }, "both.md": { version: 4, files: { "both.md": h("both.md") } },
    "away.md": { version: 2, files: { "away.md": h("away.md") } },
  };
  const here = ["both.md", "gone.md", "here.md", "host.md", "ok.md"];
  const record = readRecord(dir, "forge-local", "specs");
  const states = (t: typeof theirs | null) => Object.fromEntries(standings(dir, here, record, t).map((s) => [s.name, s.state]));
  assert.deepEqual(states(theirs), {
    "away.md": "absent-here", "both.md": "changed-both", "gone.md": "removed-on-host", "here.md": "changed-here", "host.md": "changed-on-host", "ok.md": "up-to-date",
  });
  const one = standings(dir, here, record, theirs).find((s) => s.name === "both.md")!;
  assert.equal(versionsText(one), "version 3 here, 4 on the host");
  // A host that gives no version: what changed here is still told; nothing of the host's is guessed.
  assert.equal(states(null)["here.md"], "changed-here");
  assert.equal(states(null)["host.md"], "up-to-date", "nothing of the host is known: a brief unchanged here is as recorded");
});

test("push --force names the briefs it replaces and the tickets that come from them, asks, and a no sends nothing; a yes sends them as seen at the host's version, with force", async () => {
  const dir = folder("specs", { "a.md": "a", "b.md": "b" });
  savedRecord(dir, { "a.md": "a.md", "b.md": "b.md" }, { "a.md": 1, "b.md": 1 });
  writeFileSync(join(dir, "a.md"), "mine");
  const rules = [
    ...hostHolding({ "a.md": { version: 3, files: { "a.md": "theirs" } }, "b.md": { version: 1, files: { "b.md": "b" } } }),
    rpcAnswers("tickets.list", { tickets: [{ id: "T-7", title: "t", status: "dev", priority: 2, waiting: 0, held: false, lastQa: null, prs: [], subtasks: { ready: 0, inDev: 1, done: 0, cancelled: 0 }, briefs: ["specs/a.md"] }], problems: [] }),
    { match: "'briefs-push' 'specs'", stdout: JSON.stringify({ added: [], changed: ["a.md"], removed: [], entries: { "a.md": { version: 4, outcome: "pushed" } } }) },
  ];
  const no = hybridContext({ rules, answers: [false] });
  assert.equal(await cmdBriefs(no, ["push", dir], { host: "forge-local", force: true }), 1);
  assert.ok(!no.calls.some((c) => c.join(" ").includes("'briefs-push'")), "a no sends nothing");
  assert.match(no.out_lines.join("\n"), /a\.md {2}version 1 here, 3 on the host {2}tickets: T-7 \(dev\)/);
  assert.equal(JSON.parse(readFileSync(recordOf("forge-local", "specs"), "utf8")).versions["a.md"], 1);
  const yes = hybridContext({ rules, answers: [true] });
  assert.equal(await cmdBriefs(yes, ["push", dir], { host: "forge-local", force: true }), 0, yes.out_lines.join("\n"));
  const call = yes.calls.find((c) => c.join(" ").includes("'briefs-push'"))!.join(" ");
  assert.ok(call.includes(`'{"a.md":3}' 'force'`), call);
  assert.equal(JSON.parse(readFileSync(recordOf("forge-local", "specs"), "utf8")).versions["a.md"], 4);
  // With nothing to replace, --force asks nothing and sends no force word.
  writeFileSync(join(dir, "b.md"), "b2");
  const calm = hybridContext({ rules: [...hostHolding({ "a.md": { version: 4, files: { "a.md": "mine" } }, "b.md": { version: 1, files: { "b.md": "b" } } }), { match: "'briefs-push' 'specs'", stdout: RECEIVED }], answers: [] });
  assert.equal(await cmdBriefs(calm, ["push", dir], { host: "forge-local", force: true }), 0, calm.out_lines.join("\n"));
  assert.ok(!calm.calls.find((c) => c.join(" ").includes("'briefs-push'"))!.join(" ").includes("'force'"));
});

// T-53.1, raison 3 : l'hôte tient un fichier du Pilote jamais tiré, dans un brief à la version que ce poste a vue
// (rien à remplacer d'après les numéros) et changé ici : --force est la sortie, après un oui ; sans --force, le refus la nomme.
test("a brief changed here, at the version seen, with a file the Pilot wrote and nobody pulled: --force asks, then sends with force; a no sends nothing; without --force the refusal names the way out", async () => {
  const dir = folder("specs", { "a.md": "a" });
  savedRecord(dir, { "a.md": "a.md" }, { "a.md": 0 });
  writeFileSync(join(dir, "a.md"), "mine");
  const refusal = "Error: the deposit is refused: a.md was written by the Pilot and never pulled: forge briefs pull first";
  const rules = [
    ...hostHolding({ "a.md": { version: 0, files: { "a.md": "theirs" } } }),
    { match: `'{"a.md":0}' 'force'`, stdout: JSON.stringify({ added: [], changed: ["a.md"], removed: [], entries: { "a.md": { version: 1, outcome: "pushed" } } }) },
    { match: "'briefs-push' 'specs'", code: 1, stderr: refusal },
  ];
  const plain = hybridContext({ rules, answers: [] });
  await assert.rejects(cmdBriefs(plain, ["push", dir], { host: "forge-local" }), /push --brief <brief> --force/);
  const no = hybridContext({ rules, answers: [false] });
  assert.equal(await cmdBriefs(no, ["push", dir], { host: "forge-local", force: true }), 1);
  assert.ok(!no.calls.some((c) => c.join(" ").includes("'force'")), "a no sends no force");
  assert.equal(JSON.parse(readFileSync(recordOf("forge-local", "specs"), "utf8")).versions["a.md"], 0);
  const yes = hybridContext({ rules, answers: [true] });
  assert.equal(await cmdBriefs(yes, ["push", dir], { host: "forge-local", force: true }), 0, yes.out_lines.join("\n"));
  assert.equal(yes.calls.filter((c) => c.join(" ").includes("'briefs-push'")).length, 2);
  assert.equal(JSON.parse(readFileSync(recordOf("forge-local", "specs"), "utf8")).versions["a.md"], 1);
});

test("--force only goes with push", async () => {
  await assert.rejects(cmdBriefs(hybridContext(), ["pull", folder("specs", { "a.md": "a" })], { host: "forge-local", force: true }), /--force only goes with push/);
});

// Raison 1 : ce que l'hôte dit d'un brief finit dans le relevé et décide de ce qu'un pull retire ici ; un nom ou un chemin
// qui n'est pas celui d'un brief (ou qui sort de lui) fait lire l'hôte comme un hôte sans versions.
test("a host answer of versions with a name or a path that is not the brief's is read as no versions at all", async () => {
  const answer = (entries: unknown) => hybridContext({ rules: [{ match: "'briefs-versions' 'specs'", stdout: `${JSON.stringify({ entries })}\n` }] });
  const ok = { "a.md": { version: 1, files: { "a.md": "h" } } };
  assert.notEqual(await hostBriefs(answer(ok), host, "specs"), null);
  for (const bad of [
    { "../a.md": { version: 1, files: {} } }, { "d/e": { version: 1, files: {} } }, { ".forge": { version: 1, files: {} } },
    { d: { version: 1, files: { "e/x.md": "h" } } }, { d: { version: 1, files: { "d/../x.md": "h" } } }, { d: { version: -1, files: {} } }, { d: { version: 1.5, files: {} } },
  ]) assert.equal(await hostBriefs(answer(bad), host, "specs"), null, JSON.stringify(bad));
});
