// forge ticket <id> replace (T-56.8): the gesture sends the QA and the review again, so it asks first; a no, or no
// terminal, sends nothing (rule 4).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { requests, rpcAnswers } from "../../tests/lib/fake-rpc.ts";
import { cmdTicketReplace } from "../src/commands/ticket/replace.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "forge-ticket-replace-"));
  process.env.FORGE_HOME = tmp;
  delete process.env.XDG_CONFIG_HOME;
  delete process.env.XDG_DATA_HOME;
  const h: LaptopHost = { name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu", adminKey: "/keys/admin", exposure: "public", done: [] };
  saveHost(h);
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  delete process.env.FORGE_HOME;
});

const ctxOf = (answers: (boolean | null)[]) => fakeContext({ answers, rules: [rpcAnswers("ticket.replace", { ticket: "T-3", already: false, phase: "qa", pilot: null, warnings: [] })] });

test("replace asks before it sends: a no, or no terminal, sends nothing; a yes sends ticket.replace", async () => {
  for (const a of [false, null]) {
    const ctx = ctxOf([a]);
    assert.equal(await cmdTicketReplace(ctx, "T-3"), 1);
    assert.deepEqual(requests(ctx).map((r) => r.verb), []);
  }
  const yes = ctxOf([true]);
  assert.equal(await cmdTicketReplace(yes, "T-3"), 0);
  assert.deepEqual(requests(yes).map((r) => r.verb), ["ticket.replace"]);
});
