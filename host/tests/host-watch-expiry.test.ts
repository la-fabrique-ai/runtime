import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { parseConfig } from "../src/services/config/config.ts";
import { Journal } from "../src/container-api/journal.ts";
import { PASSWORD_EXPIRY_ALERT_DAYS, computeHostAlerts } from "../src/container-api/host-watch.ts";
import { hostAlertsPath } from "../src/services/project/host-alerts.ts";
import type { ApiDeps } from "../src/container-api/missions.ts";

const cfg = parseConfig("/c.json", { project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 } } });
const NOW = new Date("2026-12-30T10:00:00Z");
const ACCOUNT = "acct-from-install";
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "forge-expiry-"));
  process.env.XDG_DATA_HOME = join(root, "d");
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  delete process.env.XDG_DATA_HOME;
});

type Reply = { code?: number; stdout?: string; timedOut?: boolean };
async function lines(reply: Reply | "throw"): Promise<{ lines: string[]; errs: string[]; argv: string[][] }> {
  const errs: string[] = [];
  const ctx = fakeContext({ incus: FakeIncus.withRuntime(), rules: [{ match: "chage", reply: () => { if (reply === "throw") throw new Error("boom"); return reply; } }] });
  ctx.err = (l: string) => { errs.push(l); };
  const d: ApiDeps = { ctx, cfg, journal: Journal.open(join(root, "j.jsonl")), secrets: [], now: () => NOW };
  await computeHostAlerts(d, ACCOUNT);
  return { lines: JSON.parse(readFileSync(hostAlertsPath(), "utf8")).lines, errs, argv: ctx.calls.filter((c) => c[0] === "chage") };
}
const chage = (expires: string) => ({ stdout: `Last password change\t\t\t\t\t: Dec 15, 2026\nPassword expires\t\t\t\t\t: ${expires}\nPassword inactive\t\t\t\t\t: never\n` });

test("an expiry within the delay gives one line naming the account and the days", async () => {
  const r = await lines(chage("Jan 3, 2027"));
  assert.equal(r.lines.length, 1);
  assert.ok(r.lines[0]!.includes(ACCOUNT) && r.lines[0]!.includes("4 days"));
  assert.deepEqual(r.argv, [["chage", "-l", ACCOUNT]]);
});

test("a passed expiry says it has expired", async () => {
  const r = await lines(chage("Dec 28, 2026"));
  assert.equal(r.lines.length, 1);
  assert.ok(r.lines[0]!.includes("has expired"));
});

test("never and a far expiry give no line; the delay is the named constant", async () => {
  assert.deepEqual((await lines(chage("never"))).lines, []);
  assert.deepEqual((await lines(chage("Jan 30, 2027"))).lines, []);
  assert.equal(PASSWORD_EXPIRY_ALERT_DAYS, 14);
  assert.equal((await lines(chage("Jan 13, 2027"))).lines.length, 1);
  assert.equal((await lines(chage("Jan 14, 2027"))).lines.length, 0);
});

test("a failing, silent or malformed read gives no expiry line, is logged once, and the rest goes on", async () => {
  const bad: (Reply | "throw")[] = [{ code: 1, stdout: "" }, { timedOut: true, code: 124 }, { stdout: "root:$6$hash:19000:0:99999\n" }, chage("Feb 31, 2027"), chage("soon"), { stdout: "" }];
  for (const reply of bad) {
    const r = await lines(reply);
    assert.deepEqual(r.lines, []);
    assert.equal(r.errs.length, 1);
    assert.ok(!r.errs[0]!.includes("$6$") && !r.errs[0]!.includes("soon"), "no raw output in the log");
  }
});

test("a throwing exec is a failed read, not a failed computation", async () => {
  const r = await lines("throw");
  assert.deepEqual(r.lines, []);
});
