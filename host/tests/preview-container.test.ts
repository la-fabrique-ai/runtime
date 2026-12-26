// Le container d'aperçu du projet (spec 2026-12-14-host-preview-design.md, §4) :
// ce qu'il reçoit et ne reçoit pas, son état propre, sa reconstruction, son arrêt.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { home, RULES, useHome } from "../../tests/lib/control-fixture.ts";
import { cmdTeam } from "../src/commands/team/index.ts";
import { repoOriginMirror, repoTeamMirror } from "../src/services/project/project.ts";
import { PREVIEW, PREVIEW_SPEC_KEY } from "../src/services/project/provision.ts";

useHome();

const ENV_PATH = "/home/aiuser/.config/forge/env";

function previewProject(executors: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify({
    project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1, ...executors }, ...extra },
  }));
  for (const dir of [repoOriginMirror("web"), repoTeamMirror("web")]) mkdirSync(dir, { recursive: true });
}

function host(): FakeIncus {
  const fake = FakeIncus.withRuntime({ proxy: true });
  fake.addInstance("agent-forge", "agent-control", { status: "Running", config: { "user.forge.role": "control" } });
  return fake;
}

const preview = (fake: FakeIncus) => fake.instances.get("agent-forge")!.get(PREVIEW);
const flat = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.map((c) => c.join(" "));

// Raison 1 : le code des agents tourne là, sans aucun pouvoir d'un exécuteur. Ni connexion d'agent, ni
// identité git, ni socket de l'API ; le rôle `preview` ; les miroirs en lecture seule ; un container, même
// quand les exécuteurs sont des VM (le profil des VM ouvre le port de l'API des containers).
test("the preview container gets the mirrors read-only and nothing of an executor's powers, and is never a VM", async () => {
  previewProject({ kind: "vm" });
  const fake = host();
  const ctx = fakeContext({ incus: fake, rules: RULES });
  assert.equal(await cmdTeam(ctx, ["preview", "start"]), 0);
  const c = preview(fake)!;
  assert.equal(c.vm, undefined);
  assert.deepEqual(c.profiles, ["agent-forge"]);
  assert.equal(c.config["user.forge.role"], "preview");
  assert.equal(c.config["limits.memory"], "2GiB");
  assert.equal(c.devices["forge-api"], undefined);
  for (const d of ["origin-web", "team-web"]) assert.equal(c.devices[d]?.readonly, "true", d);
  assert.deepEqual(Object.keys(c.devices).sort(), ["eth0", "origin-web", "team-web"]);
  // Trois fichiers de forge seulement, sans aucune clé : le lanceur des étapes et des services, le relais des ports et
  // le poseur d'environnement ; plus, sous /etc, les réglages du proxy que reçoit tout container.
  const pushed = [...fake.files.keys()].filter((k) => k.startsWith(`agent-forge/${PREVIEW}/`) && !k.startsWith(`agent-forge/${PREVIEW}/etc/`));
  assert.deepEqual(pushed.sort(), [`agent-forge/${PREVIEW}/usr/local/bin/forge-pipe`, `agent-forge/${PREVIEW}/usr/local/bin/forge-preview-env`, `agent-forge/${PREVIEW}/usr/local/bin/forge-preview-run`]);
  // Aucune commande d'un exécuteur : ni identité git, ni connexion d'agent, ni client de l'API, ni plugin.
  // (Le script du proxy, que tout container reçoit, nomme ~/.claude.json pour y régler Chrome seulement s'il y existe.)
  const execs = flat(ctx).filter((c) => (c.includes(`exec ${PREVIEW}`) || c.includes(`file push`)) && !c.includes("# >>> forge-proxy"));
  assert.ok(!execs.some((c) => /git config --global|\.claude|claude plugin|codex|opencode|\/usr\/local\/bin\/forge-team/.test(c)), execs.join("\n"));
  assert.equal(c.status, "Running");
});

// Raison 1 : l'aperçu n'a que la règle du proxy et du DHCP, quel que soit le réglage de la liste : l'ACL propre sur sa
// carte réseau, sans marqueur (la carte dit tout).
test("the preview container gets its own rule, the proxy and DHCP, whatever the list setting", async () => {
  for (const strict of [true, false]) {
    previewProject({ strict });
    const fake = host();
    assert.equal(await cmdTeam(fakeContext({ incus: fake, rules: RULES }), ["preview", "start"]), 0);
    const c = preview(fake)!;
    assert.equal(c.devices.eth0?.["security.acls"], "forge-egress-strict");
    assert.equal(c.devices.eth0?.["security.acls.default.egress.action"], "reject");
    assert.equal(c.config["user.forge.egress"], undefined);
  }
});

// Raison 1 : chaque aperçu repart de l'état propre ; ce qu'un aperçu a écrit n'atteint pas le suivant. Le fichier
// d'environnement des exécuteurs n'est jamais donné à l'aperçu (T-46) : ses valeurs sont celles de l'exécuteur ; le projet
// qui s'en servait est prévenu.
test("each start restores the clean state, and never gives the executors' environment file to the preview", async () => {
  const env = join(home, "executors.env");
  writeFileSync(env, "DATABASE_URL=postgres://test\n");
  chmodSync(env, 0o600);
  previewProject({ env });
  const fake = host();
  assert.equal(await cmdTeam(fakeContext({ incus: fake, rules: RULES }), ["preview", "start"]), 0);
  const pushedEnv = () => fake.files.get(`agent-forge/${PREVIEW}${ENV_PATH}`);
  assert.equal(pushedEnv(), undefined);
  // Ce que le code d'un ticket laisse : un fichier, une clé changée.
  fake.files.set(`agent-forge/${PREVIEW}/home/aiuser/.npmrc`, { content: "registry=x", uid: "1001", gid: "1001", mode: "644" });
  preview(fake)!.config["limits.memory"] = "64GiB";
  const ctx = fakeContext({ incus: fake, rules: RULES });
  assert.equal(await cmdTeam(ctx, ["preview", "start"]), 0);
  assert.equal(fake.files.get(`agent-forge/${PREVIEW}/home/aiuser/.npmrc`), undefined);
  assert.equal(preview(fake)!.config["limits.memory"], "2GiB");
  assert.equal(pushedEnv(), undefined);
  // Rien n'est reconstruit : le container est restauré, pas recréé.
  assert.ok(!flat(ctx).some((c) => / (launch|delete) /.test(c)), flat(ctx).join("\n"));
});

// Raison 3 : un réglage changé (la mémoire, le mode strict, les dépôts, l'image) reconstruit le container ;
// un container dont la construction n'a pas fini aussi.
test("a changed setting, or an unfinished build, rebuilds the preview container", async () => {
  previewProject();
  const fake = host();
  assert.equal(await cmdTeam(fakeContext({ incus: fake, rules: RULES }), ["preview", "start"]), 0);
  const before = preview(fake)!.config[PREVIEW_SPEC_KEY];
  previewProject({}, { preview: { memory: "3GiB" } });
  const ctx = fakeContext({ incus: fake, rules: RULES });
  assert.equal(await cmdTeam(ctx, ["preview", "start"]), 0);
  assert.ok(flat(ctx).some((c) => c.includes(`delete ${PREVIEW}`)) && flat(ctx).some((c) => c.includes(`launch agent-base ${PREVIEW}`)), flat(ctx).join("\n"));
  assert.equal(preview(fake)!.config["limits.memory"], "3GiB");
  assert.notEqual(preview(fake)!.config[PREVIEW_SPEC_KEY], before);

  preview(fake)!.config["user.forge.provisioning"] = PREVIEW;
  const again = fakeContext({ incus: fake, rules: RULES });
  assert.equal(await cmdTeam(again, ["preview", "start"]), 0);
  assert.ok(flat(again).some((c) => c.includes(`launch agent-base ${PREVIEW}`)), flat(again).join("\n"));
});

// Raison 1 : un aperçu d'avant (carte ouverte du profil, sans l'étiquette de la règle propre) est reconstruit, et un aperçu de
// ce rôle qui serait une VM l'est en container.
test("an old open preview is rebuilt behind the proxy, and a VM preview is rebuilt as a container", async () => {
  previewProject();
  const fake = host();
  assert.equal(await cmdTeam(fakeContext({ incus: fake, rules: RULES }), ["preview", "start"]), 0);
  // The preview of before: its descriptor did not say where it goes out, and its eth0 was the profile's.
  const old = preview(fake)!;
  const spec = JSON.parse(old.config[PREVIEW_SPEC_KEY]);
  delete spec.egress;
  old.config[PREVIEW_SPEC_KEY] = JSON.stringify(spec);
  delete old.devices.eth0;
  assert.equal(await cmdTeam(fakeContext({ incus: fake, rules: RULES }), ["preview", "start"]), 0);
  assert.equal(preview(fake)!.devices.eth0?.["security.acls"], "forge-egress-strict");

  preview(fake)!.vm = true;
  const ctx = fakeContext({ incus: fake, rules: RULES });
  assert.equal(await cmdTeam(ctx, ["preview", "start"]), 0);
  assert.equal(preview(fake)!.vm, undefined);
  assert.ok(flat(ctx).some((c) => c.includes(`delete ${PREVIEW}`)), flat(ctx).join("\n"));
});

// Raison 4 : une instance de ce nom qui n'est pas l'aperçu de forge n'est ni supprimée ni arrêtée.
test("an instance named agent-preview with another role is refused and left untouched", async () => {
  previewProject();
  const fake = host();
  fake.addInstance("agent-forge", PREVIEW, { status: "Running", config: { "user.forge.role": "executor" } });
  const ctx = fakeContext({ incus: fake, rules: RULES });
  await assert.rejects(() => cmdTeam(ctx, ["preview", "start"]), /not forge's preview container/);
  assert.equal(await cmdTeam(ctx, ["preview", "stop"]), 0);
  assert.equal(preview(fake)!.status, "Running");
  assert.ok(!flat(ctx).some((c) => / (stop|delete|snapshot|launch) /.test(c) && c.includes(PREVIEW)), flat(ctx).join("\n"));
});

// Raison 5 : stop arrête l'aperçu qui tourne.
test("stop stops the running preview", async () => {
  previewProject();
  const fake = host();
  assert.equal(await cmdTeam(fakeContext({ incus: fake, rules: RULES }), ["preview", "start"]), 0);
  assert.equal(await cmdTeam(fakeContext({ incus: fake, rules: RULES }), ["preview", "stop"]), 0);
  assert.equal(preview(fake)!.status, "Stopped");
});
