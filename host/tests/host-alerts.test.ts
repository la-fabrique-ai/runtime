import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOST_ALERTS_STALE_MS, readHostAlerts, writeHostAlerts } from "../src/services/project/host-alerts.ts";

let root: string;
let path: string;
const NOW = new Date("2026-12-29T10:00:00Z");
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "forge-alerts-")); path = join(root, "api", "host-alerts.json"); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

const put = (text: string) => { mkdirSync(join(root, "api"), { recursive: true }); writeFileSync(path, text); };

test("the kept result is written 0600 in a 0700 folder and read back with its age", () => {
  writeHostAlerts(["a line"], new Date(NOW.getTime() - 30_000), path);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(statSync(join(root, "api")).mode & 0o777, 0o700);
  assert.deepEqual(readHostAlerts(NOW, path), { read: true, lines: ["a line"], computedAt: "2026-12-29T09:59:30.000Z", ageMs: 30_000 });
});

test("a fresh empty result is read as read, with no line", () => {
  writeHostAlerts([], NOW, path);
  const r = readHostAlerts(NOW, path);
  assert.ok(r.read && r.lines.length === 0);
});

test("every case of non-reading says not read, never an empty list", () => {
  assert.deepEqual(readHostAlerts(NOW, path), { read: false, reason: "missing", ageMs: null });
  put("{not json");
  assert.equal(readHostAlerts(NOW, path).read, false);
  put(JSON.stringify({ version: 2, computedAt: NOW.toISOString(), lines: [] }));
  assert.deepEqual(readHostAlerts(NOW, path), { read: false, reason: "unknown-version", ageMs: null });
  put(JSON.stringify({ version: 1, computedAt: NOW.toISOString(), lines: [1] }));
  assert.equal(readHostAlerts(NOW, path).read, false);
  put(JSON.stringify({ version: 1, lines: [] }));
  assert.equal(readHostAlerts(NOW, path).read, false);
  put("[]");
  assert.equal(readHostAlerts(NOW, path).read, false);
  writeHostAlerts([], new Date(NOW.getTime() - HOST_ALERTS_STALE_MS - 1000), path);
  assert.deepEqual(readHostAlerts(NOW, path), {
    read: false, reason: "stale", ageMs: HOST_ALERTS_STALE_MS + 1000, lines: [], computedAt: new Date(NOW.getTime() - HOST_ALERTS_STALE_MS - 1000).toISOString(),
  });
  writeHostAlerts([], new Date(NOW.getTime() + 60_000), path);
  assert.equal(readHostAlerts(NOW, path).read, false);
});

test("an unreadable file is not read", { skip: process.getuid?.() === 0 }, () => {
  writeHostAlerts([], NOW, path);
  chmodSync(path, 0o000);
  assert.equal(readHostAlerts(NOW, path).read, false);
});
