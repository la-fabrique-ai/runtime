// `forge ticket <id> chain|pass|merged` (T-160) : sur un hôte qui annonce la capacité et rend le verbe dans hello, la commande passe
// par le protocole, les deux temps par le même verbe ; sinon elle garde la commande de l'hôte, comme avant ; sans la capacité, rien
// n'est envoyé. Un non ne confirme rien, un refus de l'hôte est dit tel quel.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { requests, rpcAnswers, rpcRefuses } from "../../tests/lib/fake-rpc.ts";
import { cmdTicketChain } from "../src/commands/ticket/chain.ts";
import { cmdTicketMerged } from "../src/commands/ticket/merged.ts";
import { cmdTicketPass } from "../src/commands/ticket/pass.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "forge-gestures-protocol-"));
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

const hello = (verbs: string[], capabilities: string[]) => rpcAnswers("hello", { protocol: 1, commit: "a".repeat(40), verbs, capabilities });
const base = { ticket: "T-5", phase: "dev" };
const chainRead = { ...base, already: false, confirmed: false, chain: true, waits: "T-4", effect: "starts-at-qa", price: "replaced-on-review" };
const passRead = { ...base, already: false, confirmed: false, pass: true, effect: "free-executor", interrupts: null };
const mergedRead = { ...base, already: false, confirmed: false, merged: ["T-5.1"], undoes: ["T-5 goes dev -> done, with no QA"] };
const verbsSent = (ctx: ReturnType<typeof fakeContext>) => requests(ctx).filter((r) => r.verb !== "hello");
const hostCommands = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.map((c) => c.join(" ")).filter((c) => /'(chain|pass|merge)-ticket'/.test(c));
const out = (ctx: ReturnType<typeof fakeContext>) => ctx.out_lines.join("\n");

const CASES = [
  {
    name: "chain", cap: "ticket.chain", read: chainRead, run: (ctx: ReturnType<typeof fakeContext>) => cmdTicketChain(ctx, "T-5", "on", { host: "forge-local" }),
    params: (confirm: boolean) => ({ id: "T-5", on: true, ...(confirm ? { confirm: true } : {}) }), oldMatch: "'chain-ticket' 'T-5' 'on'",
  },
  {
    name: "pass", cap: "ticket.pass", read: passRead, run: (ctx: ReturnType<typeof fakeContext>) => cmdTicketPass(ctx, "T-5", "on", { host: "forge-local" }),
    params: (confirm: boolean) => ({ id: "T-5", on: true, ...(confirm ? { confirm: true } : {}) }), oldMatch: "'pass-ticket' 'T-5' 'on'",
  },
  {
    name: "merged", cap: "ticket.merged", read: mergedRead, run: (ctx: ReturnType<typeof fakeContext>) => cmdTicketMerged(ctx, "T-5", { host: "forge-local" }),
    params: (confirm: boolean) => ({ id: "T-5", ...(confirm ? { confirm: true } : {}) }), oldMatch: "'merge-ticket' 'T-5'",
  },
];
const verbOf = (c: (typeof CASES)[number]) => (c.name === "merged" ? "ticket.merged" : `ticket.${c.name}`);

for (const c of CASES) {
  test(`${c.name}: a host that lists the verb gets it twice (the read, then the confirm), and never the host's command`, async () => {
    const ctx = fakeContext({ answers: [1], rules: [hello(["hello", verbOf(c)], [c.cap]), rpcAnswers(verbOf(c), { ...c.read, confirmed: false })] });
    assert.equal(await c.run(ctx), 0);
    assert.deepEqual(verbsSent(ctx).map((r) => [r.verb, r.params]), [[verbOf(c), c.params(false)], [verbOf(c), c.params(true)]]);
    assert.deepEqual(hostCommands(ctx), []);
  });

  test(`${c.name}: a host with the capability but without the verb keeps the host's command, read then confirm`, async () => {
    const ctx = fakeContext({ answers: [1], rules: [hello(["hello"], [c.cap]), { match: c.oldMatch, stdout: `${JSON.stringify({ ok: true, ...c.read })}\n` }] });
    assert.equal(await c.run(ctx), 0);
    assert.equal(hostCommands(ctx).length, 2);
    assert.match(hostCommands(ctx)[1]!, /'confirm'/);
    assert.deepEqual(verbsSent(ctx), []);
  });

  test(`${c.name}: a no sends no confirm; without the capability nothing is sent`, async () => {
    const no = fakeContext({ answers: [2], rules: [hello(["hello", verbOf(c)], [c.cap]), rpcAnswers(verbOf(c), c.read)] });
    assert.equal(await c.run(no), 1);
    assert.deepEqual(verbsSent(no).map((r) => r.params), [c.params(false)]);
    const none = fakeContext({ rules: [hello(["hello", verbOf(c)], [])] });
    await assert.rejects(() => c.run(none), /does not have/);
    assert.deepEqual(verbsSent(none), []);
    assert.deepEqual(hostCommands(none), []);
  });

  test(`${c.name}: the host's refusal through the verb is relayed, and nothing is confirmed`, async () => {
    const ctx = fakeContext({ answers: [1], rules: [hello(["hello", verbOf(c)], [c.cap]), rpcRefuses(verbOf(c), "refused", "agent/T-5.1 is not in origin/main: T-5 is not merged")] });
    await assert.rejects(() => c.run(ctx), /is not in origin\/main/);
    assert.equal(verbsSent(ctx).length, 1);
  });
}

test("merged: a ticket already done is said so by the verb, with no question", async () => {
  const ctx = fakeContext({ rules: [hello(["hello", "ticket.merged"], ["ticket.merged"]), rpcAnswers("ticket.merged", { ...base, already: true, confirmed: true, undoes: [] })] });
  assert.equal(await cmdTicketMerged(ctx, "T-5", { host: "forge-local" }), 0);
  assert.equal(verbsSent(ctx).length, 1);
  assert.match(out(ctx), /already done/);
});
