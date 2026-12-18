// forge briefs remove (#329, raison 4): asked first; a no or no answer reaches nothing on the host, a yes removes the
// set there, then forge's record of what was pushed.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { rpcAnswers } from "../../tests/lib/fake-rpc.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { remove } from "../src/commands/briefs/remove.ts";
import { recordPath } from "../src/services/briefs/local.ts";
import { saveHost } from "../src/services/host/state.ts";

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "forge-briefs-remove-"));
  process.env.FORGE_HOME = tmp;
  delete process.env.XDG_CONFIG_HOME;
  delete process.env.XDG_DATA_HOME;
  saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] });
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  delete process.env.FORGE_HOME;
});

const SETS = rpcAnswers("briefs.list", { sets: [{ set: "notes", files: 2, bytes: 10, modified: "2026-12-01T10:00:00.000Z", pilot: 1 }] });

test("forge briefs remove: a no or no answer sends nothing; a yes removes the set on the host, then the record here", async () => {
  const record = recordPath("forge-local", "notes");
  mkdirSync(dirname(record), { recursive: true });
  writeFileSync(record, "{}");
  for (const answer of [false, null]) {
    const ctx = fakeContext({ rules: [SETS], answers: [answer] });
    assert.equal(await remove(ctx, "notes", {}), 1);
    assert.ok(!ctx.calls.some((c) => c.join(" ").includes("briefs-remove")));
    assert.ok(existsSync(record));
  }
  const ctx = fakeContext({ rules: [SETS, { match: "briefs-remove", stdout: '{"set":"notes","removed":true,"tickets":[]}\n' }], answers: [true] });
  assert.equal(await remove(ctx, "notes", {}), 0);
  assert.ok(ctx.calls.some((c) => c.at(-1) === "'forge-host' 'team' 'briefs-remove' 'notes'"));
  assert.ok(!existsSync(record));
});

test("forge briefs remove: a host refusal keeps the record and fails", async () => {
  const record = recordPath("forge-local", "notes");
  mkdirSync(dirname(record), { recursive: true });
  writeFileSync(record, "{}");
  const ctx = fakeContext({ rules: [SETS, { match: "briefs-remove", code: 1, stderr: "Error: tickets under way come from notes: T-3.\n" }], answers: [true] });
  await assert.rejects(remove(ctx, "notes", {}), /T-3/);
  assert.ok(existsSync(record));
});

// T-41, raison 4 : un brief se retire seul, après un oui qui dit ses tickets ; un non, ou pas de réponse, n'atteint pas l'hôte.
test("forge briefs remove <set>/<brief>: asked first, with the tickets that come from it; a no reaches nothing, a yes removes that brief and keeps the record", async () => {
  const record = recordPath("forge-local", "notes");
  mkdirSync(dirname(record), { recursive: true });
  writeFileSync(record, "{}");
  const rules = [
    { match: "'briefs-versions' 'notes'", stdout: JSON.stringify({ entries: { "a.md": { version: 2, files: { "a.md": "h" } } } }) },
    rpcAnswers("tickets.list", { tickets: [{ id: "T-4", title: "t", status: "done", priority: 2, waiting: 0, held: false, lastQa: null, prs: [], subtasks: { ready: 0, inDev: 0, done: 1, cancelled: 0 }, briefs: ["notes/a.md"] }], problems: [] }),
    { match: "briefs-remove", stdout: '{"set":"notes","brief":"a.md","removed":true,"tickets":["T-4"]}\n' },
  ];
  for (const answer of [false, null]) {
    const ctx = fakeContext({ rules, answers: [answer] });
    assert.equal(await remove(ctx, "notes/a.md", {}), 1);
    assert.ok(!ctx.calls.some((c) => c.join(" ").includes("briefs-remove")), "nothing reaches the host");
  }
  const ctx = fakeContext({ rules, answers: [true] });
  assert.equal(await remove(ctx, "notes/a.md", {}), 0);
  assert.ok(ctx.out_lines.join("\n").includes("T-4 (done)"), ctx.out_lines.join("\n"));
  assert.ok(ctx.calls.some((c) => c.at(-1) === "'forge-host' 'team' 'briefs-remove' 'notes/a.md'"));
  assert.ok(existsSync(record), "the record of the set stays: the other briefs are still there");
  // A brief the host does not hold is said, and nothing is asked.
  const none = fakeContext({ rules: [{ match: "'briefs-versions' 'notes'", stdout: '{"entries":{}}' }], answers: [true] });
  await assert.rejects(remove(none, "notes/b.md", {}), /no brief b\.md in notes/);
});

// T-53.1, raison 4 : ce que l'hôte tient d'un brief et que ce poste n'a pas tiré (le Pilote l'a écrit) est nommé avant le oui ;
// un non ne supprime rien. Le relevé dit ce que ce poste a envoyé ou tiré : un fichier d'un autre contenu n'est pas tiré.
test("forge briefs remove <set>/<brief>: names the files this machine has not pulled before the question; a no removes nothing", async () => {
  const record = recordPath("forge-local", "notes");
  mkdirSync(dirname(record), { recursive: true });
  writeFileSync(record, JSON.stringify({ set: "notes", host: "forge-local", files: { "a/main.md": "h1", "a/old.md": "h2" } }));
  const rules = [
    { match: "'briefs-versions' 'notes'", stdout: JSON.stringify({ entries: { a: { version: 2, files: { "a/main.md": "h1", "a/old.md": "changed", "a/pilot.md": "h3" } } } }) },
    rpcAnswers("tickets.list", { tickets: [], problems: [] }),
    { match: "briefs-remove", stdout: '{"set":"notes","brief":"a","removed":true,"tickets":[]}\n' },
  ];
  const no = fakeContext({ rules, answers: [false] });
  assert.equal(await remove(no, "notes/a", {}), 1);
  const said = no.out_lines.join("\n");
  assert.ok(said.includes("a/pilot.md") && said.includes("a/old.md") && !said.includes("a/main.md"), said);
  assert.ok(!no.calls.some((c) => c.join(" ").includes("briefs-remove")));
  const yes = fakeContext({ rules, answers: [true] });
  assert.equal(await remove(yes, "notes/a", {}), 0);
  assert.ok(yes.calls.some((c) => c.join(" ").includes("briefs-remove")));
});
