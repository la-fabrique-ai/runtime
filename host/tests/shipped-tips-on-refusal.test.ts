// T-198 : le sommet que le poste a poussé est gardé même quand le geste « livré » est refusé ; la réponse dit lequel des
// deux a eu lieu ; un appel de sommets seuls ne touche pas au canal. Contrat entre le poste et l'hôte (règle 2) et bug arrivé
// (T-180 : un geste refusé ne gardait rien, règle 6).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { cmdTeam } from "../src/commands/team/index.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { shippedTipsPath } from "../src/services/git/shipped-tips.ts";
import { inControl, project, useHome } from "../../tests/lib/control-fixture.ts";

useHome();

const A = "a".repeat(40);
const B = "b".repeat(40);
const prs = [{ subtask: "T-1.1", url: "https://github.com/o/web/pull/1" }];
const client = "/opt/forge/containers/control/src/human-client.ts";
const channel = (reply: object, code = 0) => [
  { match: "id -u forge-orch", stdout: "1002\n" }, { match: "id -g forge-orch", stdout: "1002\n" },
  { match: client, code, stdout: `${JSON.stringify(reply)}\n`, ...(code === 0 ? {} : { stderr: "refused\n" }) },
];
const shipped = (payload: unknown, rules = channel({ ok: true })) => {
  const { ctx } = project(inControl(), rules);
  const out: string[] = [];
  ctx.out = (l: string) => void out.push(l);
  return { ctx, out, run: () => cmdTeam(ctx, ["shipped", "T-1"], { stdin: async () => JSON.stringify(payload) }) };
};
const kept = (): Record<string, string> => {
  if (!existsSync(shippedTipsPath())) return {};
  const all = JSON.parse(readFileSync(shippedTipsPath(), "utf8")) as { tips: Record<string, { tip: string }> };
  return Object.fromEntries(Object.entries(all.tips).map(([b, v]) => [b, v.tip]));
};

test("a delivery the channel refuses keeps the tip all the same, exits 1 and says marked:false with the count", async () => {
  const s = shipped({ prs, tips: [{ branch: "agent/T-1.1", tip: A }] }, channel({ ok: false, error: "T-1 is dev: only a reviewed ticket is shipped" }, 1));
  assert.equal(await s.run(), 1);
  assert.deepEqual(JSON.parse(s.out.at(-1)!), { marked: false, tips: 1 });
  assert.equal(kept()["agent/T-1.1"], A);
});

test("a delivery the channel accepts says marked:true; a later one replaces the tip of the branch", async () => {
  const s = shipped({ prs, tips: [{ branch: "agent/T-1.1", tip: B }] });
  assert.equal(await s.run(), 0);
  assert.deepEqual(JSON.parse(s.out.at(-1)!), { marked: true, tips: 1 });
  assert.equal(kept()["agent/T-1.1"], B);
});

test("a call that carries tips only keeps them without calling the channel, and says marked:false", async () => {
  const s = shipped({ tips: [{ branch: "agent/T-1.2", tip: A }, { branch: "agent/T-1.3", tip: B }] });
  assert.equal(await s.run(), 0);
  assert.ok(!s.ctx.calls.some((c) => c.includes(client)));
  assert.deepEqual(JSON.parse(s.out.at(-1)!), { marked: false, tips: 2 });
  assert.equal(kept()["agent/T-1.3"], B);
});

test("a call without pull requests refuses a branch of another ticket, a malformed tip, a duplicate, and alignments: nothing kept, no channel", async () => {
  const before = JSON.stringify(kept());
  const bad: unknown[] = [
    { tips: [{ branch: "agent/T-2.1", tip: A }] },
    { prs: [{ subtask: "T-2.1", url: "https://github.com/o/web/pull/9" }], tips: [{ branch: "agent/T-2.1", tip: A }] },
    { tips: [{ branch: "agent/T-10.1", tip: A }] },
    { tips: [{ branch: "main", tip: A }] },
    { tips: [{ branch: "agent/T-1.4", tip: A.toUpperCase() }] },
    { tips: [{ branch: "agent/T-1.4", tip: "a".repeat(39) }] },
    { tips: [{ branch: "agent/T-1.4", tip: A }, { branch: "agent/T-1.4", tip: B }] },
    { tips: [{ branch: "agent/T-1.4", tip: A, extra: 1 }] },
    { prs: [], tips: [{ branch: "agent/T-1.4", tip: A }], alignments: [] },
    { alignments: [] },
    {},
  ];
  for (const payload of bad) {
    const s = shipped(payload);
    await assert.rejects(s.run(), /forge team shipped/, JSON.stringify(payload));
    assert.ok(!s.ctx.calls.some((c) => c.includes(client)));
  }
  assert.equal(JSON.stringify(kept()), before);
});

test("an older call (no tips field) answers nothing new and keeps nothing; the capability is announced next to the old one", async () => {
  const before = JSON.stringify(kept());
  const s = shipped(prs);
  assert.equal(await s.run(), 0);
  assert.deepEqual(s.out, []);
  assert.equal(JSON.stringify(kept()), before);
  const caps = await declaredCapabilities();
  assert.ok(caps.includes("git.shipped-tip-on-refusal") && caps.includes("git.shipped-tip"));
});

test("an empty delivery without tips still goes to the channel, which judges it", async () => {
  const s = shipped({ prs: [] }, channel({ ok: false, error: "no pull request" }, 1));
  assert.equal(await s.run(), 1);
  assert.ok(s.ctx.calls.some((c) => c.includes(client)));
});
