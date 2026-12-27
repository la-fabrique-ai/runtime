// T-196, the engine action `briefs.local` (rule 1, the boundary; rule 3, where an entry stands): the briefs folder of this machine is the one of hosts.json, never a path
// given; a link is neither followed nor hashed; a folder missing or replaced by a link is a named answer; hostile names and titles leave cleaned; a push of one brief takes
// no path and refuses a name that leaves the root. Real folders, real answers of a host stand-in.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { runtime } from "./console-fixture.ts";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const HELLO = { protocol: 1, commit: "a".repeat(40), verbs: ["briefs.versions", "briefs.remove", "briefs.sent"], capabilities: ["briefs.protocol"] };

function setup(t: TestContext, briefs: "none" | "folder" = "folder") {
  const r = runtime(t);
  const folder = r.path("briefs");
  mkdirSync(folder);
  const hosts = [{ name: "forge-dev", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [], ...(briefs === "folder" ? { briefs: { folder, set: "notes" } } : {}) }];
  writeFileSync(r.path("config", "agent-forge", "hosts.json"), JSON.stringify(hosts));
  r.put("hello", HELLO);
  r.put("tickets.list", { tickets: [{ id: "T-4", title: "Export", status: "dev", problems: [], briefs: ["notes/mod.md"] }, { id: "T-5", title: "Done one", status: "done", problems: [], briefs: ["notes/mod.md"] }], problems: [] });
  return { r, folder };
}
const entry = (files: Record<string, string>, version = 1) => ({ version, files: Object.fromEntries(Object.entries(files).map(([p, text]) => [p, sha(text)])) });
const record = (r: ReturnType<typeof runtime>, files: Record<string, string>, versions: Record<string, number>) => {
  const dir = r.path(".local", "share", "agent-forge", "briefs", "forge-dev");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "notes.json"), JSON.stringify({ set: "notes", host: "forge-dev", files: Object.fromEntries(Object.entries(files).map(([p, text]) => [p, sha(text)])), versions }));
};

test("new, modified, up to date and behind: each entry stands where the command's own rule puts it, and the retained tickets are the unfinished ones", async (t) => {
  const { r, folder } = setup(t);
  writeFileSync(join(folder, "new.md"), "# New one\n");
  writeFileSync(join(folder, "mod.md"), "# Changed here\n");
  writeFileSync(join(folder, "cur.md"), "same");
  writeFileSync(join(folder, "late.md"), "mine");
  mkdirSync(join(folder, "dir"));
  writeFileSync(join(folder, "dir", "brief.md"), "# Folder title\n");
  writeFileSync(join(folder, "dir", "annex.txt"), "x");
  record(r, { "mod.md": "# Old\n", "cur.md": "same", "late.md": "mine", "dir/brief.md": "# Folder title\n", "dir/annex.txt": "x" }, { "mod.md": 2, "cur.md": 1, "late.md": 1, dir: 1 });
  r.put("briefs.versions", { entries: { "mod.md": entry({ "mod.md": "# Old\n" }, 2), "cur.md": entry({ "cur.md": "same" }), "late.md": entry({ "late.md": "theirs" }, 2), dir: entry({ "dir/brief.md": "# Folder title\n", "dir/annex.txt": "x" }) } });
  const answer = (await r.action("briefs.local", {})).data;
  assert.equal(answer.status, "ok");
  const by = Object.fromEntries(answer.entries.map((e: any) => [e.name, e]));
  assert.deepEqual([by["new.md"].state, by["mod.md"].state, by["late.md"].state], ["new", "modified", "behind"]);
  assert.equal(by["late.md"].why, "host-newer");
  assert.equal(answer.current, 2);
  assert.equal(by["new.md"].title, "New one");
  assert.deepEqual(by["mod.md"].retains.map((x: any) => x.key), ["T-4"]);
  assert.equal(by["new.md"].retains, undefined);
});

test("a second machine with no record: a brief both sides hold with different texts is behind; the same text is up to date", async (t) => {
  const { r, folder } = setup(t);
  writeFileSync(join(folder, "a.md"), "mine");
  writeFileSync(join(folder, "b.md"), "same");
  r.put("briefs.versions", { entries: { "a.md": entry({ "a.md": "theirs" }, 3), "b.md": entry({ "b.md": "same" }, 3) } });
  const answer = (await r.action("briefs.local", {})).data;
  assert.deepEqual(answer.entries.map((e: any) => [e.name, e.state, e.why]), [["a.md", "behind", "no-record"]]);
  assert.equal(answer.current, 1);
});

test("a link is neither followed nor hashed, and the file it points to is never read", async (t) => {
  const { r, folder } = setup(t);
  const outside = r.path("outside");
  mkdirSync(outside);
  writeFileSync(join(outside, "secret.md"), "# Secret title\n");
  mkdirSync(join(outside, "d"));
  writeFileSync(join(outside, "d", "brief.md"), "# Inside a linked folder\n");
  symlinkSync(join(outside, "secret.md"), join(folder, "evil.md"));
  symlinkSync(join(outside, "d"), join(folder, "linked"));
  mkdirSync(join(folder, "real"));
  writeFileSync(join(folder, "real", "brief.md"), "# Real\n");
  symlinkSync(join(outside, "secret.md"), join(folder, "real", "brief2.md"));
  // The host holds the secret's very hash for the link: were it hashed, the link would read « up to date ».
  r.put("briefs.versions", { entries: { "evil.md": entry({ "evil.md": "# Secret title\n" }) } });
  const answer = (await r.action("briefs.local", {})).data;
  const by = Object.fromEntries(answer.entries.map((e: any) => [e.name, e]));
  assert.equal(by["evil.md"].problem, "not-a-file");
  assert.equal(by["evil.md"].title, "evil.md");
  assert.equal(by["evil.md"].state, "behind");
  assert.equal(by.linked.problem, "not-a-file");
  assert.equal(by.linked.files, 0);
  assert.equal(by.real.problem, "not-a-file");
  assert.equal(by.real.files, 1);
  assert.equal(JSON.stringify(answer).includes("Secret"), false);
  assert.equal(JSON.stringify(answer).includes("linked folder"), false);
});

test("no folder set, a folder that is missing and a link in its place are named answers, never errors", async (t) => {
  const none = setup(t, "none");
  const a = await none.r.action("briefs.local", {});
  assert.deepEqual([a.data.status, a.error], ["no-folder", undefined]);
  const missing = setup(t);
  writeFileSync(missing.r.path("config", "agent-forge", "hosts.json"), JSON.stringify([{ name: "forge-dev", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [], briefs: { folder: missing.r.path("gone"), set: "notes" } }]));
  assert.deepEqual([(await missing.r.action("briefs.local", {})).data.status, (await missing.r.action("briefs.local", {})).data.why], ["folder-missing", "absent"]);
  const linked = setup(t);
  const real = linked.r.path("real-folder");
  mkdirSync(real);
  writeFileSync(join(real, "x.md"), "x");
  symlinkSync(real, linked.r.path("as-link"));
  writeFileSync(linked.r.path("config", "agent-forge", "hosts.json"), JSON.stringify([{ name: "forge-dev", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [], briefs: { folder: linked.r.path("as-link"), set: "notes" } }]));
  const b = (await linked.r.action("briefs.local", {})).data;
  assert.deepEqual([b.status, b.why], ["folder-missing", "link"]);
});

test("a host that cannot compare is a named answer; a folder past the bounds says which, and nothing is hashed", async (t) => {
  const old = setup(t);
  old.r.put("hello", { ...HELLO, capabilities: [] });
  writeFileSync(join(old.folder, "a.md"), "a");
  assert.equal((await old.r.action("briefs.local", {})).data.status, "host-outdated");
  const big = setup(t);
  for (let i = 0; i < 5001; i++) writeFileSync(join(big.folder, `f${i}.md`), "");
  const a = (await big.r.action("briefs.local", {})).data;
  assert.deepEqual([a.status, a.bound, a.limit], ["too-big", "files", 5000]);
  assert.equal(big.r.calls().filter((c) => c.verb === "briefs.versions").length, 0);
});

test("the action takes no path: a folder in the request changes nothing; names and titles leave cleaned", async (t) => {
  const { r, folder } = setup(t);
  mkdirSync(join(folder, "evil\u202e\u001b[31m dir"));
  writeFileSync(join(folder, "evil\u202e\u001b[31m dir", "brief.md"), "# x\n");
  mkdirSync(join(folder, "ok"));
  writeFileSync(join(folder, "ok", "brief.md"), "# \u202eTi\u200btle\u001b[2J <b>bold</b>\n");
  r.put("briefs.versions", { entries: {} });
  const answer = (await r.action("briefs.local", { folder: "/etc", path: "/etc/passwd" })).data;
  assert.deepEqual(answer.entries.map((e: any) => e.name).sort(), ["evil[31m dir", "ok"]);
  const hostile = answer.entries.find((e: any) => e.name !== "ok");
  assert.equal(hostile.problem, "name");
  assert.equal(answer.entries.find((e: any) => e.name === "ok").title, "Title[2J <b>bold</b>");
  assert.equal(/[\u202e\u200b\u001b]/.test(JSON.stringify(answer)), false);
});

test("briefs.push with brief: no folder or set from the screen, a name that leaves the root is refused, nothing runs", async (t) => {
  const { r, folder } = setup(t);
  writeFileSync(join(folder, "a.md"), "a");
  for (const brief of ["../a.md", "d/a.md"]) assert.ok((await r.action("briefs.push", { brief })).error, String(brief));
  assert.ok((await r.action("briefs.push", { brief: "a.md", folder })).error);
  assert.ok((await r.action("briefs.push", { brief: "missing.md" })).error);
  assert.deepEqual(r.forgeCalls(), []);
  const ok = await r.action("briefs.push", { brief: "a.md" });
  assert.deepEqual([ok.data.brief, ok.data.set], ["a.md", "notes"]);
  assert.deepEqual(r.forgeCalls(), [["briefs", "push", "--brief", "a.md", "--host", "forge-dev"]]);
});

test("a push's result: refused with its reason, stale named, an unknown outcome settled by reading the versions back", async (t) => {
  const { r, folder } = setup(t);
  writeFileSync(join(folder, "a.md"), "text");
  r.put("push-error", { message: "brief_push_refused: forge-dev refused the push: a.md is larger than 25 MiB\u001b[2J" });
  const refused = await r.action("briefs.push", { brief: "a.md" });
  assert.ok(refused.error.message.includes("larger than 25 MiB"));
  assert.equal(/\u001b/.test(refused.error.message), false);
  r.put("push-error", { message: "brief_push_refused: a.md is at version 3 on the host; forge briefs pull first" });
  assert.equal((await r.action("briefs.push", { brief: "a.md" })).error.code, "brief_stale");
  r.put("push-error", { message: "connection reset" });
  r.put("briefs.versions", { entries: { "a.md": entry({ "a.md": "other" }, 2) } });
  assert.equal((await r.action("briefs.push", { brief: "a.md" })).error.code, "outcome_unknown");
  r.put("briefs.versions", { entries: { "a.md": entry({ "a.md": "text" }, 2) } });
  assert.equal((await r.action("briefs.push", { brief: "a.md" })).data.brief, "a.md");
});
