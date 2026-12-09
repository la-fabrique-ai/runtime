// Avec --json, un échec écrit une ligne de diagnostic sur stderr (#240, lot 3) ;
// les codes de sortie ne changent pas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { ForgeError } from "../../shared/src/system/context.ts";
import { HostUnreachable } from "../src/services/host/remote.ts";
import { runWithDiagnostic, VersionMismatch } from "../src/ui/diagnostic.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";

const last = (lines: string[]) => JSON.parse(lines.at(-1)!);

test("with --json, a thrown failure ends stderr with one diagnostic line, by its kind, and keeps the exit code", async () => {
  const cases: [() => never, number, object][] = [
    [() => { throw new VersionMismatch("h answers version 2 of a list of tickets, not 1: update forge", 1, 2); }, 1,
      { code: "version-mismatch", message: "h answers version 2 of a list of tickets, not 1: update forge", expected: 1, received: 2 }],
    [() => { throw new HostUnreachable("h does not answer"); }, 2, { code: "unreachable", message: "h does not answer" }],
    [() => { throw new ForgeError("T-9 is not a ticket"); }, 1, { code: "failed", message: "T-9 is not a ticket" }],
    [() => { throw new TypeError("x is undefined"); }, 1, { code: "internal", message: "x is undefined" }],
  ];
  for (const [run, exit, error] of cases) {
    const ctx = fakeContext();
    assert.equal(await runWithDiagnostic(ctx, true, async () => run()), exit);
    assert.deepEqual(last(ctx.err_lines), { version: 1, error });
    assert.ok(!ctx.err_lines.some((l) => l.startsWith("Error: ")), ctx.err_lines.join("\n"));
  }
});

test("with --json, a command that returns a failure gets the diagnostic of its last line on stderr", async () => {
  const down = fakeContext();
  assert.equal(await runWithDiagnostic(down, true, async (c) => { c.err("agent-control is not running: forge team up"); return 2; }), 2);
  assert.deepEqual(last(down.err_lines), { version: 1, error: { code: "unreachable", message: "agent-control is not running: forge team up" } });
  const no = fakeContext();
  assert.equal(await runWithDiagnostic(no, true, async () => 1), 1);
  assert.deepEqual(last(no.err_lines), { version: 1, error: { code: "failed", message: "exit code 1" } });
  const ok = fakeContext();
  assert.equal(await runWithDiagnostic(ok, true, async (c) => { c.err("progress"); return 0; }), 0);
  assert.deepEqual(ok.err_lines, ["progress"]);
});

test("without --json, nothing changes: the Error: line, the same exit code", async () => {
  const ctx = fakeContext();
  assert.equal(await runWithDiagnostic(ctx, false, async () => { throw new HostUnreachable("h does not answer"); }), 2);
  assert.deepEqual(ctx.err_lines, ["Error: h does not answer"]);
});

test("the real binary: a usage error with --json is a diagnostic, exit 1", () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("HERDR_")));
  const r = spawnSync("node", [resolve(import.meta.dirname, "..", "src", "forge.ts"), "hosts", "--json", "--yes"], { encoding: "utf8", input: "", env });
  assert.equal(r.status, 1);
  const line = JSON.parse(r.stderr.trim().split("\n").at(-1)!);
  assert.equal(line.error.code, "usage");
  assert.match(line.error.message, /--yes only goes with cancel/);
});

test("pilot messages rejects startup options as JSON usage errors", () => {
  for (const option of [["--brief", "product/a.md"], ["--fresh"]]) {
    const r = spawnSync("node", [resolve(import.meta.dirname, "..", "src", "forge.ts"), "pilot", "messages", "--json", ...option], {
      encoding: "utf8", env: process.env, input: "",
    });
    // On the protocol (step 3 of forge rpc): a line of the protocol on stdout, nothing on stderr.
    assert.equal(r.status, 1);
    assert.equal(r.stderr, "");
    const answer = JSON.parse(r.stdout.trim());
    assert.equal(answer.ok, false);
    assert.equal(answer.error.code, "usage");
    assert.match(answer.error.message, /pilot messages/);
  }
});

test("with --json, whether a command is on the protocol is read from the parsed command line, an option's value aside", () => {
  const run = (...args: string[]) => spawnSync("node", [resolve(import.meta.dirname, "..", "src", "forge.ts"), ...args, "--json", "--yes"], {
    encoding: "utf8", env: process.env, input: "",
  });
  // forge tickets is on the protocol: the line of the protocol, on stdout.
  const tickets = run("--host", "h", "tickets");
  assert.equal(tickets.status, 1);
  assert.equal(JSON.parse(tickets.stdout.trim()).error.code, "usage");
  // forge ticket <id> prs is not: the diagnostic line, on stderr.
  const prs = run("ticket", "--host", "h", "T-1", "prs");
  assert.equal(prs.status, 1);
  assert.equal(prs.stdout, "");
  assert.equal(JSON.parse(prs.stderr.trim().split("\n").at(-1)!).error.code, "usage");
});
