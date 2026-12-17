// Niveau 2, la poussée du miroir : ce qu'elle ne fait jamais dans le clone de l'humain (règle 1 : aucun hook du clone
// ne tourne) et la borne de temps de ses commandes (règle 3 : une poussée qui pend s'arrête et le dit).
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { pushRepository, PUSH_BUDGET_MS } from "../src/services/git/mirror-push.ts";
import type { LaptopHost } from "../src/services/host/state.ts";

const host: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [], clones: { web: "/clones/web" },
};
const WEB = { name: "web", repo: "o/web", deployKey: false };
const OK: ExecRule[] = [
  { match: "for-each-ref", stdout: "refs/forge/mirror/heads/agent/T-1\n" },
  { match: "ls-remote", stdout: "ref: refs/heads/main\tHEAD\nabc\tHEAD\n" },
];

test("the push runs no hook of the human's clone: every git run there turns hooks off", async () => {
  const ctx = fakeContext({ rules: OK });
  assert.equal(await pushRepository(ctx, host, WEB, "/clones/web"), null);
  const gits = ctx.calls.filter((c) => c[0] === "git");
  // for-each-ref, update-ref (a reference-transaction hook), fetch, ls-remote, push: none without the switch.
  for (const verb of ["for-each-ref", "update-ref", "fetch", "ls-remote", "push"]) {
    const c = gits.find((g) => g.includes(verb));
    assert.ok(c, `no git ${verb} was run`);
    assert.ok(c.join(" ").includes("core.hooksPath=/dev/null"), c.join(" "));
  }
  assert.ok(gits.every((g) => g.join(" ").includes("core.hooksPath=/dev/null")), gits.map((g) => g.join(" ")).join("\n"));
});

test("every command of a push is bounded in time, and a push that is cut says it timed out", async () => {
  const ctx = fakeContext({ rules: [{ match: " push ", code: 124, timedOut: true }, ...OK] });
  const error = await pushRepository(ctx, host, WEB, "/clones/web");
  assert.match(error ?? "", /timed out/);
  assert.ok(ctx.execOptions.length > 0);
  for (const o of ctx.execOptions) assert.ok(o?.timeoutMs !== undefined && o.timeoutMs > 0 && o.timeoutMs <= PUSH_BUDGET_MS, JSON.stringify(o));
});
