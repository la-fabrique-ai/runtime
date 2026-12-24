// T-148 : `forge ticket <id>` montre le relevé entier de la QA (chaque ligne avec son commit et sa marque, et ce qui est à revérifier) ;
// un hôte d'avant, qui ne le donne pas, se lit comme avant, et un relevé illisible est refusé.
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
  tmp = mkdtempSync(join(tmpdir(), "forge-ticket-record-"));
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
const sha = (c: string) => c.repeat(40);
const record = {
  lines: [
    { text: "read docs/x.md", result: "pass", commit: sha("a"), covers: ["docs/"], by: "qa", unchangedSince: true },
    { text: "pnpm test", result: "pass", commit: sha("b"), covers: "repo", by: "qa", unchangedSince: false },
  ],
  toReverify: [{ text: "read src/a.ts", commit: sha("a"), why: "changed" }],
};

test("the whole record is shown, each line with its commit and its mark, and what is to re-verify apart", async () => {
  const out = await show({ record });
  assert.match(out, /What the QA verified:/);
  assert.match(out, /aaaaaaaaaaaa, verified on an earlier commit, unchanged since.*read docs/);
  assert.match(out, /bbbbbbbbbbbb; covers the whole repository\): pnpm test/);
  assert.doesNotMatch(out.split("To re-verify, not redone:")[0]!.split("pnpm test")[1] ?? "", /unchanged since/);
  assert.match(out, /To re-verify, not redone:\n.*read src\/a\.ts/);
});

test("an older host gives no record and a null record shows nothing: the ticket reads as before", async () => {
  for (const extra of [{}, { record: null }]) assert.doesNotMatch(await show(extra), /What the QA verified/);
});

test("an unreadable record is refused, never half shown", async () => {
  const ctx = fakeContext({ rules: [{ match: RPC, input: `"verb":"ticket.read"`, stdout: `${JSON.stringify({ v: 1, ok: true, data: whole({ record: { lines: [{ text: 1 }], toReverify: [] } }) })}\n` }] });
  await assert.rejects(cmdTicket(ctx, "T-3", { host: "forge-local" }));
});
