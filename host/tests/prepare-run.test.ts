// Le script de préparation d'un projet joué dans chaque exécuteur à sa création (T-169), avec un faux `incus` : aucun vrai script,
// aucune attente réelle.
// Frontière (raison 1) : joué avant le jeton, les consignes et les clones ; son contenu n'atteint jamais un argument ; un échec ou
// un délai ne pose rien de forge et n'arrête que son exécuteur. Machine à états (3) : préparé / en échec. Un bug qui est arrivé
// (6) n'existe pas ; non-régression : un projet sans script se comporte comme avant, issue d'un échec des paquets comprise.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ExecRule } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { installScript, scriptRule } from "../../tests/lib/prepare-archive.ts";
import { home, project, useHome } from "../../tests/lib/control-fixture.ts";
import { cmdTeam } from "../src/commands/team/index.ts";
import { recordBase } from "../src/services/git/repo-base.ts";
import { prepareDir, prepareOutputDir } from "../src/services/config/paths.ts";
import { readPrepareOutcome } from "../src/services/project/prepare-run.ts";
import { PREPARE_KEY, prepareRefusal } from "../src/services/project/prepare-state.ts";
import { parsePrepareMark } from "../../shared/src/workstation-api/prepare-script.ts";
import { readExecutorPrepareOutput } from "../src/workstation-api/executors.ts";
import { memberStatuses } from "../src/workstation-api/reads.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";

useHome();

const E1 = "agent-executor-1";
const E2 = "agent-executor-2";
const NO_CLONE: ExecRule[] = [{ match: "-- test -d /workspace/", code: 1 }, { match: "remote get-url team", code: 2 }];
const SECRET_IN_SCRIPT = "S3CRET-THE-SCRIPT-HOLDS";
const SCRIPT = { "prepare.sh": `#!/bin/sh\necho ${SECRET_IN_SCRIPT}\n`, "tools/extra.txt": "joined file" };

const calls = (ctx: { calls: string[][] }) => ctx.calls.map((c) => c.join(" "));
const firstWith = (all: string[], part: string, from = 0) => all.findIndex((c, i) => i >= from && c.includes(part));
const mark = (fake: FakeIncus, name: string) => parsePrepareMark(fake.instances.get("agent-forge")!.get(name)?.config[PREPARE_KEY]);

// Raison 1 : le script tourne avant que le jeton, les consignes et le moindre clone soient posés ; ses fichiers sont poussés un à un
// par la porte de forge, sous un dossier fixe ; son contenu ne passe jamais dans un argument.
test("the script is played before the token, the instructions and the clones, its files pushed one by one, its text in no argument", async () => {
  const script = installScript(home, SCRIPT);
  const ran: string[] = [];
  const { fake, ctx } = project(undefined, [...NO_CLONE, scriptRule(() => ({ output: "installing…" }), ran)]);
  assert.equal(await cmdTeam(ctx, ["converge"], { hostMemory: 2 ** 40 }), 0);
  const all = calls(ctx);
  assert.deepEqual(ran, [E1, E2]);
  for (const name of [E1, E2]) {
    const run = all.findIndex((c) => c.includes(`exec ${name}`) && c.includes("forge-prepare-"));
    assert.ok(run > 0);
    // Rien de forge dans l'instance avant lui, hors ce que la création pose (le montage, la sortie réglée).
    const after = (part: string) => all.findIndex((c, i) => i > 0 && c.includes(name) && c.includes(part));
    for (const part of ["claude-token", "CLAUDE.md", " clone ", "/usr/local/bin/forge-agent", "user.name"]) {
      const at = after(part);
      assert.ok(at > run, `${part} at ${at}, the script at ${run}`);
    }
    // Les fichiers un à un, sous le dossier fixe, l'entrée en 700 et les autres en 600, à root.
    const entry = fake.files.get(`agent-forge/${name}/var/lib/forge/prepare/prepare.sh`)!;
    assert.equal(entry.content, SCRIPT["prepare.sh"]);
    assert.deepEqual([entry.mode, entry.uid, entry.gid], ["700", "0", "0"]);
    assert.equal(fake.files.get(`agent-forge/${name}/var/lib/forge/prepare/tools/extra.txt`)!.mode, "600");
    // L'état fermé : préparé, l'empreinte jouée, la durée.
    const m = mark(fake, name);
    assert.ok(m !== null && m !== "unreadable");
    assert.deepEqual([m.state, m.fingerprint, m.seconds], ["prepared", script.fingerprint, 7]);
  }
  // Son contenu n'atteint jamais un argument de commande de l'hôte (ni le texte du script, ni celui d'un fichier joint).
  assert.ok(!all.some((c) => c.includes(SECRET_IN_SCRIPT) || c.includes("joined file")));
  // Le script est lancé en root (aucun --user), par son chemin fixe, entrée fermée et délai dans l'instance.
  const run = all.find((c) => c.includes(`exec ${E1}`) && c.includes("forge-prepare-"))!;
  assert.ok(!run.includes("--user") && run.includes("/var/lib/forge/prepare/prepare.sh") && run.includes("timeout -k"), run);
});

// Raison 1 et 3 : un script qui échoue laisse l'instance sans jeton, sans consignes, sans clone, hors service ; l'autre exécuteur est préparé ;
// la convergence continue (mais ne se dit pas réussie).
test("a script that fails leaves its executor out of service with no token, instructions or clone, and the other executor is prepared", async () => {
  installScript(home, SCRIPT);
  const { fake, ctx } = project(undefined, [...NO_CLONE,
    scriptRule((n) => (n === E1 ? { code: 3, output: "boom\n\u001b[31mred\u001b[0m token=abc123", seconds: 4 } : {}))]);
  assert.equal(await cmdTeam(ctx, ["converge"], { hostMemory: 2 ** 40 }), 1);
  const down = fake.instances.get("agent-forge")!.get(E1)!;
  const bad = mark(fake, E1);
  assert.ok(bad !== null && bad !== "unreadable");
  assert.deepEqual([bad.state, bad.seconds], ["failed", 4]);
  // Hors service et démarré ; plus « à moitié créé ».
  assert.equal(down.status, "Running");
  assert.equal(down.config["user.forge.provisioning"], undefined);
  for (const key of ["claude-token", "CLAUDE.md", "api.json", "/usr/local/bin/forge-agent"]) {
    assert.ok(![...fake.files.keys()].some((k) => k.includes(`/${E1}/`) && k.includes(key)), key);
  }
  assert.ok(!calls(ctx).some((c) => c.includes(E1) && (c.includes("claude-token") || c.includes(" clone "))));
  // L'autre exécuteur est préparé et complet.
  const ok = mark(fake, E2);
  assert.ok(ok !== null && ok !== "unreadable" && ok.state === "prepared");
  assert.ok([...fake.files.keys()].some((k) => k.includes(`/${E2}/`) && k.includes("CLAUDE.md")));
  assert.ok(ctx.err_lines.some((l) => l.includes(E1) && l.includes("exited with code 3")), ctx.err_lines.join("\n"));
  // La sortie est un texte nettoyé (aucun échappement) dans un fichier de l'hôte, jamais une clé d'instance.
  const out = readFileSync(join(prepareOutputDir(), `${E1}.log`), "utf8");
  assert.ok(out.includes("boom") && !out.includes("\u001b"), JSON.stringify(out));
  assert.ok(!Object.values(down.config).some((v) => v.includes("boom")));
  assert.equal(statSync(prepareOutputDir()).mode & 0o777, 0o700);
  assert.equal(statSync(join(prepareOutputDir(), `${E1}.log`)).mode & 0o777, 0o600);
  // Une nouvelle convergence ne pose rien dans un exécuteur en échec.
  const again = project(fake, NO_CLONE).ctx;
  await cmdTeam(again, ["converge"], { hostMemory: 2 ** 40 });
  assert.ok(!calls(again).some((c) => c.includes(`file push`) && c.includes(`${E1}/`)), "no file pushed in the failed executor");
});

test("a script that never ends (the call is cut) or whose exit code does not match its line fails its executor, with a reason", async () => {
  installScript(home, SCRIPT);
  const { fake, ctx } = project(undefined, [...NO_CLONE, scriptRule((n) => (n === E1 ? { cut: true, output: "still going" } : { code: 5, wrongCode: true }))]);
  assert.equal(await cmdTeam(ctx, ["converge"], { hostMemory: 2 ** 40 }), 1);
  for (const n of [E1, E2]) {
    const m = mark(fake, n);
    assert.ok(m !== null && m !== "unreadable" && m.state === "failed", n);
  }
  assert.ok(ctx.err_lines.some((l) => l.includes(E1) && l.includes("no answer")), ctx.err_lines.join("\n"));
  assert.ok(ctx.err_lines.some((l) => l.includes(E2) && l.includes("does not match")), ctx.err_lines.join("\n"));
});

// Le résultat se lit d'après la dernière ligne au nonce, jamais d'une ligne qu'un autre texte aurait écrite.
test("the outcome is read from the last nonce line, and a timeout code counts as a timeout only once the time is reached", () => {
  const n = "forge-prepare-abc";
  assert.deepEqual(readPrepareOutcome(`out\n${n} 0 12\n`, n, 900, 0), { ok: true, seconds: 12, output: "out" });
  assert.equal(readPrepareOutcome(`out\nforge-prepare-other 0 1\n`, n, 900, 0).ok, false);
  const early = readPrepareOutcome(`${n} 124 3\n`, n, 900, 124);
  assert.ok(!early.ok && early.why.includes("code 124"));
  const late = readPrepareOutcome(`${n} 137 900\n`, n, 900, 137);
  assert.ok(!late.ok && late.why.includes("no end after 15 min"));
});

// Raison 3 : la sortie entière se lit par un verbe, bornée et nettoyée, et la lecture d'état rend sa fin pour l'exécuteur en échec.
test("the output is read whole through the verb, bounded to its last MiB and cleaned of the secrets forge handed out, its tail is in the status", async () => {
  installScript(home, SCRIPT);
  const long = `${"x".repeat(1024 * 1024)}\nthe end token=tok-test\n`;
  const { ctx } = project(undefined, [...NO_CLONE, scriptRule((n) => (n === E1 ? { code: 2, output: long } : {}))]);
  await cmdTeam(ctx, ["converge"], { hostMemory: 2 ** 40 });
  const p = loadConfig(configPath()).project!;
  const out = await readExecutorPrepareOutput(ctx, p, { executor: E1 });
  assert.ok(out.bytes <= 1024 * 1024 + 8, String(out.bytes));
  assert.ok(out.text.includes("the end") && !out.text.includes("tok-test"));
  assert.equal(out.state, "failed");
  await assert.rejects(() => readExecutorPrepareOutput(ctx, p, { executor: "agent-executor-9" }), /not an executor/);
  // La lecture d'état : la fin (16 Kio au plus) d'un exécuteur en échec, et rien d'un préparé.
  const { members } = await memberStatuses(ctx, p, null, undefined, { marks: true });
  const failed = members.find((m) => m.name === E1)!.prepare!;
  assert.equal(failed.state, "failed");
  assert.ok(failed.tail !== undefined && Buffer.byteLength(failed.tail) <= 16 * 1024 + 8 && failed.tail.includes("the end"));
  assert.equal(members.find((m) => m.name === E2)!.prepare!.tail, undefined);
  assert.equal(members.find((m) => m.name === "agent-control")!.prepare, undefined);
});

// Raison 3 : refus d'attribution et de CI d'un exécuteur hors service ou à refaire ; une clé abîmée refuse aussi.
test("a failed or to-redo executor is refused a mission; a prepared or unmarked one is not", () => {
  const key = (v: unknown) => ({ [PREPARE_KEY]: JSON.stringify(v) });
  const fp = "a".repeat(64);
  assert.equal(prepareRefusal(E1, {}), null);
  assert.equal(prepareRefusal(E1, key({ state: "prepared", fingerprint: fp, at: "t", seconds: 1 })), null);
  assert.match(prepareRefusal(E1, key({ state: "failed", fingerprint: fp, at: "t", seconds: 1 }))!, /out of service/);
  assert.match(prepareRefusal(E1, key({ state: "redo", fingerprint: null, at: "t", seconds: 0 }))!, /waits to be redone/);
  assert.match(prepareRefusal(E1, { [PREPARE_KEY]: "{not json" })!, /unreadable/);
});

// Non-régression : un projet sans script se comporte comme avant. Aucune clé, aucun exécutable lancé, rien dans /var/lib/forge/prepare.
test("a project without a script plays nothing, records nothing and leaves the instructions as before", async () => {
  const { fake, ctx } = project(undefined, NO_CLONE);
  assert.equal(await cmdTeam(ctx, ["converge"], { hostMemory: 2 ** 40 }), 0);
  assert.ok(!calls(ctx).some((c) => c.includes("forge-prepare-") || c.includes("/var/lib/forge/prepare")));
  for (const n of [E1, E2]) {
    assert.equal(fake.instances.get("agent-forge")!.get(n)!.config[PREPARE_KEY], undefined);
    const md = fake.files.get(`agent-forge/${n}/home/aiuser/.claude/CLAUDE.md`)!.content;
    assert.ok(!md.includes("Préparé par le script"));
  }
  assert.deepEqual(readdirSync(home).filter((n) => n === "prepare"), []);
  assert.equal(prepareDir().startsWith(home), true);
});

// Raison 3 (consignes) : l'exécuteur préparé le sait, le Pilote ne reçoit pas de consigne de plus (il ne serait pas marqué « à relancer »).
test("the executor's instructions say it was prepared by the project's script, and the Pilot's are the same with or without a script", async () => {
  const none = project(undefined, NO_CLONE);
  await cmdTeam(none.ctx, ["converge"], { hostMemory: 2 ** 40 });
  const pilotBefore = none.fake.files.get("agent-forge/agent-control/home/aiuser/.claude/CLAUDE.md")!.content;
  const script = installScript(home, SCRIPT);
  const { fake, ctx } = project(undefined, [...NO_CLONE, scriptRule(() => ({}))]);
  await cmdTeam(ctx, ["converge"], { hostMemory: 2 ** 40 });
  const md = fake.files.get(`agent-forge/${E1}/home/aiuser/.claude/CLAUDE.md`)!.content;
  assert.ok(md.includes("Préparé par le script du projet") && md.includes(script.fingerprint.slice(0, 12)));
  assert.equal(fake.files.get("agent-forge/agent-control/home/aiuser/.claude/CLAUDE.md")!.content, pilotBefore);
});

// Raison 3 : l'attribution d'une mission par la main de l'humain refuse un exécuteur hors service ou à refaire, et n'écrit aucune mission.
test("assign refuses an out-of-service or to-redo executor and writes no mission", async () => {
  const fake = FakeIncus.withRuntime({ proxy: true });
  fake.addInstance("agent-forge", "agent-control", { status: "Running", config: { "user.forge.role": "control" } });
  const fp = "e".repeat(64);
  for (const [n, state] of [[E1, "failed"], [E2, "redo"]] as const) {
    fake.addInstance("agent-forge", n, { status: "Running", config: { "user.forge.role": "executor", [PREPARE_KEY]: JSON.stringify({ state, fingerprint: fp, at: "t", seconds: 1 }) } });
  }
  const { ctx } = project(fake, [{ match: "rev-parse --verify --quiet refs/remotes/team/agent/T-3.1", code: 1 }, { match: "rev-parse --verify --quiet refs/heads/agent/T-3.1", code: 1 }]);
  recordBase("api", "main");
  for (const [n, why] of [[E1, /out of service/], [E2, /waits to be redone/]] as const) {
    await assert.rejects(() => cmdTeam(ctx, ["assign", n, "T-3.1"], { repository: "api", stdin: async () => "do it" }), why);
    assert.equal(fake.instances.get("agent-forge")!.get(n)!.config["user.forge.mission"], undefined);
  }
});
