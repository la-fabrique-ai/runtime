// T-161.1 : `forge-team tickets` (le texte aussi) dit « waits for the Pilot, rank n » d'un ticket en file ; un ticket qui n'y est pas n'en dit rien.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SOURCE = join(import.meta.dirname, "..", "containers", "common", "forge-team");

const line = (id: string, pilot: object | null) => ({ id, title: `Ticket ${id}`, status: "spec", priority: 2, waiting: 0, held: false, pilot });

test("forge-team tickets says the rank of a ticket that waits for the Pilot, and nothing of the others", async () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-team-queue-"));
  const reply = JSON.stringify({ ok: true, problems: [], tickets: [
    line("T-1", { state: "waiting", on: "split", since: "2026-12-23T22:39:00.000Z", queued: true, rank: 2 }),
    line("T-2", { state: "waiting", on: null, since: "2026-12-23T22:39:00.000Z" }),
    line("T-3", null),
  ] });
  const server = createServer((socket) => { socket.on("data", () => socket.end(`${reply}\n`)); });
  await new Promise<void>((resolve) => server.listen(join(dir, "c.sock"), resolve));
  try {
    const bin = join(dir, "forge-team");
    copyFileSync(SOURCE, bin);
    const out = await new Promise<string>((resolve) => {
      const child = spawn("node", [bin, "tickets"], { env: { ...process.env, FORGE_CHANNEL_SOCKET: join(dir, "c.sock"), FORGE_API_SOCKET: join(dir, "none.sock"), FORGE_API_CONFIG: join(dir, "none.json") } });
      let stdout = "";
      child.stdout.on("data", (c) => (stdout += c));
      child.on("close", () => resolve(stdout));
      child.stdin.end("");
    });
    const rows = out.split("\n");
    assert.match(rows.find((r) => r.startsWith("T-1\t"))!, /\(waits for the Pilot, rank 2\)/);
    assert.doesNotMatch(rows.find((r) => r.startsWith("T-2\t"))!, /Pilot/);
    assert.doesNotMatch(rows.find((r) => r.startsWith("T-3\t"))!, /Pilot/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});
