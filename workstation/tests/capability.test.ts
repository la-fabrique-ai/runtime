import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { ForgeError } from "../../shared/src/system/context.ts";
import { stampText, askHello, hostHas, readCapabilities, requireCapability } from "../src/services/host/capability.ts";
import type { LaptopHost } from "../src/services/host/state.ts";

const host: LaptopHost = { name: "forge-test", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] };
const RPC = "'forge-host' 'rpc'";
const hello = (data: object) => fakeContext({ rules: [{ match: RPC, stdout: `${JSON.stringify({ v: 1, ok: true, data: { protocol: 1, commit: "a".repeat(40), verbs: [], ...data } })}\n` }] });

// Règle 3 : un hôte sans capacités est un hôte ancien, jamais une erreur ; seule la capacité demandée compte.
test("a host that says no capabilities is an older host: it has none, and that is no error", async () => {
  const caps = await readCapabilities(hello({}), host);
  assert.equal(caps.answered, true);
  assert.deepEqual(caps.capabilities, []);
  assert.equal(hostHas(caps, "studio.organisation"), false);
  assert.throws(() => requireCapability(caps, "studio.organisation"), ForgeError);
});
test("a host from before hello (no forge-host, or no protocol) has none either", async () => {
  for (const rule of [{ code: 127 }, { code: 1, stderr: "unknown command 'rpc'" }]) {
    const caps = await readCapabilities(fakeContext({ rules: [{ match: RPC, ...rule }] }), host);
    assert.equal(caps.answered, false);
    assert.deepEqual(caps.capabilities, []);
  }
});
test("a capability this forge does not know blocks nothing; the one asked for decides", async () => {
  const caps = await readCapabilities(hello({ capabilities: ["studio.organisation", "future.thing"], commitDate: "2026-12-17T10:00:00Z" }), host);
  assert.equal(caps.date, "2026-12-17T10:00:00Z");
  assert.doesNotThrow(() => requireCapability(caps, "studio.organisation"));
  assert.throws(() => requireCapability(caps, "briefs.versions"), ForgeError);
});
test("a host that does not answer is an error of the network, not an older host", async () => {
  const down = fakeContext({ rules: [{ match: RPC, code: 255 }] });
  assert.equal((await askHello(down, host)).state, "silent");
  await assert.rejects(readCapabilities(down, host), ForgeError);
});
test("the host's reading is one request", async () => {
  const ctx = hello({ capabilities: ["a.b"] });
  await readCapabilities(ctx, host);
  assert.equal(ctx.calls.length, 1);
});

// Règle 1 : un texte de l'hôte n'atteint pas le terminal tel quel.
test("a commit or date with control characters never reaches the terminal", () => {
  const shown = stampText({ commit: "\u001b[2J\u001b[H", date: "\u001b[2J" });
  assert.equal(/[\u0000-\u001f]/.test(shown), false);
  assert.equal(stampText({ commit: "a".repeat(40), date: "2026-12-17T10:00:00Z" }), "aaaaaaa (2026-12-17)");
});
