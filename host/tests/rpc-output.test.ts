// The host's program, `forge-host rpc`, answers in one line, whole, to a reader that is slow: an answer of more than
// 64 KiB through a pipe read after a pause (a real ticket's ticket.read was cut at 8 or 16 KiB, and the laptop said
// "no answer line"). The real program, with a throwaway config and a brief store holding one large text file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PROGRAM = join(import.meta.dirname, "..", "src", "forge-host.ts");

test("forge-host rpc writes an answer of more than 64 KiB whole to a slow reader, then exits 0", (t) => {
  const root = mkdtempSync(join(tmpdir(), "forge-rpc-out-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "config", "agent-forge"), { recursive: true });
  mkdirSync(join(root, "briefs", "notes"), { recursive: true });
  mkdirSync(join(root, "tickets"));
  writeFileSync(join(root, "config", "agent-forge", "config.json"), JSON.stringify({ project: {
    repositories: { web: { repo: "example/web" } }, executors: { count: 1 },
    tickets: { base: join(root, "tickets") }, briefs: { dir: join(root, "briefs") },
  } }));
  const big = "a line of the brief, long enough to fill the answer quickly\n".repeat(4000); // 240 000 bytes
  writeFileSync(join(root, "briefs", "notes", "big.md"), big);

  writeFileSync(join(root, "request.json"), JSON.stringify({ v: 1, verb: "brief.read", params: { path: "notes/big.md" } }));
  // The reader sleeps 1.5 s before it reads anything: the pipe fills, and what is left must still come. The shell gives
  // the program's own exit code (PIPESTATUS), after the reader has read everything.
  const r = spawnSync("bash", ["-c", 'node "$0" rpc < "$1" 2>"$2" | (sleep 1.5; cat); exit "${PIPESTATUS[0]}"',
    PROGRAM, join(root, "request.json"), join(root, "stderr")], {
    env: { ...process.env, XDG_CONFIG_HOME: join(root, "config"), FORGE_HOME: join(root, "home"), XDG_DATA_HOME: join(root, "data") },
    encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 60_000,
  });
  const code = r.status;
  const out = r.stdout;
  const stderr = readFileSync(join(root, "stderr"), "utf8");
  assert.equal(code, 0, stderr);
  assert.ok(out.length > 65_536, `${out.length} bytes`);
  const answer = JSON.parse(out.trimEnd().split("\n").at(-1)!);
  assert.equal(answer.ok, true, out.slice(0, 300));
  assert.equal(answer.data.text, big);
});
