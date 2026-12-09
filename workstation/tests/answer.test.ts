// `forge answer <ticket> <n>` sur la machine de l'humain (plan d des briefs, tâche 3).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { PassThrough } from "node:stream";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdAnswer } from "../src/commands/ticket/workflow/answer.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { requests, rpcAnswers } from "../../tests/lib/fake-rpc.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-answer-"));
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

test("forge answer sends the answer on stdin, never in an argv, and says the orchestrator takes it at its next turn", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("request.answer", { ticket: "T-3", already: false, phase: null, wake: false, pilot: null, warnings: [] })], tty: false });
  assert.equal(await cmdAnswer(ctx, "T-3", "2", { host: "forge-local", stdin: async () => "100 per page\n" }), 0);
  // request.answer, the text without its last line break (as forge team answer kept it).
  assert.deepEqual(requests(ctx)[0], { v: 1, verb: "request.answer", params: { id: "T-3", request: 2, text: "100 per page" } });
  assert.ok(!ctx.calls[0]!.join(" ").includes("100 per page"));
  assert.ok(ctx.out_lines.includes("T-3: request 2 answered. The orchestrator takes it at its next turn."), ctx.out_lines.join("\n"));
});

test("an empty answer is refused before any call", async () => {
  const ctx = fakeContext({ tty: false });
  await assert.rejects(cmdAnswer(ctx, "T-3", "2", { host: "forge-local", stdin: async () => " \n\n" }), /the answer is empty/);
  assert.deepEqual(ctx.calls, []);
});

// Au terminal, par un vrai flux (pas un stdin injecté) : la réponse finit par
// une ligne « . », et la confirmation se lit ensuite sur le même flux. Un flux
// terminé (Ctrl-D) envoie ce qui a été tapé sans demander : plus rien à lire.
const WHOLE = {
  ticket: { id: "T-3", title: "Cart", description: "d", status: "dev", priority: 2, repositories: [{ name: "web", base: "main" }] },
  held: false, lastQa: null, briefs: [],
  subtasks: [{ id: "T-3.1", repository: "web", position: 1, rank: 1, status: "ready", kind: "implementation", fixes: null, reason: null, branch: null, pr: null, text: "t" }],
  requests: [{ id: "2", subtask: "T-3.1", text: "Which limit?", recommended: "100", answer: null }],
  comments: [], mission: { spec: null, answers: null, split: null }, actions: [],
};
const terminal = (): PassThrough & { isTTY: boolean } => Object.assign(new PassThrough(), { isTTY: true });
const rules = () => [
  rpcAnswers("ticket.read", WHOLE),
  rpcAnswers("request.answer", { ticket: "T-3", already: false, phase: null, wake: false, pilot: null, warnings: [] }),
];
const sent = (ctx: ReturnType<typeof fakeContext>) => requests(ctx).find((r) => r.verb === "request.answer")?.params.text ?? null;

test("at a terminal, the answer ends with a line holding only a dot, then the confirmation is read from the same stream", async () => {
  const input = terminal();
  const ctx = fakeContext({ rules: rules() });
  // The answer and the confirmation in one chunk, as a fast typist or a paste gives them.
  input.write("100 per page\nthen 50\n.\n1\n");
  assert.equal(await cmdAnswer(ctx, "T-3", "2", { host: "forge-local", input }), 0);
  assert.equal(sent(ctx), "100 per page\nthen 50");
  assert.ok(ctx.out_lines.some((l) => l.includes("end it with a line holding only a dot")), ctx.out_lines.join("\n"));
  assert.ok(ctx.err_lines.some((l) => l.includes("Send this answer to T-3, request 2?")), ctx.err_lines.join("\n"));
  const no = terminal();
  const refused = fakeContext({ rules: rules() });
  no.write("maybe\n.\n2\n");
  assert.equal(await cmdAnswer(refused, "T-3", "2", { host: "forge-local", input: no }), 1);
  assert.equal(sent(refused), null);
});

test("at a terminal, an input that ended (Ctrl-D) sends what was typed without asking, and says so", async () => {
  const input = terminal();
  const ctx = fakeContext({ rules: rules() });
  input.end("100 per page\n");
  assert.equal(await cmdAnswer(ctx, "T-3", "2", { host: "forge-local", input }), 0);
  assert.equal(sent(ctx), "100 per page");
  assert.ok(ctx.err_lines.some((l) => l.includes("the input ended: sent without asking")), ctx.err_lines.join("\n"));
});
