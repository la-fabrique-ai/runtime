import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

// T-144 (règle 2, un contrat entre deux côtés) : `forge-team done --questions-file` envoie la liste telle quelle, avec ou sans
// `--no-commit` ; il va avec `--report-file` seul ; un fichier qui n'est pas du JSON ne part pas.
const SOURCE = join(import.meta.dirname, "..", "containers", "common", "forge-team");
let dir: string;
let server: Server;
let received: string[];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "forge-team-nc-"));
  copyFileSync(SOURCE, join(dir, "forge-team"));
  received = [];
  server = createServer((socket) => {
    let line = "";
    socket.setEncoding("utf8");
    socket.on("data", (c) => {
      line += c;
      if (line.includes("\n")) {
        received.push(line.trimEnd());
        socket.end('{"ok":true,"id":7}\n');
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(join(dir, "api.sock"), resolve));
});
afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(dir, { recursive: true, force: true });
});

function run(args: string[]): Promise<{ code: number | null }> {
  return new Promise((resolve) => {
    const child = spawn("node", [join(dir, "forge-team"), ...args], {
      env: { ...process.env, FORGE_API_SOCKET: join(dir, "api.sock"), FORGE_CHANNEL_SOCKET: join(dir, "none.sock"), FORGE_API_CONFIG: join(dir, "none.json") },
    });
    child.on("close", (code) => resolve({ code }));
    child.stdin.end("");
  });
}

test("done --questions-file sends the list with the report, alone or with --no-commit; a bad use sends nothing", async () => {
  const report = join(dir, "r.md");
  const questions = join(dir, "q.json");
  writeFileSync(report, "## No commit\nA research.\n");
  writeFileSync(questions, '[{"type":"technical","question":"Which?","decides":"x"}]');
  assert.equal((await run(["done", "--no-commit", "--report-file", report, "--questions-file", questions])).code, 0);
  assert.equal(received[0], JSON.stringify({ op: "done", report: "## No commit\nA research.\n", noCommit: true, questions: [{ type: "technical", question: "Which?", decides: "x" }] }));
  assert.equal((await run(["done", "--report-file", report, "--questions-file", questions])).code, 0);
  assert.equal(received[1], JSON.stringify({ op: "done", report: "## No commit\nA research.\n", questions: [{ type: "technical", question: "Which?", decides: "x" }] }));
  const qa = join(dir, "qa.json");
  writeFileSync(qa, "{}");
  const bad = join(dir, "bad.json");
  writeFileSync(bad, "not json");
  for (const args of [["--qa-report-file", qa, "--questions-file", questions], ["--questions-file", bad], ["--questions-file", questions, "--questions-file", questions]]) {
    assert.equal((await run(["done", ...args])).code, 64, args.join(" "));
  }
  assert.equal(received.length, 2);
});
