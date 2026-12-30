// T-241.2 : le verrou de l'hôte d'une mise à jour ou d'une installation. Frontière (raison 1) : seul le poste de l'humain,
// par SSH, le prend, le rend et le lit ; aucun conteneur, ni le Pilote, ni l'orchestrateur. Machine à états (raison 3) :
// pris, refusé, expiré, rendu. Aucun vrai hôte, aucun vrai délai : l'heure est donnée.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { cmdTeam } from "../src/commands/team/index.ts";
import { updateLockCommand } from "../src/commands/team/update-lock.ts";
import { LEASE_MS, readUpdateLock, releaseUpdateLock, takeUpdateLock, updateLockField, updateLockPath } from "../src/services/project/update-lock.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";
import { project, useHome } from "../../tests/lib/control-fixture.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";

useHome();

const T0 = new Date("2026-12-30T10:00:00Z");
const later = (ms: number) => new Date(T0.getTime() + ms);

test("a second poste is refused while the first holds the lock, and is told since when", () => {
  const first = takeUpdateLock("laptop-a", "update", T0);
  assert.ok(first.taken);
  const second = takeUpdateLock("laptop-b", "install", later(60_000));
  assert.ok(!second.taken);
  assert.deepEqual(second.held, { station: "laptop-a", kind: "update", since: T0.toISOString(), until: later(LEASE_MS).toISOString() });
  // The same poste, a second command: still one run at a time.
  assert.ok(!takeUpdateLock("laptop-a", "update", later(1_000)).taken);
});

test("the lock is a 0600 file written whole, and the read never gives the token", () => {
  assert.ok(takeUpdateLock("laptop-a", "update", T0).taken);
  assert.equal(statSync(updateLockPath()).mode & 0o777, 0o600);
  assert.deepEqual(Object.keys(readUpdateLock(T0)!).sort(), ["kind", "since", "station", "until"]);
  assert.deepEqual(Object.keys(updateLockField(T0).updateLock!).sort(), ["kind", "since", "station", "until"]);
});

test("the lease expires: a command that was killed does not hold the host for ever", () => {
  assert.ok(takeUpdateLock("laptop-a", "update", T0).taken);
  assert.notEqual(readUpdateLock(later(LEASE_MS - 1)), null);
  assert.equal(readUpdateLock(later(LEASE_MS)), null);
  assert.deepEqual(updateLockField(later(LEASE_MS)), {});
  const next = takeUpdateLock("laptop-b", "install", later(LEASE_MS));
  assert.ok(next.taken);
  assert.equal(readUpdateLock(later(LEASE_MS))!.station, "laptop-b");
});

test("only the taker's token gives the lock back, and an unreadable file is not a lock", () => {
  const a = takeUpdateLock("laptop-a", "update", T0);
  assert.ok(a.taken);
  assert.equal(releaseUpdateLock("f".repeat(32)), false);
  assert.notEqual(readUpdateLock(T0), null);
  assert.equal(releaseUpdateLock(a.token), true);
  assert.equal(readUpdateLock(T0), null);
  mkdirSync(dirname(updateLockPath()), { recursive: true });
  writeFileSync(updateLockPath(), "not json");
  assert.equal(readUpdateLock(T0), null);
  assert.ok(takeUpdateLock("laptop-b", "update", T0).taken);
});

test("the command takes, reads and releases; a refusal is an answer; a station that is not plain text is refused", async () => {
  const run = async (args: string[], stdin: unknown) => {
    const ctx = fakeContext();
    const code = await updateLockCommand(ctx, args, { stdin: async () => JSON.stringify(stdin) }, () => T0);
    return { code, out: ctx.out_lines.map((l) => JSON.parse(l) as Record<string, unknown>) };
  };
  const taken = await run(["take"], { station: "laptop-a", kind: "update" });
  assert.equal(taken.out[0]!.taken, true);
  const refused = await run(["take"], { station: "laptop-b", kind: "install" });
  assert.deepEqual([refused.code, refused.out[0]!.taken], [0, false]);
  assert.equal(((await run(["read"], {})).out[0]!.lock as { station: string }).station, "laptop-a");
  for (const bad of [{ station: "/etc/passwd", kind: "update" }, { station: "a\u001b[2Jb", kind: "update" }, { station: "x", kind: "reboot" }, { station: "x", kind: "update", extra: 1 }]) {
    await assert.rejects(run(["take"], bad), /Usage/);
  }
  assert.equal((await run(["release"], { token: taken.out[0]!.token })).out[0]!.released, true);
  assert.equal(((await run(["read"], {})).out[0]!.lock), null);
});

test("forge-host team update-lock needs no project, and the host announces the capability", async () => {
  const { ctx } = project(undefined, []);
  assert.equal(await cmdTeam(ctx, ["update-lock", "read"], {}), 0);
  assert.ok((await declaredCapabilities()).includes("host.update-lock"));
});

test("no container, no Pilot and no orchestrator reaches the lock: no verb of the protocol or of the containers' API names it", () => {
  const ROOT = join(import.meta.dirname, "..", "..");
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === "node_modules" ? [] : walk(join(dir, e.name))) : [join(dir, e.name)]);
  const served = [...walk(join(ROOT, "host", "src", "container-api")), ...walk(join(ROOT, "containers"))].filter((f) => /\.(ts|sh|md)$/.test(f) || /forge-[a-z-]+$/.test(f));
  assert.ok(served.length > 20);
  const hits = served.filter((f) => /update-lock|updateLock|update\.lock/.test(readFileSync(f, "utf8")));
  assert.deepEqual(hits.map((f) => relative(ROOT, f)), []);
  assert.deepEqual(Object.keys(VERBS).filter((v) => /lock/.test(v)), []);
  assert.ok(!existsSync(join(ROOT, "containers", "common", "update-lock")));
});
