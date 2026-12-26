import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

// T-144 (règle 2, un contrat entre deux côtés) : `forge-team done --no-commit` envoie `noCommit: true` ; il va avec
// `--report-file` seul ; sans l'option, la requête reste celle d'avant.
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

test("done --no-commit --report-file sends noCommit with the report; the option goes with the report file only", async () => {
  const report = join(dir, "r.md");
  writeFileSync(report, "## No commit\nA research.\n");
  assert.equal((await run(["done", "--no-commit", "--report-file", report])).code, 0);
  assert.equal(received[0], JSON.stringify({ op: "done", report: "## No commit\nA research.\n", noCommit: true }));
  const qa = join(dir, "qa.json");
  writeFileSync(qa, "{}");
  assert.equal((await run(["done", "--no-commit", "--qa-report-file", qa])).code, 64);
  assert.equal((await run(["done", "--no-commit", "--no-commit"])).code, 64);
  assert.equal(received.length, 1);
});
