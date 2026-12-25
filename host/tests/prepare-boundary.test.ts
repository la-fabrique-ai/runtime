// Ce que le script de préparation d'un projet ne doit pas pouvoir faire (T-169) : un agent ne l'écrit, ne le retire ni ne le lance
// par aucun verbe ; aucun container ne monte son dossier ; l'envoi se fait par la commande de l'hôte, hors bornes refusé.
// Frontière (raison 1), un cas par voie d'entrée ; contrat (raison 2) : la capacité, l'effet par exécuteur.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";
import { PREPARE_BOUNDS } from "../../shared/src/workstation-api/prepare-script.ts";
import { writeArchive } from "../../shared/src/workstation-api/briefs-archive.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { installScript, scriptRule } from "../../tests/lib/prepare-archive.ts";
import { home, project, RULES, useHome } from "../../tests/lib/control-fixture.ts";
import { cmdTeam } from "../src/commands/team/index.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { prepareDir } from "../src/services/config/paths.ts";
import { readPrepareScript } from "../src/services/project/prepare-script.ts";
import { mkdirSync, writeFileSync } from "node:fs";

useHome();

const ROOT = join(import.meta.dirname, "..", "..");
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? (e.name === "node_modules" ? [] : walk(join(dir, e.name))) : [join(dir, e.name)]);

// Les seuls fichiers qui écrivent ou retirent le dossier du script : la commande de l'hôte et son stockage.
const WRITERS = new Set(["host/src/commands/team/prepare.ts", "host/src/services/project/prepare-script.ts"]);
const WRITES = /installPrepareArchive|removePrepareScript|prepare-push|prepare-remove/;

test("no verb of the agents (the API of the executors, the channel of the control, the Pilot) writes, removes or starts the script", () => {
  // Le code que servent les agents : l'API de l'hôte pour les containers, le programme du contrôle et de l'orchestrateur, les outils poussés dans chaque instance.
  const served = [...walk(join(ROOT, "host", "src", "container-api")), ...walk(join(ROOT, "containers"))]
    .filter((f) => /\.(ts|sh|md)$/.test(f) || /forge-[a-z-]+$/.test(f));
  assert.ok(served.length > 20);
  const hits = served.filter((f) => WRITES.test(readFileSync(f, "utf8")) || /prepareDir\(/.test(readFileSync(f, "utf8")));
  assert.deepEqual(hits.map((f) => relative(ROOT, f)), []);
  // Et l'hôte : seules la commande et son stockage écrivent le dossier.
  const writers = walk(join(ROOT, "host", "src")).filter((f) => WRITES.test(readFileSync(f, "utf8")) && !f.endsWith(".capabilities.ts"));
  assert.deepEqual(writers.map((f) => relative(ROOT, f)).filter((f) => !WRITERS.has(f) && f !== "host/src/services/project/project.ts" && f !== "host/src/commands/team/index.ts" && f !== "host/src/services/project/prepare-redo.ts"), []);
});

test("the protocol has one read verb for the script's output and no verb that writes, removes or plays it", () => {
  const prepare = Object.entries(VERBS).filter(([name]) => /prepare/.test(name)).filter(([name]) => name !== "ticket.prepare");
  assert.deepEqual(prepare.map(([name, spec]) => [name, spec.kind]), [["executor.prepare-output", "read"]]);
});

test("no container mounts the script folder or the configuration folder, and the host announces the capability", async () => {
  installScript(home, { "prepare.sh": "#!/bin/sh\n" });
  const { fake, ctx } = project(undefined, [{ match: "-- test -d /workspace/", code: 1 }, { match: "remote get-url team", code: 2 }, scriptRule(() => ({}))]);
  assert.equal(await cmdTeam(ctx, ["converge"], { hostMemory: 2 ** 40 }), 0);
  const sources = [...fake.instances.get("agent-forge")!.values()].flatMap((i) => Object.values(i.devices).map((d) => d.source ?? ""));
  assert.ok(sources.length > 5);
  assert.deepEqual(sources.filter((s) => s.startsWith(prepareDir()) || s.startsWith(join(home, "agent-forge")) || s.includes("/prepare")), []);
  assert.ok((await declaredCapabilities()).includes("project.prepare"));
});

// Une archive d'un poste : forge team prepare-push la lit sur stdin, le dossier est remplacé, l'effet dit par exécuteur.
function tarOf(files: Record<string, string | Buffer>): Buffer {
  const src = join(home, `send-${Math.random()}`);
  for (const [p, data] of Object.entries(files)) {
    mkdirSync(join(src, p, ".."), { recursive: true });
    writeFileSync(join(src, p), data);
  }
  const out = join(home, `${Math.random()}.tar`);
  writeArchive(out, src, Object.keys(files));
  return readFileSync(out);
}
const lastJson = (ctx: { out_lines: string[] }) => JSON.parse(ctx.out_lines.at(-1)!) as { fingerprint: string | null; previous: string | null; files: number; executors: { executor: string; effect: string }[] };

test("prepare-push replaces the folder and says what became of each executor; a folder over the bounds is refused whole", async () => {
  const fake = FakeIncus.withRuntime({ proxy: true });
  fake.addInstance("agent-forge", "agent-control", { status: "Running", config: { "user.forge.role": "control" } });
  for (const n of [1, 2]) fake.addInstance("agent-forge", `agent-executor-${n}`, { status: "Running", config: { "user.forge.role": "executor" } });
  const ctx = fakeContext({ incus: fake, rules: [...RULES, { match: "-- test -d /workspace/", code: 1 }, { match: "remote get-url team", code: 2 }, scriptRule(() => ({}))] });
  assert.equal(await cmdTeam(ctx, ["prepare-push"], { stdinBytes: async () => tarOf({ "prepare.sh": "#!/bin/sh\n" }), hostMemory: 2 ** 40 }), 0);
  const first = lastJson(ctx);
  assert.equal(first.previous, null);
  assert.equal(first.fingerprint, readPrepareScript()!.fingerprint);
  assert.deepEqual(first.executors.map((e) => e.effect), ["redone", "redone"]);
  // Hors bornes : refusé en entier, le dossier d'avant reste.
  const tooBig = tarOf({ "prepare.sh": Buffer.alloc(PREPARE_BOUNDS.fileBytes + 1) as unknown as string });
  await assert.rejects(() => cmdTeam(ctx, ["prepare-push"], { stdinBytes: async () => tooBig }), /larger than 1 MiB/);
  assert.equal(readPrepareScript()!.fingerprint, first.fingerprint);
  assert.equal(statSync(prepareDir()).mode & 0o777, 0o700);
  // Le même dossier renvoyé : rien à refaire.
  assert.equal(await cmdTeam(ctx, ["prepare-push"], { stdinBytes: async () => tarOf({ "prepare.sh": "#!/bin/sh\n" }) }), 0);
  assert.deepEqual(lastJson(ctx).executors.map((e) => e.effect), ["unchanged", "unchanged"]);
  // Le retirer : les exécuteurs qui l'avaient joué sont refaits, sans script.
  assert.equal(await cmdTeam(ctx, ["prepare-remove"], { hostMemory: 2 ** 40 }), 0);
  assert.deepEqual(lastJson(ctx).executors.map((e) => e.effect), ["redone", "redone"]);
  assert.equal(readPrepareScript(), null);
});
