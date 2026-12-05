// Les gestes d'un écran depuis la machine de dev (lot 4, PR 3), avec un faux hôte (ssh scripté).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdGesture } from "../cli/lib/commands/gestures.ts";
import { cmdAnswer } from "../cli/lib/commands/answer.ts";
import { runWithDiagnostic } from "../cli/lib/diagnostic.ts";
import { saveHost, type LaptopHost } from "../cli/lib/laptop/state.ts";
import { fakeContext, type ExecRule } from "./lib/fake-context.ts";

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
const GESTURE = "'forge' 'team' 'gesture'";
const hostSays = (stdout: string, code = 0, stderr = ""): ExecRule => ({ match: GESTURE, stdout, code, stderr });
const sent = (ctx: ReturnType<typeof fakeContext>) => {
  const i = ctx.calls.findIndex((c) => c.join(" ").includes(GESTURE));
  return JSON.parse(ctx.execOptions[i]!.input!);
};

test("forge approve T-1 spec --revision 2 --json sends the gesture and prints the host's line", async () => {
  const reply = { version: 1, ticket: "T-1", already: false, phase: "splitting", wake: true, pilot: "told" };
  const ctx = fakeContext({ rules: [hostSays(`${JSON.stringify(reply)}\n`)] });
  assert.equal(await cmdGesture(ctx, "approve", ["T-1", "spec"], { host: "forge-local", json: true, revision: "2", by: "Ada" }), 0);
  assert.deepEqual(sent(ctx), { op: "approve", id: "T-1", file: "spec", revision: 2, by: "Ada" });
  assert.deepEqual(JSON.parse(ctx.out_lines.at(-1)!), reply);
});

test("a stale gesture ends stderr with the code stale and the current revision, exit 1", async () => {
  const diag = JSON.stringify({ version: 1, error: { code: "stale", message: "T-1: the last spec is revision 2, not 1: read it again", current: 2 } });
  const ctx = fakeContext({ rules: [hostSays("", 1, `T-1: the last spec is revision 2, not 1: read it again\n${diag}\n`)] });
  const code = await runWithDiagnostic(ctx, true, (c) => cmdGesture(c, "approve", ["T-1", "spec"], { host: "forge-local", json: true, revision: "1" }));
  assert.equal(code, 1);
  assert.deepEqual(JSON.parse(ctx.err_lines.at(-1)!), JSON.parse(diag));
});

test("forge tell --body-file sends the file's text and the gesture id; forge answer --accept --revision 0 sends no text", async () => {
  const file = join(tmp, "msg.md");
  writeFileSync(file, "Shorter, please.\n");
  const ok = `${JSON.stringify({ version: 1, ticket: "T-1", already: false, phase: "spec-review", wake: true, pilot: "told" })}\n`;
  const tell = fakeContext({ rules: [hostSays(ok)] });
  assert.equal(await cmdGesture(tell, "tell", ["T-1"], { host: "forge-local", bodyFile: file, gesture: "g-1" }), 0);
  assert.deepEqual(sent(tell), { op: "tell", id: "T-1", text: "Shorter, please.\n", gesture: "g-1" });
  const answer = fakeContext({ rules: [hostSays(ok)] });
  assert.equal(await cmdAnswer(answer, "T-1", "1", { host: "forge-local", accept: true, revision: "0" }), 0);
  assert.deepEqual(sent(answer), { op: "answer", id: "T-1", request: "1", accept: true, revision: 0 });
  await assert.rejects(cmdGesture(fakeContext({ rules: [] }), "tell", ["T-1"], { host: "forge-local", bodyFile: file }), /--gesture/);
});

// Créer un ticket depuis un écran ; forge cancel par le geste avec --json (décisions 97 et 98).
test("forge ticket new sends its title, its text and its gesture, and prints the new ticket; forge cancel --json needs --yes and goes as a gesture", async () => {
  const { cmdCancel } = await import("../cli/lib/commands/cancel.ts");
  const file = join(tmp, "req.md");
  writeFileSync(file, "A CSV of the cart.\n");
  const created = { version: 1, ticket: "T-5", already: false, phase: null, wake: false, pilot: null };
  const ctx = fakeContext({ rules: [hostSays(`${JSON.stringify(created)}\n`)] });
  assert.equal(await cmdGesture(ctx, "new", [], { host: "forge-local", title: "Export", bodyFile: file, gesture: "new-1", by: "Ana", json: true }), 0);
  assert.deepEqual(sent(ctx), { op: "new", title: "Export", text: "A CSV of the cart.\n", gesture: "new-1", by: "Ana" });
  assert.deepEqual(JSON.parse(ctx.out_lines.at(-1)!), created);
  await assert.rejects(cmdCancel(fakeContext({}), "T-1", { host: "forge-local", json: true }), /--yes/);
  const cancelled = { version: 1, ticket: "T-1", already: true, phase: null, wake: false, pilot: null };
  const c = fakeContext({ rules: [hostSays(`${JSON.stringify(cancelled)}\n`)] });
  assert.equal(await cmdCancel(c, "T-1", { host: "forge-local", json: true, yes: true }), 0);
  assert.deepEqual(sent(c), { op: "cancel", id: "T-1" });
  assert.deepEqual(JSON.parse(c.out_lines.at(-1)!), cancelled);
});

test("a refusal forge team gesture raises itself reaches the diagnostic without the host's Error: prefix", async () => {
  const file = join(tmp, "new.md");
  writeFileSync(file, "A CSV of the cart.\n");
  const ctx = fakeContext({ rules: [hostSays("", 1, "Error: the project has several repositories: say which one with --repository (api, web)\n")] });
  const code = await runWithDiagnostic(ctx, true, (c) => cmdGesture(c, "new", [], { host: "forge-local", json: true, title: "Export", bodyFile: file, gesture: "g-1" }));
  assert.equal(code, 1);
  assert.equal(JSON.parse(ctx.err_lines.at(-1)!).error.message, "the project has several repositories: say which one with --repository (api, web)");
});
