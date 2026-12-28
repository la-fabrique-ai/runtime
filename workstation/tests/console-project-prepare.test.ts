// T-205.2: the project's preparation as the Project page reads it (`prepare.state`): the version the host keeps, on how many of the present executors it was played, how far
// a rebuild is, and whether the `.runtime/prepare/` folder of the clone on this machine is that version. A reading (no write, no `git`): the clone's path is the one `hosts.json` holds.
// A boundary (rule 1) for the names and the dates the host gives, and for the folder of the clone (an agent's code: no link, no file out of the folder's rules).
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareFingerprint } from "../../shared/src/workstation-api/prepare-script.ts";
import { runtime } from "./console-fixture.ts";
import { createHash } from "node:crypto";

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const SCRIPT = "#!/bin/sh\necho hi\n";
const FP = prepareFingerprint([{ path: "prepare.sh", hash: hash(SCRIPT) }]);
const OTHER = "f".repeat(64);
const hello = (capabilities: string[]) => ({ protocol: 1, commit: "a".repeat(40), verbs: [], capabilities });
const member = (name: string, more: object = {}) => ({ name, kind: "executor", present: true, mission: null, session: "idle", ...more });
const prepared = (fingerprint: string | null, state = "prepared") => ({ state, fingerprint, at: "2026-12-26T11:00:00.000Z", seconds: 30 });

/** A host that keeps a script, and a team of executors. */
function host(t: import("node:test").TestContext, members: object[], script: { fingerprint: string; files: unknown[] } | null = { fingerprint: FP, files: [{}] }) {
  const r = runtime(t);
  r.put("hello", hello(["project.prepare"]));
  writeFileSync(r.path("forge-project.json"), JSON.stringify({ stdout: JSON.stringify({ script }) }));
  r.put("status", { members: [{ name: "agent-control", kind: "control", present: true, mission: null, session: "idle" }, ...members], problems: null, tickets: null });
  return r;
}
/** hosts.json of the test, with the clones of this machine. */
function clones(r: ReturnType<typeof runtime>, value: Record<string, string> | undefined): void {
  const path = r.path("config", "agent-forge", "hosts.json");
  const [first] = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, JSON.stringify([{ ...first, ...(value ? { clones: value } : {}) }]));
}
function clone(r: ReturnType<typeof runtime>, files: Record<string, string>): string {
  const dir = r.path("clone");
  for (const [path, text] of Object.entries(files)) { mkdirSync(join(dir, path, ".."), { recursive: true }); writeFileSync(join(dir, path), text); }
  return dir;
}

test("the version the host keeps, and on how many of the present executors it was played: the same version only, a failed or redo one apart, an absent one not counted", async (t) => {
  const r = host(t, [
    member("e1", { prepare: prepared(FP) }), member("e2", { prepare: prepared(OTHER) }), member("e3", { prepare: prepared(FP, "failed") }),
    member("e4", { prepare: prepared(FP, "redo") }), member("e5"), member("e6", { present: false, prepare: prepared(FP) }),
  ]);
  const { data } = await r.action("prepare.state", {});
  assert.deepEqual([data.supported, data.script, data.executors.present, data.executors.played, data.executors.failed, data.executors.redo],
    [true, { fingerprint: FP, files: 1 }, 5, 1, 1, 1]);
});

test("a rebuild is told as the host says it: the executor, where it is, since when; a queued one says what it waits behind", async (t) => {
  const r = host(t, [
    member("e1", { session: "unknown", rebuild: { state: "rebuilding", step: "packages", since: "2026-12-26T11:00:00.000Z" } }),
    member("e2", { rebuild: { state: "queued", behind: "e1", since: null } }), member("e3", { rebuild: { state: "rebuilding", step: "<b>", since: 5 } }),
  ]);
  const { data } = await r.action("prepare.state", {});
  assert.deepEqual(data.executors.rebuilding, [
    { executor: "e1", state: "rebuilding", step: "packages", since: "2026-12-26T11:00:00.000Z" },
    { executor: "e2", state: "queued", behind: "e1", since: null },
    { executor: "e3", state: "rebuilding", step: null, since: null },
  ]);
});

test("a host without a script, without the capability, or whose team cannot be read says so, and invents no count", async (t) => {
  const none = host(t, [member("e1")], null);
  assert.deepEqual((await none.action("prepare.state", {})).data, { host: "forge-dev", supported: true, script: null, executors: { present: 1, played: 0, failed: 0, redo: 0, rebuilding: [] }, local: { state: "no-clone" } });
  const old = runtime(t);
  old.put("hello", hello([]));
  assert.deepEqual((await old.action("prepare.state", {})).data, { host: "forge-dev", supported: false, script: null, local: { state: "no-clone" } });
  const lost = host(t, [member("e1")]);
  lost.put("status", { v: 1, ok: false, error: { code: "refused", message: "no team" } });
  assert.equal((await lost.action("prepare.state", {})).data.executors, undefined);
});

test("the folder of the clone on this machine is compared with the host's version: the same, a different one, none in the clone, no clone registered, a folder that cannot be read", async (t) => {
  const r = host(t, [member("e1", { prepare: prepared(FP) })]);
  assert.deepEqual((await r.action("prepare.state", {})).data.local, { state: "no-clone" });
  const dir = clone(r, { "README.md": "x" });
  clones(r, { web: dir });
  assert.deepEqual((await r.action("prepare.state", {})).data.local, { state: "no-folder" });
  clone(r, { ".runtime/prepare/prepare.sh": SCRIPT });
  assert.deepEqual((await r.action("prepare.state", {})).data.local, { state: "read", repository: "web", fingerprint: FP, same: true });
  clone(r, { ".runtime/prepare/prepare.sh": `${SCRIPT}# edited\n` });
  const changed = (await r.action("prepare.state", {})).data.local;
  assert.deepEqual([changed.state, changed.same, changed.fingerprint === FP], ["read", false, false]);
  clone(r, { ".runtime/prepare/notes/readme.md": "no entry file at the root" });
  writeFileSync(join(dir, ".runtime/prepare/prepare.sh"), SCRIPT);
  symlinkSync("/etc/passwd", join(dir, ".runtime/prepare/link"));
  assert.deepEqual((await r.action("prepare.state", {})).data.local, { state: "unreadable", repository: "web" }, "a link in the folder is never followed");
});

test("a host with no script: the folder of the clone is said (its version) but never `same`", async (t) => {
  const r = host(t, [], null);
  clones(r, { web: clone(r, { ".runtime/prepare/prepare.sh": SCRIPT }) });
  assert.deepEqual((await r.action("prepare.state", {})).data.local, { state: "read", repository: "web", fingerprint: FP });
});

test("the clone's path is read from hosts.json and nothing is written: hosts.json and the clone are as they were, and the engine ran no `git`", async (t) => {
  const r = host(t, [member("e1")]);
  const dir = clone(r, { ".runtime/prepare/prepare.sh": SCRIPT });
  clones(r, { web: dir, api: r.path("missing") });
  const before = readFileSync(r.path("config", "agent-forge", "hosts.json"), "utf8");
  const { data } = await r.action("prepare.state", {});
  assert.equal(data.local.repository, "web", "a registered clone that is gone is passed over");
  assert.equal(readFileSync(r.path("config", "agent-forge", "hosts.json"), "utf8"), before);
  assert.equal(r.forgeCalls().filter((a) => a[0] !== "project").length, 0);
});

test("a name and a date of the host come out cleaned and bounded", async (t) => {
  const r = host(t, [member(`e\u001b[2J\u202E${"x".repeat(500)}`, { rebuild: { state: "queued", behind: `b\u001b]0;x\u0007`, since: `2026\u202E${"9".repeat(200)}` } })]);
  const { rebuilding } = (await r.action("prepare.state", {})).data.executors;
  const [one] = rebuilding;
  // eslint-disable-next-line no-control-regex
  assert.ok(!/[\u0000-\u001f\u007f-\u009f\u202e]/.test(JSON.stringify([one.executor, one.behind, one.since]).replace(/\\u[0-9a-f]{4}/g, "")), JSON.stringify(one));
  assert.ok(one.executor.length <= 80 && one.since.length <= 40);
});
