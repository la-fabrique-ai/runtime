import { test } from "node:test";
import assert from "node:assert/strict";
import { createContext, mustSucceed } from "../src/system/context.ts";

// Raison 1 : la sortie d'erreur d'une commande lancée dans une instance va dans
// le refus que l'humain lit ; dans une VM, l'agent root choisit ce programme.
test("mustSucceed's refusal carries the command's stderr printable and cut", async () => {
  const failed = Promise.resolve({ code: 1, stdout: "", stderr: `\x1b]52;c;cGF3bmVk\x07boom ${"y".repeat(5000)}` });
  await assert.rejects(mustSucceed("push", failed), (e: Error) =>
    !/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(e.message) && e.message.length < 1200 && e.message.startsWith("push failed: ]52;c;cGF3bmVkboom"));
});

test("exec captures stdout and the exit code", async () => {
  const r = await createContext().exec(["printf", "hello"]);
  assert.equal(r.stdout, "hello");
  assert.equal(r.code, 0);
});

test("exec does not throw on a non-zero exit code", async () => {
  const r = await createContext().exec(["false"]);
  assert.equal(r.code, 1);
});

test("exec reports a missing binary as a non-zero code, not a crash", async () => {
  const r = await createContext().exec(["definitely-not-a-real-binary-xyz"]);
  assert.notEqual(r.code, 0);
});

test("exec passes input on stdin", async () => {
  const r = await createContext().exec(["cat"], { input: "piped" });
  assert.equal(r.stdout, "piped");
});

test("exec passes arguments without a shell in between", async () => {
  const r = await createContext().exec(["printf", "%s", "a b; echo pwned"]);
  assert.equal(r.stdout, "a b; echo pwned");
});

// Convention du shell : 128 + le numéro du signal. Un code 0 ferait croire à
// git (upload-pack) qu'un processus tué a réussi.
test("exec reports a child killed by a signal as 128 + the signal number", async () => {
  const r = await createContext().exec(["sh", "-c", "kill -KILL $$"]);
  assert.equal(r.code, 137);
});

// Le groupe entier : `sleep`, petit-enfant de sh, garde stdout et stderr
// ouverts ; s'il survivait, la commande ne finirait qu'avec lui, 30 s plus tard.
test("exec past timeoutMs kills the child's whole process group and says it timed out", async () => {
  const started = Date.now();
  const r = await createContext().exec(["sh", "-c", "sleep 30; :"], { timeoutMs: 200 });
  assert.equal(r.code, 124);
  assert.equal(r.timedOut, true);
  assert.ok(Date.now() - started < 5000, `${Date.now() - started} ms`);
  assert.equal((await createContext().exec(["true"], { timeoutMs: 5000 })).timedOut, undefined);
});

// Reason 1: what an executor can do to the host's process. A program in a VM
// that answers without end, and hands the stream to a child, is stopped at the
// bound, its whole group with it, and the host keeps only what it read so far.
test("exec past maxOutputBytes stops the child's whole group and says the answer was too large", async () => {
  const started = Date.now();
  // Finite (2 x 50 MB), so that a run without the bound ends too.
  const endless = "head -c 50000000 /dev/zero & head -c 50000000 /dev/zero >&2; wait";
  const r = await createContext().exec(["sh", "-c", endless], { maxOutputBytes: 64 * 1024, timeoutMs: 20_000 });
  assert.equal(r.tooLarge, true);
  assert.notEqual(r.code, 0);
  assert.ok(r.stdout.length + r.stderr.length >= 64 * 1024);
  assert.ok(r.stdout.length + r.stderr.length < 64 * 1024 * 16, "reading stopped near the bound");
  assert.ok(Date.now() - started < 10_000);
});

test("attach reports a child killed by a signal as 128 + the signal number", async () => {
  assert.equal(await createContext().attach(["sh", "-c", "kill -TERM $$"]), 143);
});

test("attach runs in the given working directory", async () => {
  assert.equal(await createContext().attach(["sh", "-c", '[ "$(pwd)" = / ]'], { cwd: "/" }), 0);
});

test("exec runs in the given working directory", async () => {
  const r = await createContext().exec(["pwd"], { cwd: "/" });
  assert.equal(r.stdout, "/\n");
});

test("exec merges extra variables into the inherited environment", async () => {
  const before = process.env.FORGE_INHERITED;
  process.env.FORGE_INHERITED = "yes";
  try {
    const r = await createContext().exec(
      ["sh", "-c", "printf %s \"$FORGE_INHERITED/$FORGE_T\""], { env: { FORGE_T: "ok" } });
    assert.equal(r.stdout, "yes/ok");
  } finally {
    if (before === undefined) delete process.env.FORGE_INHERITED;
    else process.env.FORGE_INHERITED = before;
  }
});

test("exec with an inputFile it cannot read fails, never succeeding on an empty input (a secret written empty)", async () => {
  const r = await createContext().exec(["cat"], { inputFile: "/nonexistent/forge-secret" });
  assert.notEqual(r.code, 0);
});
