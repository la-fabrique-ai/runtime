// T-196, the actions of the briefs the host holds (`briefs.deposited`, `briefs.tickets`, `briefs.file`) and « Voir ce qui change » (`briefs.diff`): rule 1 (hostile titles,
// names and texts leave cleaned) and rule 2 (a host that gives `modified`, one that does not). Real answers of a host stand-in, real folders.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runtime } from "./console-fixture.ts";

const HELLO = { protocol: 1, commit: "a".repeat(40), verbs: ["briefs.versions"], capabilities: ["briefs.protocol"] };
const DIRTY = /[\u202e\u200b\u001b]/;
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

function host(t: Parameters<typeof runtime>[0], file: object) {
  const r = runtime(t);
  r.put("hello", HELLO);
  r.put("briefs.list", { sets: [{ set: "notes", files: 1, bytes: 9, modified: "2026-01-01T00:00:00Z", pilot: 0 }] });
  r.put("tickets.list", { tickets: [{ id: "T-4", title: "Ex\u202eport\u001b[2J", status: "pr-review", problems: [], briefs: ["notes/a.md"], state: "you", stateReason: { code: "merge" }, stage: "pull-request" }], problems: [] });
  r.put("briefs.versions", { entries: { "a.md": { version: 3, files: { "a.md": "f".repeat(64) } } } });
  r.put("brief.read", [{ set: "notes", files: [{ path: "a.md", bytes: 9, text: true, ...file }] }, { path: "notes/a.md", bytes: 9, text: "# \u202eTi\u200btle\u001b[2J\nbody" }]);
  return r;
}

test("a host that gives modified: the brief is dated, titled, versioned and summarised, and every text is cleaned", async (t) => {
  const r = host(t, { modified: 1766800000000 });
  const { data } = await r.action("briefs.deposited", {});
  const [brief] = data.entries;
  assert.deepEqual([brief.key, brief.title, brief.version, brief.modified, brief.summary.category, brief.summary.awaiting], ["notes/a.md", "Title[2J", 3, 1766800000000, "awaits", 1]);
  assert.equal(brief.tickets[0].title, "Export[2J");
  assert.equal(DIRTY.test(JSON.stringify(data)), false);
  assert.equal(data.versions, true);
});

test("a host that gives no modified: the field is absent, never guessed", async (t) => {
  const r = host(t, {});
  const [brief] = (await r.action("briefs.deposited", {})).data.entries;
  assert.equal("modified" in brief, false);
});

test("briefs.tickets gives what the rule of « À vous » reads, cleaned; briefs.file text is cleaned", async (t) => {
  const r = host(t, {});
  const [ticket] = (await r.action("briefs.tickets", {})).data.tickets;
  assert.deepEqual([ticket.ticketState, ticket.ticketStage, ticket.waits, ticket.phase, ticket.problems], ["you", "pull-request", "merge", "pr-review", 0]);
  assert.equal(DIRTY.test(JSON.stringify(ticket)), false);
  r.put("brief.read", { path: "notes/a.md", bytes: 9, text: "a\u202eb\u001b[2Jc\nd" });
  assert.equal((await r.action("briefs.file", { path: "notes/a.md" })).data.text, "ab[2Jc\nd");
});

test("« Voir ce qui change »: the files that differ, this machine's text against the host's current one; a binary file is named, not shown; a brief not modified is refused", async (t) => {
  const r = runtime(t);
  const folder = r.path("briefs");
  mkdirSync(join(folder, "d"), { recursive: true });
  writeFileSync(r.path("config", "agent-forge", "hosts.json"), JSON.stringify([{ name: "forge-dev", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [], briefs: { folder, set: "notes" } }]));
  writeFileSync(join(folder, "d", "brief.md"), "one\ntwo\nthree\n");
  writeFileSync(join(folder, "d", "pic.bin"), Buffer.from([0xff, 0xfe, 0x00]));
  const old = "one\nthree\n";
  const dir = r.path(".local", "share", "agent-forge", "briefs", "forge-dev");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "notes.json"), JSON.stringify({ set: "notes", host: "forge-dev", files: { "d/brief.md": sha(old), "d/pic.bin": sha("x") }, versions: { d: 1 } }));
  r.put("hello", HELLO);
  r.put("tickets.list", { tickets: [], problems: [] });
  r.put("briefs.versions", { entries: { d: { version: 1, files: { "d/brief.md": sha(old), "d/pic.bin": sha("x") } } } });
  r.put("brief.read", [{ path: "notes/d/brief.md", bytes: 10, text: old }, { path: "notes/d/pic.bin", bytes: 1, text: null }]);
  const { data } = await r.action("briefs.diff", { brief: "d" });
  const by = Object.fromEntries(data.files.map((f: any) => [f.path, f]));
  assert.deepEqual([by["d/brief.md"].kind, by["d/brief.md"].added, by["d/brief.md"].removed], ["text", 1, 0]);
  assert.deepEqual(by["d/brief.md"].hunks[0].lines.filter((l: any) => l.op === "+").map((l: any) => l.text), ["two"]);
  assert.equal(by["d/pic.bin"].kind, "binary");
  assert.equal(by["d/pic.bin"].hunks, undefined);
  assert.ok((await r.action("briefs.diff", { brief: "../x" })).error);
});
