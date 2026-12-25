// T-173 : `forge ticket <id>` met en tête ce que reproche le dernier tour d'un ticket retenu, texte d'agent nettoyé ; un hôte d'avant,
// qui ne rend pas le champ, se lit comme avant, et un champ illisible est refusé.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdTicket } from "../src/commands/ticket/show.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { RPC } from "../../tests/lib/fake-rpc.ts";

let tmp: string;
let saved: string | undefined;
beforeEach(() => {
  saved = process.env.FORGE_HOME;
  tmp = mkdtempSync(join(tmpdir(), "forge-ticket-last-round-"));
  process.env.FORGE_HOME = tmp;
  saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu", adminKey: "/keys/admin", exposure: "public", done: [] } as LaptopHost);
});
afterEach(() => {
  if (saved === undefined) delete process.env.FORGE_HOME; else process.env.FORGE_HOME = saved;
  rmSync(tmp, { recursive: true, force: true });
});

const whole = (extra: Record<string, unknown>) => ({
  ticket: { id: "T-3", title: "Cart", description: "The text drawn from the plan.", status: "human-review", priority: 2, repositories: [{ name: "web", base: "main" }] },
  held: false, lastQa: "ok", briefs: [], subtasks: [], requests: [], comments: [], mission: { spec: null, answers: null, split: null }, actions: [], ...extra,
});
const show = async (extra: Record<string, unknown>): Promise<string> => {
  const ctx = fakeContext({ rules: [{ match: RPC, input: `"verb":"ticket.read"`, stdout: `${JSON.stringify({ v: 1, ok: true, data: whole(extra) })}\n` }] });
  assert.equal(await cmdTicket(ctx, "T-3", { host: "forge-local" }), 0);
  return ctx.out_lines.join("\n");
};
const round = {
  last: { event: 3, commit: "c".repeat(40), omitted: 0, defects: [{ subtask: "T-3.1", text: "an old label\u001b[2J" }] },
  earlier: [{ event: 1, commit: null, omitted: 0, defects: [{ subtask: "T-3.1", text: "a stale test", fixDelivered: ["T-3.2"] }] }],
};

test("the last round comes first, the earlier ones apart, and an agent's control characters never reach the terminal", async () => {
  const out = await show({ lastRound: round });
  assert.equal(out.includes("\u001b"), false);
  assert.ok(out.indexOf("an old label") < out.indexOf("a stale test"));
  assert.match(out, /T-3\.2/);
});

test("a held ticket prints the last round before its stored review report and the other lines", async () => {
  const out = await show({ lastRound: round, heldCause: "three-refusals", reviewReport: { id: "r1", at: "2026-01-01", text: "REPORT-BODY" } });
  assert.ok(out.indexOf("an old label") < out.indexOf("REPORT-BODY"));
  assert.ok(out.indexOf("an old label") < out.indexOf("held after"));
});

test("an older host gives no field and null shows nothing: the ticket reads as before", async () => {
  for (const extra of [{}, { lastRound: null }]) assert.doesNotMatch(await show(extra), /old label/);
});

test("an unreadable field is refused, never half shown", async () => {
  const ctx = fakeContext({ rules: [{ match: RPC, input: `"verb":"ticket.read"`, stdout: `${JSON.stringify({ v: 1, ok: true, data: whole({ lastRound: { last: { event: "x" }, earlier: [] } }) })}\n` }] });
  await assert.rejects(cmdTicket(ctx, "T-3", { host: "forge-local" }));
});
