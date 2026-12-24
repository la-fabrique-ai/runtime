// Retirer, accuser réception et lire les numéros d'un jeu de briefs (T-160), côté poste : sur un hôte qui annonce la capacité et rend le
// verbe, la commande passe par le protocole ; sinon (un hôte sans la capacité, ou muet) par la commande de l'hôte, comme avant. Le oui
// reste demandé ici ; un non n'envoie rien. L'envoi et la réception d'un jeu ne passent jamais par un verbe.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { requests, rpcAnswers, rpcRefuses } from "../../tests/lib/fake-rpc.ts";
import { remove } from "../src/commands/briefs/remove.ts";
import { hostBriefs } from "../src/services/briefs/state.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";

let tmp: string;
const HOST: LaptopHost = { name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu", adminKey: "/keys/admin", exposure: "public", done: [] };
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "forge-briefs-verbs-"));
  process.env.FORGE_HOME = tmp;
  delete process.env.XDG_CONFIG_HOME;
  delete process.env.XDG_DATA_HOME;
  saveHost(HOST);
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  delete process.env.FORGE_HOME;
});

const VERBS = ["hello", "briefs.remove", "briefs.sent", "briefs.versions", "briefs.list"];
const hello = (verbs = VERBS, capabilities = ["briefs.protocol"]) => rpcAnswers("hello", { protocol: 1, commit: "a".repeat(40), verbs, capabilities });
const SETS = rpcAnswers("briefs.list", { sets: [{ set: "notes", files: 2, bytes: 10, modified: "2026-12-01T10:00:00.000Z", pilot: 0 }] });
const versions = { entries: { "a.md": { version: 2, files: { "a.md": "h" } } } };
const sentVerbs = (ctx: ReturnType<typeof fakeContext>) => requests(ctx).filter((r) => r.verb !== "hello").map((r) => [r.verb, r.params]);
const hostCommands = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.map((c) => c.join(" ")).filter((c) => c.includes("'team'"));

test("remove: a host that lists the verb gets briefs.remove after the yes, and no host command", async () => {
  const ctx = fakeContext({ rules: [hello(), SETS, rpcAnswers("briefs.remove", { set: "notes", removed: true, tickets: [] })], answers: [true] });
  assert.equal(await remove(ctx, "notes", {}), 0);
  assert.deepEqual(sentVerbs(ctx).filter(([v]) => v === "briefs.remove"), [["briefs.remove", { set: "notes" }]]);
  assert.deepEqual(hostCommands(ctx), []);
});

test("remove <set>/<brief>: the verb carries the brief; a no sends neither the verb nor the command", async () => {
  const rules = [hello(), rpcAnswers("briefs.versions", versions), rpcAnswers("tickets.list", { tickets: [], problems: [] }), rpcAnswers("briefs.remove", { set: "notes", brief: "a.md", removed: true, tickets: [] })];
  const no = fakeContext({ rules, answers: [false] });
  assert.equal(await remove(no, "notes/a.md", {}), 1);
  assert.deepEqual(sentVerbs(no).filter(([v]) => v === "briefs.remove"), []);
  assert.deepEqual(hostCommands(no), []);
  const yes = fakeContext({ rules, answers: [true] });
  assert.equal(await remove(yes, "notes/a.md", {}), 0);
  assert.deepEqual(sentVerbs(yes).filter(([v]) => v === "briefs.remove"), [["briefs.remove", { set: "notes", brief: "a.md" }]]);
});

test("remove: the host's refusal by the verb fails the command", async () => {
  const ctx = fakeContext({ rules: [hello(), SETS, rpcRefuses("briefs.remove", "refused", "tickets under way come from notes: T-3.")], answers: [true] });
  await assert.rejects(remove(ctx, "notes", {}), /T-3/);
});

test("a host with the verb but not the capability, a host without the verb, and a host that does not answer hello keep the old commands", async () => {
  for (const h of [hello(VERBS, []), hello(["hello", "briefs.list"]), { match: "'forge-host' 'rpc'", input: '"verb":"hello"', code: 255, stderr: "no route" }]) {
    const ctx = fakeContext({ rules: [h, SETS, { match: "briefs-remove", stdout: '{"set":"notes","removed":true,"tickets":[]}\n' }], answers: [true] });
    assert.equal(await remove(ctx, "notes", {}), 0);
    assert.deepEqual(sentVerbs(ctx).filter(([v]) => String(v).startsWith("briefs.") && v !== "briefs.list"), []);
    assert.ok(ctx.calls.some((c) => c.at(-1) === "'forge-host' 'team' 'briefs-remove' 'notes'"));
  }
});

test("hostBriefs: the verb's entries when the host lists it, checked as a deposit's names are; a refusal is null, as for the command", async () => {
  const ok = fakeContext({ rules: [hello(), rpcAnswers("briefs.versions", versions)] });
  assert.deepEqual({ ...await hostBriefs(ok, HOST, "notes") }, { "a.md": { version: 2, files: { "a.md": "h" } } });
  assert.deepEqual(hostCommands(ok), []);
  const bad = fakeContext({ rules: [hello(), rpcAnswers("briefs.versions", { entries: { "../x": { version: 1, files: {} } } })] });
  assert.equal(await hostBriefs(bad, HOST, "notes"), null);
  const refused = fakeContext({ rules: [hello(), rpcRefuses("briefs.versions", "internal", "damaged")] });
  assert.equal(await hostBriefs(refused, HOST, "notes"), null);
  const old = fakeContext({ rules: [hello(["hello"], []), { match: "'briefs-versions' 'notes'", stdout: JSON.stringify(versions) }] });
  assert.deepEqual({ ...await hostBriefs(old, HOST, "notes") }, { "a.md": { version: 2, files: { "a.md": "h" } } });
});
