// The guards of what forge puts in a project container: a plugin from an
// unknown marketplace is refused, and the settings say only what the
// container's kit asks for.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { fakeContext, type ExecRule } from "./lib/fake-context.ts";
import { FakeIncus } from "./lib/fake-incus.ts";
import { INSTANCE_MARK, installAgentFiles, requirePlugins, type AgentFiles } from "../host/src/services/project/agent-files.ts";
import { AIUSER_SOCKET } from "../host/src/container-api/access.ts";
import { referenceKit } from "../host/src/services/project/reference-kit.ts";
import { MISSION_DIR } from "../containers/control/src/orchestrator/instruction.ts";

beforeEach(() => {
  process.env.FORGE_REPO_DIR = process.cwd();
  process.env.FORGE_API_RUNTIME = "/run/user/1000/forge-api";
});
afterEach(() => {
  delete process.env.FORGE_REPO_DIR;
  delete process.env.FORGE_API_RUNTIME;
});

const NAME = "agent-executor-1";

function setup(rules: ExecRule[]) {
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", NAME, { status: "Running" });
  return { fake, ctx: fakeContext({ incus: fake, rules }) };
}

const files = (over: Partial<AgentFiles> = {}): AgentFiles =>
  ({ name: NAME, strict: false, plugins: [], prompt: null, env: null, reference: null, ...over });

test("a plugin from a marketplace forge does not know is refused; one from the official marketplace passes", () => {
  assert.throws(() => requirePlugins(files({ plugins: ["tool@elsewhere"] })),
    /plugin tool@elsewhere is not/);
  assert.throws(() => requirePlugins(files({ plugins: ["tool"] })), /plugin tool is not/);
  requirePlugins(files({ plugins: ["tool@claude-plugins-official"] }));
});

const settingsOf = (fake: FakeIncus) =>
  JSON.parse(fake.files.get(`agent-forge/${NAME}/home/aiuser/.claude/settings.json`)!.content) as Record<string, unknown>;

test("settings: no plugins, no enabledPlugins; a kit without memory turns the auto memory off; root owns them", async () => {
  const bare = setup([]);
  await installAgentFiles(bare.ctx, files(), AIUSER_SOCKET);
  const plain = settingsOf(bare.fake);
  assert.equal("enabledPlugins" in plain, false);
  assert.equal("autoMemoryEnabled" in plain, false);
  const pushed = bare.fake.files.get(`agent-forge/${NAME}/home/aiuser/.claude/settings.json`)!;
  assert.deepEqual([pushed.uid, pushed.mode], ["0", "644"]);

  const executor = setup([]);
  assert.equal(referenceKit("executor").memory, false);
  await installAgentFiles(executor.ctx, files({ reference: referenceKit("executor"), plugins: ["tool@claude-plugins-official"] }), AIUSER_SOCKET);
  const kit = settingsOf(executor.fake);
  assert.equal(kit.autoMemoryEnabled, false);
  assert.deepEqual(kit.enabledPlugins, { "tool@claude-plugins-official": true });
});

// Sans cette règle, la première lecture d'un fichier de mission ouvre un
// dialogue de permission qui bloque la session (recette de la PR 195) ; elle
// n'ouvre que ce dossier, en lecture, hors des clones.
test("settings: reads of the mission files are allowed, and no other read outside the clones", async () => {
  const { ctx, fake } = setup([]);
  await installAgentFiles(ctx, files(), AIUSER_SOCKET);
  const perms = settingsOf(fake).permissions as Record<string, unknown>;
  assert.ok((perms.allow as string[]).includes(`Read(/${MISSION_DIR}/**)`));
  assert.ok((perms.allow as string[]).every((r) => r !== "Read" && !r.startsWith("Read(//") || r === `Read(/${MISSION_DIR}/**)`));
  assert.equal("additionalDirectories" in perms, false);
  assert.equal("blockReadsOutsideWorkingDirectories" in perms, false);
});

// Sans ce réglage, une session en bypassPermissions s'arrête au démarrage sur
// l'avertissement « Bypass Permissions mode » (No, exit par défaut) : un
// exécuteur lancé par assign y resterait bloqué.
test("settings: the bypass permissions warning is skipped", async () => {
  const { ctx, fake } = setup([]);
  await installAgentFiles(ctx, files(), AIUSER_SOCKET);
  assert.equal(settingsOf(fake).skipDangerousModePermissionPrompt, true);
});

// Plus de hook dans un container : une session en bypassPermissions pourrait le
// retirer, et la frontière est le container lui-même.
test("settings: the settings.json pushed into a container wires no hook", async () => {
  const { ctx, fake } = setup([]);
  await installAgentFiles(ctx, files(), AIUSER_SOCKET);
  assert.equal("hooks" in settingsOf(fake), false);
});

// La frontière : ce qui n'est permis qu'en VM n'arrive qu'à une VM ; chaque genre reçoit son texte
// (le contrat de ce que l'hôte pousse) et le Pilote apprend le genre des exécuteurs.
const claudeMd = (fake: FakeIncus) => fake.files.get(`agent-forge/${NAME}/home/aiuser/.claude/CLAUDE.md`)!.content;

test("the instructions follow the kind: a container never gets the VM's text or packages, a VM gets its own and its package list", async () => {
  const container = setup([]);
  await installAgentFiles(container.ctx, files({ place: { role: "executor", kind: "container" } }), AIUSER_SOCKET);
  const cText = claudeMd(container.fake);
  assert.ok(cText.includes("## Où tu es"));
  assert.ok(!cText.includes("sudo` sans mot de passe") && !cText.includes("Paquets installés"));

  const vm = setup([]);
  await installAgentFiles(vm.ctx, files({ place: { role: "executor", kind: "vm", installed: ["g++"], pending: ["cmake"] } }), AIUSER_SOCKET);
  const vText = claudeMd(vm.fake);
  assert.ok(vText.includes("sudo` sans mot de passe") && vText.includes("`g++`") && vText.includes("`cmake`"));
  assert.ok(!vText.includes("pas de sudo, pas de root"));
  assert.ok(!cText.includes("`g++`"));
});

test("the control learns the executors' kind, and promises neither kind's powers to itself", async () => {
  for (const executors of ["container", "vm"] as const) {
    const { ctx, fake } = setup([]);
    await installAgentFiles(ctx, files({ place: { role: "control", executors } }), AIUSER_SOCKET);
    const text = claudeMd(fake);
    assert.ok(text.includes("## Les exécuteurs du projet") && !text.includes("## Où tu es"));
    assert.ok(text.includes(executors === "vm" ? "**VM**" : "**containers**"));
  }
});

// La frontière de la marque (T-77.4, règle 1) : le hook du dépôt sort 0 sans rien juger là où il
// lit cette marque, donc elle doit être à root, dans un dossier à root, et se reposer à chaque
// converge. Le hook en tient les deux constantes : le chemin et le propriétaire.
test("the instance marker the hook trusts is pushed root-owned, read-only to others, outside the agent's home, at each install", async () => {
  const { readFileSync } = await import("node:fs");
  const hook = readFileSync("containers/common/pre-bash.sh", "utf8");
  assert.ok(hook.includes(`\nFORGE_INSTANCE_MARK=${INSTANCE_MARK}\n`), "the hook reads the path the host pushes");
  assert.ok(hook.includes("\nFORGE_INSTANCE_MARK_UID=0\n"), "the hook expects root as owner");
  assert.equal(INSTANCE_MARK.startsWith("/home/"), false);
  const { ctx, fake } = setup([]);
  for (let i = 0; i < 2; i++) {
    fake.files.delete(`agent-forge/${NAME}${INSTANCE_MARK}`);
    await installAgentFiles(ctx, files(), AIUSER_SOCKET);
    const mark = fake.files.get(`agent-forge/${NAME}${INSTANCE_MARK}`)!;
    assert.deepEqual([mark.uid, mark.gid, mark.mode], ["0", "0", "644"]);
  }
  const dirCreated = ctx.calls.some((c) => c.join(" ").includes(`exec ${NAME} -- install -d -o root -g root -m 755 -- /etc/forge`));
  assert.ok(dirCreated, "the marker's directory is created root-owned and closed to others");
});
