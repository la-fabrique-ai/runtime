// Les gestes d'un écran depuis la machine de dev (lot 4, PR 3), avec un faux hôte (ssh scripté).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdApprove } from "../src/commands/ticket/workflow/approve.ts";
import { cmdTell } from "../src/commands/ticket/workflow/tell.ts";
import { cmdTicketNew } from "../src/commands/ticket/workflow/new.ts";
import { cmdAnswer } from "../src/commands/ticket/workflow/answer.ts";
import { runWithDiagnostic } from "../src/ui/diagnostic.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { requests, rpcAnswers, rpcFails, rpcRefuses } from "../../tests/lib/fake-rpc.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-gestures-"));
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
// The host answers a gesture with `data`, or refuses it; `sent`: the request it received.
const ok = (ticket: string, more: object = {}) => ({ ticket, already: false, phase: null, wake: false, pilot: null, warnings: [], ...more });
const line = (data: object) => ({ v: 1, ok: true, data });
const printed = (ctx: ReturnType<typeof fakeContext>) => ctx.out_lines.map((l) => JSON.parse(l));
const sent = (ctx: ReturnType<typeof fakeContext>) => requests(ctx).at(-1)!;

test("forge approve T-1 spec --revision 2 --json sends ticket.approve with --by and prints the answer line", async () => {
  const reply = ok("T-1", { phase: "splitting", wake: true, pilot: "told" });
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.approve", reply)] });
  assert.equal(await cmdApprove(ctx, ["T-1", "spec"], { host: "forge-local", json: true, revision: "2", by: "Ada" }), 0);
  assert.deepEqual(sent(ctx), { v: 1, verb: "ticket.approve", params: { id: "T-1", file: "spec", revision: 2 }, by: "Ada" });
  assert.deepEqual(printed(ctx), [line(reply)]);
});

test("with --json a stale gesture is the answer line, its code and the current revision, exit 1, nothing on stderr", async () => {
  const ctx = fakeContext({ rules: [rpcRefuses("ticket.approve", "stale", "T-1: the last spec is revision 2, not 1: read it again", { current: 2 })] });
  const code = await runWithDiagnostic(ctx, true, (c) => cmdApprove(c, ["T-1", "spec"], { host: "forge-local", json: true, revision: "1" }));
  assert.equal(code, 1);
  assert.deepEqual(JSON.parse(ctx.out_lines.at(-1)!).error, { code: "stale", message: "T-1: the last spec is revision 2, not 1: read it again", current: 2 });
  assert.deepEqual(ctx.err_lines, []);
  // Without --json: the host's message, exit 1; an unknown outcome: exit 2.
  const plain = fakeContext({ rules: [rpcRefuses("ticket.approve", "stale", "T-1: the last spec is revision 2, not 1: read it again", { current: 2 })] });
  assert.equal(await runWithDiagnostic(plain, false, (c) => cmdApprove(c, ["T-1", "spec"], { host: "forge-local", revision: "1" })), 1);
  assert.match(plain.err_lines.join("\n"), /the last spec is revision 2/);
  const lost = fakeContext({ rules: [rpcFails("ticket.approve", 255, "Connection reset")] });
  assert.equal(await runWithDiagnostic(lost, false, (c) => cmdApprove(c, ["T-1", "spec"], { host: "forge-local", revision: "1" })), 2);
  assert.match(lost.err_lines.join("\n"), /whether it was applied is unknown/);
});

test("forge tell --body-file sends the file's text and the gesture id; forge answer --accept --revision 0 sends no text", async () => {
  const file = join(tmp, "msg.md");
  writeFileSync(file, "Shorter, please.\n");
  const tell = fakeContext({ rules: [rpcAnswers("ticket.tell", ok("T-1", { phase: "spec-review", pilot: "told" }))] });
  assert.equal(await cmdTell(tell, ["T-1"], { host: "forge-local", bodyFile: file, gesture: "g-1" }), 0);
  assert.deepEqual(sent(tell), { v: 1, verb: "ticket.tell", params: { id: "T-1", text: "Shorter, please.\n", gesture: "g-1" } });
  assert.deepEqual(tell.out_lines, ["T-1: done, phase spec-review; the Pilot was told."]);
  const answer = fakeContext({ rules: [rpcAnswers("request.answer", ok("T-1", { phase: "interview" }))] });
  assert.equal(await cmdAnswer(answer, "T-1", "1", { host: "forge-local", accept: true, revision: "0" }), 0);
  assert.deepEqual(sent(answer), { v: 1, verb: "request.answer", params: { id: "T-1", request: 1, accept: true, revision: 0 } });
  await assert.rejects(cmdTell(fakeContext({ rules: [] }), ["T-1"], { host: "forge-local", bodyFile: file }), /--gesture/);
});

// Créer un ticket depuis un écran ; forge cancel par le geste avec --json (décisions 97 et 98).
test("forge ticket new on a project of several repositories: the terminal names --repository, --json keeps the host's line", async () => {
  const file = join(tmp, "req.md");
  writeFileSync(file, "A CSV of the cart.\n");
  const message = "the project has several repositories: say which one with the repository parameter (shop, api)";
  const opts = { host: "forge-local", title: "Export", bodyFile: file, gesture: "new-1" };
  const term = fakeContext({ rules: [rpcRefuses("ticket.new", "usage", message)] });
  assert.equal(await runWithDiagnostic(term, false, (c) => cmdTicketNew(c, [], opts)), 1);
  assert.match(term.err_lines.join("\n"), /say which one with --repository \(shop, api\)/);
  const json = fakeContext({ rules: [rpcRefuses("ticket.new", "usage", message)] });
  assert.equal(await runWithDiagnostic(json, true, (c) => cmdTicketNew(c, [], { ...opts, json: true }), true), 1);
  assert.equal(JSON.parse(json.out_lines[0]!).error.message, message);
});

test("forge ticket new sends its title, its text and its gesture, and prints the new ticket; forge cancel --json needs --yes", async () => {
  const { cmdCancel } = await import("../src/commands/ticket/workflow/cancel.ts");
  const file = join(tmp, "req.md");
  writeFileSync(file, "A CSV of the cart.\n");
  const created = ok("T-5");
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.new", created)] });
  assert.equal(await cmdTicketNew(ctx, [], { host: "forge-local", title: "Export", bodyFile: file, gesture: "new-1", by: "Ana", json: true }), 0);
  assert.deepEqual(sent(ctx), { v: 1, verb: "ticket.new", params: { title: "Export", text: "A CSV of the cart.\n", gesture: "new-1" }, by: "Ana" });
  assert.deepEqual(printed(ctx), [line(created)]);
  await assert.rejects(cmdCancel(fakeContext({}), "T-1", { host: "forge-local", json: true }), /--yes/);
  const cancelled = ok("T-1", { already: true });
  const c = fakeContext({ rules: [rpcAnswers("ticket.cancel", cancelled)] });
  assert.equal(await cmdCancel(c, "T-1", { host: "forge-local", json: true, yes: true }), 0);
  assert.deepEqual(sent(c), { v: 1, verb: "ticket.cancel", params: { id: "T-1" } });
  assert.deepEqual(printed(c), [line(cancelled)]);
});
