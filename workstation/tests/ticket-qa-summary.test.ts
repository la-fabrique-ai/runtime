// T-147 : `forge ticket <id>` montre le résumé écrit par la QA à la place du texte tiré du plan ; sans résumé de QA (pas de
// dossier, un hôte d'avant, une pièce non donnée) le texte du ticket reste. Le connecteur n'est pas touché : le résumé vient d'une note.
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
  tmp = mkdtempSync(join(tmpdir(), "forge-ticket-summary-"));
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
const dossier = (summary: string | null) => ({ dossier: { deliveryNotes: [], humanTests: [], frameGap: "Nothing.", summary } });

test("a ticket that passed its QA shows the QA's summary, not the text drawn from the plan", async () => {
  const out = await show(dossier("Adds the cart column to web/."));
  assert.match(out, /Adds the cart column to web\//);
  assert.doesNotMatch(out, /drawn from the plan/);
});

test("a ticket without a QA summary shows the old text: no dossier, a host from before, a summary the report did not give", async () => {
  for (const extra of [{ dossier: null }, {}, dossier(null)]) assert.match(await show(extra), /The text drawn from the plan\./);
});
