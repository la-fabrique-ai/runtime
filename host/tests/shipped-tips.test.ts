// T-182 : le dernier sommet signé que l'hôte garde de chaque branche livrée. Il est écrit par la livraison de l'humain
// (`forge-host team shipped`, par SSH) et lu par `shipped-tips` ; aucun conteneur, ni le Pilote, ni l'orchestrateur ne
// l'écrit, ne le change ni ne le lit (règle 1 : une voie d'entrée, un test).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { cmdTeam } from "../src/commands/team/index.ts";
import { parseMissionRequest } from "../src/container-api/missions.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";
import { shippedTipsPath } from "../src/services/git/shipped-tips.ts";
import { inControl, project, useHome } from "../../tests/lib/control-fixture.ts";

useHome();

const A = "a".repeat(40);
const B = "b".repeat(40);
const prs = [{ subtask: "T-1.1", url: "https://github.com/o/web/pull/1" }, { subtask: "T-1.2", url: "https://github.com/o/web/pull/2" }];
const client = "/opt/forge/containers/control/src/human-client.ts";
const channel = (reply: object, code = 0) => [
  { match: "id -u forge-orch", stdout: "1002\n" }, { match: "id -g forge-orch", stdout: "1002\n" },
  { match: client, code, stdout: `${JSON.stringify(reply)}\n`, ...(code === 0 ? {} : { stderr: "refused\n" }) },
];
const shipped = (payload: unknown, rules = channel({ ok: true })) => {
  const { ctx } = project(inControl(), rules);
  return { ctx, run: () => cmdTeam(ctx, ["shipped", "T-1"], { stdin: async () => JSON.stringify(payload) }) };
};
const tipsOf = (branches: string[]) => {
  const { ctx } = project(inControl(), []);
  const out: string[] = [];
  ctx.out = (l: string) => void out.push(l);
  return { ctx, out, run: () => cmdTeam(ctx, ["shipped-tips"], { stdin: async () => JSON.stringify(branches) }) };
};

test("a delivery the channel accepts leaves the last signed tip of each branch, with its moment; the channel never sees the tips", async () => {
  const s = shipped({ prs, tips: [{ branch: "agent/T-1.1", tip: A }, { branch: "agent/T-1.2", tip: B }] });
  assert.equal(await s.run(), 0);
  const i = s.ctx.calls.findIndex((c) => c.includes(client));
  assert.deepEqual(JSON.parse(s.ctx.execOptions[i]!.input!), { op: "shipped", id: "T-1", prs });
  const kept = JSON.parse(readFileSync(shippedTipsPath(), "utf8")) as { tips: Record<string, { tip: string; at: string }> };
  assert.deepEqual(Object.entries(kept.tips).map(([b, v]) => [b, v.tip]), [["agent/T-1.1", A], ["agent/T-1.2", B]]);
  assert.ok(!Number.isNaN(Date.parse(kept.tips["agent/T-1.1"]!.at)));
  assert.equal(statSync(shippedTipsPath()).mode & 0o777, 0o600);
  // A later delivery replaces the tip of a branch and keeps the others: one tip per branch, no history.
  const again = shipped({ prs, tips: [{ branch: "agent/T-1.1", tip: B }] });
  assert.equal(await again.run(), 0);
  const read = tipsOf(["agent/T-1.1", "agent/T-1.2"]);
  assert.equal(await read.run(), 0);
  const answer = JSON.parse(read.out.at(-1)!) as { tips: Record<string, { tip: string }> };
  assert.deepEqual(Object.entries(answer.tips).map(([b, v]) => [b, v.tip]), [["agent/T-1.1", B], ["agent/T-1.2", B]]);
});

test("a delivery the channel refuses keeps nothing", async () => {
  const before = existsSync(shippedTipsPath()) ? readFileSync(shippedTipsPath(), "utf8") : null;
  const s = shipped({ prs, tips: [{ branch: "agent/T-1.1", tip: "c".repeat(40) }] }, channel({ ok: false, error: "T-1 is dev: only a reviewed ticket is shipped" }, 1));
  assert.equal(await s.run(), 1);
  assert.equal(existsSync(shippedTipsPath()) ? readFileSync(shippedTipsPath(), "utf8") : null, before);
});

test("a tip that is badly formed, off agent/, of a branch the delivery does not name, or twice: refused before the channel, nothing kept", async () => {
  const before = existsSync(shippedTipsPath()) ? readFileSync(shippedTipsPath(), "utf8") : null;
  const bad: unknown[] = [
    [{ branch: "agent/T-1.1", tip: "abc" }],
    [{ branch: "agent/T-1.1", tip: A.toUpperCase() }],
    [{ branch: "agent/T-1.1", tip: `${A}\n` }],
    [{ branch: "agent/T-1.1", tip: "a".repeat(64) }],
    [{ branch: "main", tip: A }],
    [{ branch: "agent/../main", tip: A }],
    [{ branch: "refs/heads/agent/T-1.1", tip: A }],
    [{ branch: "agent/T-9.1", tip: A }],
    [{ branch: "agent/T-1.1", tip: A }, { branch: "agent/T-1.1", tip: B }],
    [{ branch: "agent/T-1.1", tip: A, extra: 1 }],
    { "agent/T-1.1": A },
    "x",
  ];
  for (const tips of bad) {
    const s = shipped({ prs, tips });
    await assert.rejects(s.run(), /tips must be/);
    assert.ok(!s.ctx.calls.some((c) => c.includes(client)), JSON.stringify(tips));
  }
  assert.equal(existsSync(shippedTipsPath()) ? readFileSync(shippedTipsPath(), "utf8") : null, before);
});

test("the read answers only the branches asked, and refuses a name that is not a branch of the project", async () => {
  const s = shipped({ prs, tips: [{ branch: "agent/T-1.1", tip: A }] });
  assert.equal(await s.run(), 0);
  const read = tipsOf(["agent/T-1.1", "agent/T-5.1"]);
  assert.equal(await read.run(), 0);
  assert.deepEqual(Object.keys((JSON.parse(read.out.at(-1)!) as { tips: object }).tips), ["agent/T-1.1"]);
  for (const names of [["main"], ["agent/T-1.1", "agent/T-1.1"], ["agent/T-1.1;id"], ["../agent/T-1.1"], [A]]) {
    await assert.rejects(tipsOf(names).run(), /JSON array of agent\/<sub-task> branches/, JSON.stringify(names));
  }
});

// Les voies d'entrée vers ce que l'hôte garde. Le fichier est dans le dossier de données de l'hôte : seules deux
// commandes de l'humain (lancées par SSH) le touchent, et rien d'autre dans le code de l'hôte ne l'importe.
test("an agent, through the containers' API, has no verb that writes, changes or reads the tips", () => {
  for (const kind of ["control", "executor"] as const) {
    for (const op of ["shipped", "shipped-tips", "shipped-tip", "tips", "record-tip", "ticket.shipped"]) {
      assert.throws(() => parseMissionRequest(JSON.stringify({ op, id: "T-1", prs, tips: [{ branch: "agent/T-1.1", tip: A }] }), kind, []), /is not a verb/, `${kind} ${op}`);
    }
  }
});

test("the protocol of the workstation (hello's verbs) has no verb that writes or reads the tips: only the human's SSH commands do", () => {
  for (const verb of Object.keys(VERBS)) assert.doesNotMatch(verb, /shipped|tip/, verb);
});

test("only the two commands of the human reach the file of the tips", () => {
  const src = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
  const files: string[] = [];
  const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts")) files.push(p); } };
  walk(src);
  const users = files.filter((f) => /shipped-tips\.ts["']/.test(readFileSync(f, "utf8"))).map((f) => relative(src, f).split(sep).join("/")).sort();
  assert.deepEqual(users, ["commands/team/index.ts", "commands/team/shipped-tips.ts", "commands/team/shipped.ts"]);
 
});

test("the host announces the capability that goes with the field and the read", async () => {
  assert.ok((await declaredCapabilities()).includes("git.shipped-tip"));
});

test("a file of tips the host cannot read does not undo a delivery the channel accepted: it is said, the exit is 0", async () => {
  const saved = existsSync(shippedTipsPath()) ? readFileSync(shippedTipsPath(), "utf8") : null;
  mkdirSync(dirname(shippedTipsPath()), { recursive: true });
  writeFileSync(shippedTipsPath(), "not json");
  try {
    const s = shipped({ prs, tips: [{ branch: "agent/T-1.1", tip: A }] });
    assert.equal(await s.run(), 0);
    assert.ok(s.ctx.err_lines.some((l) => l.includes("could not keep")), s.ctx.err_lines.join("\n"));
  } finally {
    if (saved === null) rmSync(shippedTipsPath(), { force: true }); else writeFileSync(shippedTipsPath(), saved);
  }
});
