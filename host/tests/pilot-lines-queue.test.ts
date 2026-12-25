// T-161.3 : la file des lignes de forge au Pilote (pilot-queue.ts, une seule). Une machine à états (raison 3) : une ligne attend le
// repos et la ligne de demande en cours, une à la fois, la garde de 60 s entre deux ; une logique dont plusieurs appelants dépendent
// (raison 7) : bornée, dédoublonnée. Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { useHome } from "../../tests/lib/control-fixture.ts";
import { parseConfig } from "../src/services/config/config.ts";
import { Journal } from "../src/container-api/journal.ts";
import { handleMission } from "../src/container-api/missions.ts";
import {
  NOTICE_MAX_CHARS, NOTICES_MAX, noteTold, queueLine, queueNotice, queuedNotices, takeQueued,
} from "../src/services/sessions/pilot-queue.ts";

useHome();
const cfg = parseConfig("/c.json", { project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 } } });
const control = { name: "agent-control", kind: "control", index: null } as const;
const session = (status: string) => `{"argv":["/usr/local/bin/forge-agent"],"state":"live","address":"t7","pid":21,"status":{"state":"${status}"}}`;
const GONE = '{"state":"finished","exit_code":0}';
const drain = JSON.stringify({ op: "tell", to: "pilot", what: "pilot-request", ticket: null, subtasks: [], type: false, minRestMs: 0, drain: true });

async function pass(raw: string, at: Date, req = drain) {
  const root = mkdtempSync(join(tmpdir(), "forge-pl-"));
  const sent: string[] = [];
  const reply = await handleMission({
    ctx: fakeContext({ rules: [{ match: "-- hc get agent", stdout: raw }] }), cfg, journal: Journal.open(join(root, "journal.jsonl")), secrets: [], now: () => at,
    // Le vrai envoi note l'instant de la ligne (la garde de 60 s) : le faux de même.
    tellPilot: async (_c, line) => { sent.push(line); noteTold(at.getTime()); return "told"; }, startPilot: async () => { sent.push("started"); },
  }, control, req);
  return { reply: reply as unknown as Record<string, unknown>, sent };
}
const T0 = new Date("2026-12-24T10:00:00Z");
const later = (s: number) => new Date(T0.getTime() + s * 1000);

test("a line waits for rest: not typed while the session works, is blocked or is absent (and an absent one is not started)", async () => {
  queueLine("[forge] T-1: a");
  for (const raw of [session("working"), session("blocked"), GONE]) {
    const { sent, reply } = await pass(raw, T0);
    assert.deepEqual([sent, reply.told], [[], false], raw);
  }
  assert.deepEqual(queuedNotices(), ["[forge] T-1: a"]);
});

test("at rest the first line is typed once and leaves the queue; the next one waits for the 60 s guard, one line per pass", async () => {
  queueLine("[forge] T-1: a");
  queueLine("[forge] T-2: b");
  const first = await pass(session("idle"), T0);
  assert.deepEqual([first.sent, first.reply.told], [["[forge] T-1: a"], true]);
  assert.deepEqual(queuedNotices(), ["[forge] T-2: b"]);
  const within = await pass(session("idle"), later(30));
  assert.deepEqual([within.sent, within.reply.settling], [[], true]);
  const after = await pass(session("done"), later(61));
  assert.deepEqual(after.sent, ["[forge] T-2: b"]);
  assert.deepEqual(queuedNotices(), []);
});

test("a pass without a line to type reads nothing of the session", async () => {
  const root = mkdtempSync(join(tmpdir(), "forge-pl-"));
  const ctx = fakeContext({ rules: [{ match: "-- hc get agent", stdout: session("idle") }] });
  await handleMission({ ctx, cfg, journal: Journal.open(join(root, "journal.jsonl")), secrets: [], now: () => T0 }, control, drain);
  assert.deepEqual(ctx.calls.filter((c) => c.join(" ").includes(" hc ")), []);
});

test("a request line is never queued behind a notice: a pass with a ticket types the request, a notice waits", async () => {
  queueLine("[forge] T-1: a");
  const req = JSON.stringify({ op: "tell", to: "pilot", what: "pilot-request", ticket: "T-9", subtasks: [], type: true, minRestMs: 0 });
  const { sent } = await pass(session("idle"), T0, req);
  assert.deepEqual(sent, ["[forge] T-9: the human acted; read it with forge-team inbox T-9"]);
  assert.deepEqual(queuedNotices(), ["[forge] T-1: a"]);
});

test("the queue of lines is bounded and does not keep the same line twice", () => {
  assert.equal(queueLine("[forge] T-1: a"), "queued");
  assert.equal(queueLine("[forge] T-1: a"), "already");
  assert.deepEqual(queuedNotices(), ["[forge] T-1: a"]);
  for (let n = 2; n <= NOTICES_MAX + 5; n++) queueLine(`[forge] T-${n}: x`);
  const kept = queuedNotices();
  assert.equal(kept.length, NOTICES_MAX);
  assert.equal(kept.at(-1), `[forge] T-${NOTICES_MAX + 5}: x`, "the newest is kept");
  assert.ok(!kept.includes("[forge] T-1: a"), "the oldest gives way");
  assert.equal(queueLine("x".repeat(NOTICE_MAX_CHARS + 1)), "refused");
  assert.equal(queueLine("two\nlines"), "refused");
});

test("the same file keeps the lines held during a restart apart from the notices", () => {
  queueNotice("a human message held for the new session");
  queueLine("[forge] T-1: a");
  assert.deepEqual(takeQueued(), ["a human message held for the new session"]);
  assert.deepEqual(queuedNotices(), ["[forge] T-1: a"]);
  assert.deepEqual(takeQueued(), []);
});
