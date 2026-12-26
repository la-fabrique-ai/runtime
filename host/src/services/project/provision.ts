// Le provisioning des containers d'un projet (forge à tickets) : le container
// de contrôle, où l'orchestrateur tiendra la base des tickets, et les
// exécuteurs, qui ont un clone de chaque dépôt (/workspace/<nom>). Les fichiers
// que forge pose dans chacun sont ceux d'agent-files.ts. Le contrôle a aussi
// son workspace et un clone de chaque dépôt, pour le Pilote, qui les lit.
import { HUMAN_SOCKET as HUMAN_SOCKET_PATH } from "../../../../shared/src/container-api/reserved-channel.ts";
import { createHash } from "node:crypto";
import { cpus } from "node:os";
import { defaultVmCpus, hostCpuRange } from "../../../../shared/src/config/vm-cpus.ts";
import { accessSync, chmodSync, constants, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import type { Context } from "../../../../shared/src/system/context.ts";
import { answerText, ForgeError, mustSucceed } from "../../../../shared/src/system/context.ts";
import { hostPath, realPath, within } from "../config/host-paths.ts";
import { briefsDir } from "../briefs/store.ts";
import type { ForgeConfig } from "../config/config.ts";
import { pauseMarked } from "../../container-api/pause-marks.ts";
import { withMissionLock } from "../../container-api/mission-lock.ts";
import { markMemoryStopped, provisioningMarker, BASE_IMAGE, BASE_IMAGE_VM, latestImageCommit, PACKAGES_KEY, PROVISIONING_KEY, PROVISIONING_WORKSPACE_KEY, RESTART_FAILED_KEY, RESTART_KEY } from "../incus/containers.ts";
import {
  AIUSER, ORCH_ACCOUNT, writeForUser, configGet, configSet, configUnset, deleteInstance, deviceNames, deviceOverride, deviceSet, execArgv, execAsAgent, execAsAgentArgv, forgeProject, imageExists, incus, INSTANCE_LONG_MS, instanceCall, SERVICE_STOP_MS, listInstances, listInstancesOrFail, pullForgeText, writeForgeFile, vmSupport, waitAgent, waitReady,
  type Instance,
} from "../incus/incus.ts";
import { lfsMirrorConfig } from "../git/mirror.ts";
import {
  hostGitIdentity, LFS_FILTERS_INSTALL, LFS_FILTERS_READ, hostHasCredential, pushClaudeToken, pushCodexAuth, pushOpencodeAuth, refreshClaude,
  requireHostLfs, requireRuntime, requireSomeAgentCredential,
} from "./provision-parts.ts";
import { egressNames, PROFILE, VM_PROFILE } from "../incus/objects.ts";
import type { ProxyPlan } from "../../../../shared/src/system/ipv4.ts";
import { apiDataDir, configPath, forgeHome, memoriesDir, mirrorsDir, orchestratorDataDir, repoRoot, workspacesDir } from "../config/paths.ts";
import { CONTROL, ensureRepoMirrors, ORCHESTRATOR, projectMembers, repoOriginMirror, repoTeamMirror, type ProjectMember } from "./project.ts";
import { missingMessage, vmFit } from "./team-memory.ts";
import { readStudioCredential } from "../../../../shared/src/studio-http.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import type { StudioSettings } from "../../../../shared/src/ticket/studio-source.ts";
import type { OrchestratorState } from "../../../../shared/src/workstation-api/results.ts";
import { cloneDir, type ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { applyStrictSettings, currentPlan, proxyEnv, proxyUrlFor, requireStrictRuntime, strictLaunchArgs } from "../egress/strict.ts";
import { referenceDir, referenceKit, type ReferenceKit } from "./reference-kit.ts";
import { AIUSER_SOCKET, API_DEVICE, CONTAINER_SOCKET, ensureApiChannel, ORCH_SOCKET, type VmAccess } from "../../container-api/access.ts";
import { askSocket, SocketError } from "../../workstation-api/orchestrator-socket.ts";
import { dropSocketFiles, ensureOrchestratorSockets, ensureSocketDir, humanSocketPath, orchestratorSocketDir, pilotSocketPath, requireSocketDirUnshared } from "../../container-api/orchestrator-access.ts";
import { ensureSecret, newSecret, readSecret } from "../../container-api/secrets.ts";
import { vmEndpoint } from "../../container-api/server.ts";
import { ensureRunning } from "../incus/session.ts";
import { claudeOnboarding, installAgentFiles, installPlugins, requirePlugins, type AgentFiles } from "./agent-files.ts";
import { CONTAINER_ENV_PATH, readEnvFile } from "./dotenv.ts";
import { handedOutSecrets } from "../../commands/internal/api-serve.ts";
import { PrepareFailure, runPrepare } from "./prepare-run.ts";
import { readPrepareScript, type PrepareScript } from "./prepare-script.ts";
import { prepareMark, writePrepareMark, writePrepareOutput } from "./prepare-state.ts";
import { endRebuild, setRebuildStep } from "./rebuild-state.ts";

// Dans un exécuteur : les miroirs de chaque dépôt, en lecture seule, et son clone.
export const ORIGINS_MOUNT = "/forge/origins";
export const TEAMS_MOUNT = "/forge/teams";
export const originDevice = (repo: string) => `origin-${repo}`;
export const teamDevice = (repo: string) => `team-${repo}`;

// Dans le contrôle : la maison de l'orchestrateur (forge-orch, 0700 : aiuser ne
// peut pas y entrer) et la base des tickets montée dessous.
export const ORCH_USER = "forge-orch";
export const ORCH_HOME = "/var/lib/forge-orch";
export const TICKETS_MOUNT = `${ORCH_HOME}/tickets`;
// Un adaptateur de tickets (project.tickets.adapter, docs/connector.md) : son
// exécutable et son fichier d'identifiants, copiés de l'hôte sous la maison de
// forge-orch (0700), hors de portée d'aiuser.
export const ADAPTER_DIR = `${ORCH_HOME}/adapter`;
export const ADAPTER_PATH = `${ADAPTER_DIR}/adapter`;
export const ADAPTER_CREDENTIAL = `${ADAPTER_DIR}/credential`;
const STUDIO_DIR = `${ORCH_HOME}/studio`;
const studioCredentialPath = (origin: string) => `${STUDIO_DIR}/credential-${createHash("sha256").update(origin).digest("hex")}`;
export const TICKETS_DEVICE = "tickets";
// Le groupe d'aiuser, dont forge-orch est membre ; l'humain sur l'hôte y est vu
// sous l'uid 1001 (raw.idmap du profil).
const AIUSER_GROUP = "1001";
const NO_ORCH = "the image has no setfacl or node: run forge image build";

// Le kit d'un exécuteur et son prompt : le rôle `executor` de roles.json et
// containers/executor/executor-prompt.md. Les instructions du container (la mission,
// containers/common/agent-instructions.md) sont les mêmes pour le contrôle, qui les lit pour
// comprendre ce que font les exécuteurs.
export const executorKit = (): ReferenceKit => referenceKit("executor");
const executorPrompt = (): string => join(repoRoot(), "containers", "executor", "executor-prompt.md");
// Le contrôle : le Pilote et les sessions de question (le rôle `control`,
// containers/control/pilot-prompt.md).
export const controlKit = (): ReferenceKit => referenceKit("control");
const controlPrompt = (): string => join(repoRoot(), "containers", "control", "pilot-prompt.md");

export function requireProject(cfg: ForgeConfig): ProjectConfig {
  if (cfg.project === null) throw new ForgeError("no project in the configuration");
  return cfg.project;
}


// Le dossier de la base des tickets sur l'hôte, `~/` résolu. forge le monte en
// lecture-écriture dans le contrôle et y repose, en root et récursivement, le
// groupe, le setgid et l'ACL : une base qui contiendrait le home de l'humain,
// sa config forge ou les données de forge (miroirs, workspaces, mémoires,
// journal de l'API) en réécrirait les droits (~/.ssh, le token Claude). Une
// base dans les miroirs ou les workspaces se mêlerait aux dépôts des agents.
// Refusée avant tout montage ou commande.
export function ticketsBase(p: ProjectConfig): string {
  const base = realPath(hostPath(p.tickets.base));
  const refuse = (why: string) =>
    new ForgeError(`project.tickets.base (${p.tickets.base}) ${why}: choose a folder of its own, such as ~/.local/share/agent-forge/tickets`);
  if (base === sep) throw refuse("is the root of the file system");
  const guarded: [string, string][] = [
    [forgeHome(), "your home"], [dirname(configPath()), "forge's config folder"], [mirrorsDir(), "forge's mirrors"],
    [workspacesDir(), "forge's workspaces"], [memoriesDir(), "forge's memories"], [apiDataDir(), "forge's API data"],
    [orchestratorDataDir(), "forge's orchestrator state"], [orchestratorSocketDir(), "the orchestrator's sockets"],
  ];
  for (const [dir, what] of guarded) {
    if (within(realPath(dir), base)) throw refuse(`holds ${what} (${dir})`);
  }
  for (const [dir, what] of [[mirrorsDir(), "forge's mirrors"], [workspacesDir(), "forge's workspaces"]]) {
    if (within(base, realPath(dir))) throw refuse(`lies inside ${what} (${dir})`);
  }
  return base;
}

// L'exécutable de l'adaptateur et son fichier d'identifiants, sur l'hôte,
// `~/` résolu : des fichiers que l'utilisateur forge peut lire (converge les
// pousse), vérifiés avant tout lancement.
function adapterFiles(p: ProjectConfig): { command: string; credential: string | null } | null {
  const a = p.tickets.adapter;
  if (a === null) return null;
  const file = (path: string, key: string): string => {
    const real = hostPath(path);
    let ok = false;
    try {
      ok = statSync(real).isFile();
      accessSync(real, constants.R_OK);
    } catch {
      ok = false;
    }
    if (!ok) throw new ForgeError(`project.tickets.adapter.${key} (${path}) is not a readable file on the host`);
    return real;
  };
  return { command: file(a.command, "command"), credential: a.credential === null ? null : file(a.credential, "credential") };
}

// La base des tickets ou l'adaptateur, vérifiés avant tout lancement.
function requireTickets(p: ProjectConfig): string | null {
  if (adapterFiles(p) !== null) return null;
  const base = ticketsBase(p);
  if (!p.tickets.studio) return null;
  const file = hostPath(p.tickets.studio.credential);
  const location = join(realPath(dirname(file)), basename(file));
  const mounted = [base, hostPath(p.briefs.dir), workspacesDir(), mirrorsDir(), orchestratorDataDir(), orchestratorSocketDir()];
  if (mounted.some(dir => within(location, realPath(dir)))) {
    throw new ForgeError("project.tickets.studio.credential must be outside folders mounted in the containers.");
  }
  return readStudioCredential(location);
}

// Une ancienne base ou un ancien dossier de briefs peut toujours être monté
// après une modification de config. Converge applique les ACL au device réel.
async function checkStudioMounts(ctx: Context, p: ProjectConfig, control: string): Promise<void> {
  if (!p.tickets.studio) return;
  const instances = await listInstances(ctx);
  if (!instances.some(i => i.name === control)) throw new ForgeError("Could not verify the control container's mounts for Studio import.");
  const token = realPath(hostPath(p.tickets.studio.credential));
  const base = ticketsBase(p);
  for (const instance of instances) {
    for (const [name, device] of Object.entries({ ...instance.devices, ...instance.expandedDevices })) {
      const source = device.type === "disk" && device.source?.startsWith("/") ? realPath(device.source) : null;
      if (source && within(token, source)) {
        throw new ForgeError("project.tickets.studio.credential must be outside folders mounted in the containers.");
      }
      if (instance.name === control && (name === TICKETS_DEVICE || device.path === TICKETS_MOUNT) &&
          (source !== base || device.path !== TICKETS_MOUNT || name !== TICKETS_DEVICE)) {
        throw new ForgeError("The mounted ticket base differs from project.tickets.base. Reconcile the mount before enabling Studio import.");
      }
    }
  }
}

// Le jeton voyage sur stdin et le renommage final est atomique. Un service
// encore chargé avec l’ancienne origine ne peut pas ouvrir le nouveau jeton.
async function installStudioCredential(ctx: Context, name: string, studio: StudioSettings | undefined, token: string | null) {
  if (!studio || token === null) {
    if ((await execArgv(ctx, name, ["test", "-d", STUDIO_DIR])).code === 0) {
      await mustSucceed("remove the old Studio credential", execArgv(ctx, name, ["rm", "-rf", STUDIO_DIR]));
    }
    return;
  }
  const path = studioCredentialPath(studio.origin);
  // Le dossier est à forge-orch : root n'y crée rien (un `install -d` en root suivrait un lien qu'il y aurait
  // planté). L'écriture ci-dessous le crée, en lui, 0700.
  // Écrit par forge-orch, le jeton sur l'entrée (la porte de l'utilisateur de l'instance : incus.ts).
  const result = await writeForUser(ctx, name, ORCH_ACCOUNT, path, token, { mode: "600" });
  if (result.code !== 0) throw new ForgeError("Could not install the Studio credential in the control container.");
  await mustSucceed("remove previous Studio credentials", execArgv(ctx, name,
    ["find", STUDIO_DIR, "-maxdepth", "1", "-type", "f", "-name", "credential-*", "!", "-name", path.slice(STUDIO_DIR.length + 1), "-delete"]));
}

// L'adaptateur dans le contrôle : la maison de forge-orch, puis son dossier
// 0700, l'exécutable (0700) et le fichier d'identifiants (0600) à forge-orch.
// Sans fichier d'identifiants, celui d'un converge d'avant est retiré. La base
// Markdown d'un converge d'avant n'est plus montée : son device part, le
// dossier de l'hôte reste.
async function ensureAdapter(ctx: Context, p: ProjectConfig, name: string): Promise<void> {
  const files = adapterFiles(p)!;
  if ((await deviceNames(ctx, name)).includes(TICKETS_DEVICE)) {
    // Le dossier vraiment monté, lu sur le device : la config ne le nomme plus.
    const source = (await listInstances(ctx)).find((i) => i.name === name)?.devices[TICKETS_DEVICE]?.source ?? "";
    await stopOrchestrator(ctx, name);
    await mustSucceed("unmount the ticket base", ctx.exec(incus("config", "device", "remove", name, TICKETS_DEVICE)));
    ctx.out(`The Markdown ticket base is no longer mounted in ${name}: its folder stays on the host${source ? ` (${source})` : ""}.`);
  }
  // Seule la maison est créée en root (son parent, /var/lib, est à root) ; le dossier de l'adaptateur est créé
  // par l'écriture de forge-orch, 0700 : un `install -d` en root suivrait un lien posé à sa place.
  await mustSucceed(`prepare ${ORCH_HOME}`, execArgv(ctx, name, ["install", "-d", "-o", ORCH_USER, "-g", ORCH_USER, "-m", "0700", ORCH_HOME]));
  // Le dossier est à forge-orch (le code de l'adaptateur vient d'un tiers et tourne sous lui) : ses fichiers
  // sont écrits par lui, jamais en root dans son dossier (la porte de l'utilisateur de l'instance : incus.ts).
  const push = (src: string, dest: string, mode: string) => mustSucceed(`push ${dest}`, writeForUser(ctx, name, ORCH_ACCOUNT, dest, { file: src }, { mode }));
  await push(files.command, ADAPTER_PATH, "700");
  if (files.credential !== null) await push(files.credential, ADAPTER_CREDENTIAL, "600");
  // En forge-orch, qui possède le dossier : un `rm` en root suivrait un lien posé à la place du dossier.
  else await mustSucceed("remove the old adapter credential", instanceCall(ctx, name, ["exec", name, "--user", String(ORCH_ACCOUNT.uid), "--group", String(ORCH_ACCOUNT.gid), "--", "rm", "-f", ADAPTER_CREDENTIAL]));
}

// Sans adaptateur dans la config, celui d'un converge d'avant quitte le
// contrôle, son fichier d'identifiants avec lui : une credential qui n'est
// plus dans la config ne reste pas dans le container.
async function dropAdapter(ctx: Context, name: string): Promise<void> {
  if ((await execArgv(ctx, name, ["test", "-d", ADAPTER_DIR])).code !== 0) return;
  await stopOrchestrator(ctx, name);
  await mustSucceed("remove the old ticket adapter", execArgv(ctx, name, ["rm", "-r", "-f", ADAPTER_DIR]));
}

// Quand la source des tickets change, l'orchestrateur qui tourne sur l'ancienne
// s'arrête avant qu'elle parte : il ne lit ni n'écrit dans une base à moitié
// retirée. installOrchestrator le relance ensuite sur la nouvelle unité. Un
// service absent (code 5 : unité inconnue) n'a rien à arrêter.
async function stopOrchestrator(ctx: Context, name: string): Promise<void> {
  const r = await execArgv(ctx, name, ["systemctl", "stop", "forge-orchestrator"], {}, { timeoutMs: SERVICE_STOP_MS });
  if (r.code !== 0 && r.code !== 5) await mustSucceed("stop the orchestrator", Promise.resolve(r));
}

// Ce que les aides d'agent-files.ts lisent d'un container du projet : le kit
// et le prompt de son rôle ; les plugins et le .env pour un exécuteur seulement.
function agentFiles(p: ProjectConfig, m: ProjectMember): AgentFiles {
  const executor = m.kind === "executor";
  const e = p.executors;
  return {
    name: m.name, strict: e.strict, plugins: executor ? e.plugins : [],
    prompt: executor ? executorPrompt() : controlPrompt(), env: executor && e.env !== null ? hostPath(e.env) : null,
    reference: executor ? executorKit() : controlKit(),
    place: executor ? (e.kind === "vm" ? { role: "executor", kind: "vm", installed: [], pending: e.packages } : { role: "executor", kind: "container" })
      : { role: "control", executors: e.kind },
  };
}

// Les paquets du projet d'une VM, tels que l'hôte les a installés (PACKAGES_KEY) et ceux qui attendent, et ce que le
// script du projet a joué (PREPARE_KEY, T-169) : lus sur l'instance, à relire après chaque installation, pour que les
// consignes disent le vrai.
async function withPackages(ctx: Context, p: ProjectConfig, m: AgentFiles): Promise<AgentFiles> {
  const found = (await listInstancesOrFail(ctx)).find((i) => i.name === m.name);
  const mark = prepareMark(found?.config);
  const prepared = mark !== null && mark !== "unreadable" && mark.state === "prepared" && mark.fingerprint !== null
    ? { prepared: { fingerprint: mark.fingerprint, at: mark.at } } : {};
  if (p.executors.kind !== "vm") return m.place?.role === "executor" ? { ...m, place: { ...m.place, ...prepared } } : m;
  const installed = (found?.config[PACKAGES_KEY] ?? "").split(" ").filter((n) => n !== "");
  return { ...m, place: { role: "executor", kind: "vm", installed, pending: p.executors.packages.filter((n) => !installed.includes(n)), ...prepared } };
}

// Every container of a project is launched with its own access rule, the proxy and DHCP (strictLaunchArgs):
// the profile's eth0 is never what it keeps, and no caller can ask for another. Its proxy settings follow
// at once (the profile.d, apt, Docker, Maven files, the tools' files in the agent's own home).
async function launch(ctx: Context, name: string, keys: string[], plan: ProxyPlan, opts: { agentHome?: boolean; settings?: boolean } = {}): Promise<void> {
  ctx.out(`Creating container ${name}...`);
  await mustSucceed("incus launch", ctx.exec(incus("launch", BASE_IMAGE, name, "--profile", PROFILE, ...keys,
    ...strictLaunchArgs(plan, egressNames(forgeProject())))));
  await waitReady(ctx, name);
  if (opts.settings !== false) await applyStrictSettings(ctx, name, plan, opts);
}

async function configureGit(ctx: Context, name: string, identity: { name: string; email: string }): Promise<void> {
  ctx.out("Configuring git (the project's identity, unsigned commits)...");
  for (const [key, value] of [["user.name", identity.name], ["user.email", identity.email], ["commit.gpgsign", "false"]]) {
    await mustSucceed(`git config ${key}`, execAsAgentArgv(ctx, name, ["git", "config", "--global", key, value]));
  }
}

export const CLAUDE_JSON = "/home/aiuser/.claude.json";

// Les connexions que l'hôte a, et l'onboarding de Claude Code accepté d'avance.
// `converge` : un container déjà là ne reçoit que celles qui lui manquent (le
// token Claude de l'hôte ne remplace pas le sien ; Codex rafraîchit sa connexion
// sur place, OpenCode aussi).
async function pushAgentState(ctx: Context, name: string, opts: { converge?: boolean } = {}): Promise<void> {
  if (hostHasCredential("codex")) await pushCodexAuth(ctx, name);
  if (hostHasCredential("opencode")) await pushOpencodeAuth(ctx, name);
  if (!hostHasCredential("claude")) return;
  // Recopié à chaque converge : il ne change jamais dans le container, et
  // forge add claude remplace celui de l'hôte.
  await pushClaudeToken(ctx, name);
  if (opts.converge && (await execAsAgentArgv(ctx, name, ["test", "-s", CLAUDE_JSON])).code === 0) return;
  ctx.out("Pre-accepting Claude Code onboarding...");
  await mustSucceed("push onboarding state",
    writeForUser(ctx, name, AIUSER, CLAUDE_JSON, claudeOnboarding(await proxyUrlFor(ctx, name)), { mode: "600" }));
}

// Claude Code demande, pour chaque dossier où il démarre, si on lui fait
// confiance, « No, exit » présélectionné : une session lancée dans un clone non
// accepté reste à cet écran sans lire sa consigne. Ce script, lancé par node
// dans le container en aiuser (`node -e TRUST_SCRIPT <fichier> <dossier>...`),
// ajoute chaque dossier aux projets acceptés du fichier, sans toucher au reste
// de ce que Claude Code y a écrit ; il n'écrit que s'il change quelque chose,
// par un temporaire renommé. Un fichier illisible est refusé, laissé tel quel.
export const TRUST_SCRIPT = `
const fs = require("fs");
const [file, ...dirs] = process.argv.slice(1);
let j = {};
try {
  j = JSON.parse(fs.readFileSync(file, "utf8"));
} catch (e) {
  if (e.code !== "ENOENT") { console.error(file + " is not readable JSON: " + e.message); process.exit(2); }
}
if (typeof j !== "object" || j === null || Array.isArray(j)) { console.error(file + " is not a JSON object"); process.exit(2); }
if (typeof j.projects !== "object" || j.projects === null || Array.isArray(j.projects)) j.projects = {};
let changed = false;
for (const d of dirs) {
  const p = typeof j.projects[d] === "object" && j.projects[d] !== null ? j.projects[d] : {};
  for (const k of ["hasTrustDialogAccepted", "hasCompletedProjectOnboarding"]) {
    if (p[k] !== true) { p[k] = true; changed = true; }
  }
  j.projects[d] = p;
}
if (changed) {
  const tmp = file + ".forge-trust-" + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(j, null, 2) + "\\n", { mode: 0o600 });
  fs.renameSync(tmp, file);
}
`;

// La confiance de Claude Code pour chaque clone, le dossier où `assign` lance
// la session (missions.ts) : à la création, et à chaque converge (un dépôt
// ajouté au projet depuis).
export const trustedDirs = (p: ProjectConfig): string[] => Object.keys(p.repositories).map(cloneDir);

// `extra` : d'autres dossiers où une session démarre (/workspace, pour le Pilote).
async function trustClones(ctx: Context, p: ProjectConfig, name: string, extra: string[] = []): Promise<void> {
  ctx.out("Pre-accepting Claude Code's trust for each clone...");
  await mustSucceed(`pre-accept Claude Code's trust in ${name}`,
    execAsAgentArgv(ctx, name, ["node", "-e", TRUST_SCRIPT, CLAUDE_JSON, ...extra, ...trustedDirs(p)]));
}

// Un « mode » de container n'existe plus (T-116) : une instance d'avant en garde la clé Incus et deux fichiers
// du dossier de l'agent, que plus rien ne lit. Retirés à chaque converge, comme aiuser (jamais en root dans
// son dossier) ; un retrait qui échoue est un avertissement, l'instance sera reprise au converge suivant.
// Une clé déjà absente est un succès : Incus la refuse (code 1, « it's not currently set »), alors que `rm -f`
// d'un fichier absent réussit ; ce refus-là seul est reconnu, tout autre échec avertit.
async function dropModeMarkers(ctx: Context, name: string): Promise<void> {
  const key = await configUnset(ctx, name, "user.forge.mode");
  const files = await execAsAgentArgv(ctx, name, ["rm", "-f", "--", "/home/aiuser/.claude/forge-mode", "/home/aiuser/.claude/forge-place"]);
  const keyGone = key.code === 0 || /not currently set/.test(key.stderr);
  if (!keyGone || files.code !== 0) ctx.err(`WARNING: could not remove the old mode markers of ${name}; the next converge retries (nothing reads them).`);
}

// `workspace` : le marqueur du workspace a été posé au lancement (exécuteur).
async function finish(ctx: Context, m: AgentFiles, workspace: boolean, kind: "container" | "vm" = "container"): Promise<void> {
  await refreshClaude(ctx, m.name, m.strict);
  await installPlugins(ctx, m);
  ctx.out(`Stamping the image build this ${kind === "vm" ? "VM" : "container"} came from...`);
  await mustSucceed("stamp image commit", configSet(ctx, m.name, "user.forge.image_commit", await latestImageCommit(ctx, kind)));
  ctx.out("Recording forge metadata...");
  await mustSucceed("clear provisioning marker", configUnset(ctx, m.name, PROVISIONING_KEY));
  if (workspace) await mustSucceed("clear provisioning marker", configUnset(ctx, m.name, PROVISIONING_WORKSPACE_KEY));
  // T-184 : prête (la clé de création retirée en dernier) : l'état « en reconstruction » ne se garde plus.
  endRebuild(m.name);
  ctx.out(`${kind === "vm" ? "VM" : "Container"} ${m.name} provisioned.`);
}

// La limite mémoire de la config sur un container déjà là : une taille changée
// par forge project l'atteint au converge suivant, sans le recréer (Incus
// l'applique à chaud). null : la limite du profil, la clé du container retirée.
async function applyMemory(ctx: Context, name: string, wanted: string | null): Promise<void> {
  const current = await configGet(ctx, name, "limits.memory");
  if (current === (wanted ?? "")) return;
  ctx.out(wanted === null ? `Giving ${name} the profile's memory limit...` : `Setting ${name}'s memory limit to ${wanted}...`);
  await mustSucceed(`set ${name}'s memory limit`,
    wanted === null ? configUnset(ctx, name, "limits.memory") : configSet(ctx, name, "limits.memory", wanted));
}

// Au démarrage de l'hôte, Incus ne relance que le contrôle (T-18.2) : les
// exécuteurs repartent par le service de l'API (startAfterBoot), un à un, tant que
// la somme des limites plus la réserve tient. Sans cela Incus les relancerait tous
// d'un coup, et un état en dépassement reviendrait tel quel. Le contrôle est
// toujours relancé : jamais lui qui reste arrêté. Posé à la création et à chaque
// converge ; se change à chaud, sans redémarrage.
const BOOT_KEY = "boot.autostart";
// `null` : la clé n'est pas posée (le profil dit vrai) ; un exécuteur en container, qui n'attend
// jamais, garde ce comportement d'avant, et une clé `false` posée par un converge précédent s'enlève.
async function applyBoot(ctx: Context, name: string, autostart: boolean | null): Promise<void> {
  if (autostart === null) {
    if ((await configGet(ctx, name, BOOT_KEY)) === "") return;
    await mustSucceed(`unset ${name}'s ${BOOT_KEY}`, configUnset(ctx, name, BOOT_KEY));
    return;
  }
  const wanted = String(autostart);
  if ((await configGet(ctx, name, BOOT_KEY)) === wanted) return;
  await mustSucceed(`set ${name}'s ${BOOT_KEY}`, configSet(ctx, name, BOOT_KEY, wanted));
}

// ---------------------------------------------------------------- exécuteurs

// Les secrets que forge a distribués, retirés de la sortie du script (un texte non sûr). Lus au besoin : un hôte sans
// jeton (avant forge install) n'en a aucun.
function handedOut(ctx: Context, p: ProjectConfig): string[] {
  return handedOutSecrets(ctx, p);
}

// La préparation a échoué (le script, son délai, ou les paquets qui le précèdent) : l'instance reste démarrée, sans jeton,
// sans consignes, sans clone ; elle est dite hors service (PREPARE_KEY `failed`), ses marqueurs de création sont retirés (la
// convergence ne la dit pas « à moitié créée » : l'état dit pourquoi). N'arrête que cet exécuteur : la convergence continue.
// `output` : la sortie à garder quand ce n'est pas celle du script (une raison sans sortie) ; null quand runPrepare l'a gardée.
async function closeUnprepared(ctx: Context, name: string, script: PrepareScript, why: string, secrets: readonly string[] | null): Promise<never> {
  if (secrets !== null) {
    writePrepareOutput(name, why, secrets);
    await writePrepareMark(ctx, name, { state: "failed", fingerprint: script.fingerprint, at: new Date().toISOString(), seconds: 0 });
  }
  await mustSucceed("clear provisioning marker", configUnset(ctx, name, PROVISIONING_KEY));
  await configUnset(ctx, name, PROVISIONING_WORKSPACE_KEY);
  // T-184 : la reconstruction est finie, en échec : sa marque `failed` dit pourquoi, l'état « en reconstruction » ne se garde plus.
  endRebuild(name);
  throw new PrepareFailure(name, why);
}

export async function provisionExecutor(ctx: Context, cfg: ForgeConfig, m: ProjectMember, opts: { kvm?: string } = {}): Promise<void> {
  const p = requireProject(cfg);
  const member = agentFiles(p, m);
  const vm = p.executors.kind === "vm";
  // Préconditions, toutes vérifiées avant de rien créer.
  requireSomeAgentCredential();
  requirePlugins(member);
  const identity = p.gitIdentity ?? await hostGitIdentity(ctx);
  await requireRuntime(ctx);
  if (vm) await requireVmRuntime(ctx, opts.kvm);
  if (Object.values(p.repositories).some((r) => r.lfs)) await requireHostLfs(ctx);
  // Un conteneur n'a que le proxy ; une VM garde sa règle (autre brief).
  const plan = vm ? null : await requireStrictRuntime(ctx);
  // Le script de préparation du projet (T-169), lu avant de rien créer : un dossier abîmé arrête tout.
  const script = readPrepareScript();
  // Les miroirs (SSH, agent de l'humain) avant le lancement.
  await ensureRepoMirrors(ctx, p);

  const workspaceDir = join(workspacesDir(), m.name);
  const reuse = existsSync(workspaceDir) && readdirSync(workspaceDir).length > 0;
  const keys = [
    "-c", `${PROVISIONING_KEY}=${m.name}`,
    "-c", `${PROVISIONING_WORKSPACE_KEY}=${reuse ? "kept" : "new"}`,
    "-c", "user.forge.role=executor",
    ...(vm ? ["-c", `${BOOT_KEY}=false`] : []),
  ];
  if (p.executors.memory !== null) keys.push("-c", `limits.memory=${p.executors.memory}`);
  const cpu = vm ? vmCpuKey(cfg, p) : p.executors.cpu;
  if (cpu !== null) keys.push("-c", `limits.cpu=${cpu}`);
  mkdirSync(workspaceDir, { recursive: true });
  if (vm) {
    await launchVm(ctx, p, m.name, keys, workspaceDir);
  } else {
    await launch(ctx, m.name, keys, plan!);
    ctx.out("Mounting the workspace...");
    await mustSucceed("mount workspace", ctx.exec(incus("config", "device", "add", m.name, "workspace", "disk",
      `source=${workspaceDir}`, "path=/workspace")));
  }
  // T-184 : l'instance existe (sa clé de création la dit en reconstruction) ; chaque étape suivante se garde pour l'état de l'équipe.
  setRebuildStep(m.name, "created");
  // L'ordre (T-169) : créer, (strict : régler la sortie), monter, paquets (VM), script ; puis seulement clones, identité git,
  // jeton, confiance, consignes, kits. Ni jeton ni consigne ni clone de forge n'est dans l'instance quand le script tourne.
  // Les paquets d'abord : le script les trouve, et les consignes donnent ce qui est installé.
  // Sans script, un échec d'installation n'empêche pas les consignes : elles partent, puis l'échec remonte (comme avant).
  let failure: unknown = null;
  setRebuildStep(m.name, "packages");
  if (vm) await installPackages(ctx, m.name, p.executors.packages).catch((e: unknown) => { failure = e; });
  if (script !== null) {
    // Avec un script, rien de forge n'est posé dans une instance mal préparée : un échec des paquets la ferme aussi.
    if (failure !== null) await closeUnprepared(ctx, m.name, script, failure instanceof Error ? failure.message : "the packages failed", handedOut(ctx, p));
    setRebuildStep(m.name, "script");
    const outcome = await runPrepare(ctx, m.name, script, { secrets: handedOut(ctx, p) });
    if (!outcome.ok) await closeUnprepared(ctx, m.name, script, outcome.why, null);
  }
  setRebuildStep(m.name, "clones");
  await ensureRepos(ctx, p, m.name);
  setRebuildStep(m.name, "token");
  await configureGit(ctx, m.name, identity);
  await pushAgentState(ctx, m.name);
  await trustClones(ctx, p, m.name);
  // Une instance neuve, un secret neuf (spec 5.6).
  await installAgentFiles(ctx, await withPackages(ctx, p, member), vm ? vmAccess(cfg, newSecret(m.name)) : AIUSER_SOCKET, trustedDirs(p));
  if (failure !== null) throw failure;
  await finish(ctx, member, true, vm ? "vm" : "container");
}

// Un exécuteur déjà là : ses fichiers, et les devices et clones des dépôts
// ajoutés à la config depuis (un dépôt retiré garde les siens). Rend vrai quand
// les instructions ont changé : une session lancée ne les relit pas.
// `busy` : il tient une mission (une VM ne redémarre alors pas, spec 5.5).
// `holdMemory` : la limite mémoire ne change pas ce passage (elle ne tient pas encore, T-18).
export async function convergeExecutor(ctx: Context, cfg: ForgeConfig, m: ProjectMember, opts: { busy?: boolean; holdMemory?: boolean } = {}): Promise<{ instructionsChanged: boolean }> {
  const p = requireProject(cfg);
  const vm = p.executors.kind === "vm";
  await applyBoot(ctx, m.name, vm ? false : null);
  // Un exécuteur dont la préparation a échoué (T-169) est hors service : il ne reçoit ni jeton, ni consignes, ni clone, et la
  // convergence continue avec les autres. Il se refait quand le script change (forge project), ou forge team remove.
  const closed = prepareMark((await listInstancesOrFail(ctx)).find((i) => i.name === m.name)?.config);
  if (closed === "unreadable" || (closed !== null && closed.state === "failed")) {
    ctx.out(`NOTE: ${m.name} is out of service: the project's preparation script failed on it, so it holds no token, no instructions and no clone. Fix the script (forge project), or forge team remove ${m.name}, then converge again.`);
    return { instructionsChanged: false };
  }
  // Un container en pause reste arrêté : seule `forge team resume` le démarre (T-30). Ni ses fichiers ni ses clones ne
  // se posent sur une instance arrêtée ; un converge après la reprise les met à jour. (Une VM en pause : convergeVm.)
  if (!vm) {
    const held = (await listInstancesOrFail(ctx)).find((i) => i.name === m.name);
    if (held !== undefined && held.status === "Stopped" && pauseMarked(held.config)) {
      ctx.out(`NOTE: ${m.name} is paused: it stays stopped and is not brought up to date; forge team resume ${m.name}, then forge team converge.`);
      return { instructionsChanged: false };
    }
  }
  const present = new Set(await deviceNames(ctx, m.name));
  const added = Object.fromEntries(Object.entries(p.repositories)
    .filter(([name]) => !present.has(originDevice(name)) || !present.has(teamDevice(name))));
  if (Object.keys(added).length > 0) {
    if (Object.values(added).some((r) => r.lfs)) await requireHostLfs(ctx);
    await ensureRepoMirrors(ctx, { ...p, repositories: added });
  }
  let repos = p;
  if (vm) {
    const busy = opts.busy === true;
    // Une VM qui tient une mission n'installe rien chez son agent : elle attend, marquée (comme pour un redémarrage).
    const found = (await listInstancesOrFail(ctx)).find((i) => i.name === m.name);
    const shared = await convergeVm(ctx, cfg, p, m.name, busy, busy && found !== undefined && packagesPending(p, found) ? ["packages"] : [], opts.holdMemory === true);
    // En pause, elle reste arrêtée : ni ses clones ni ses fichiers ne se posent sur une VM arrêtée (forge team resume, puis converge).
    if (await pausedNow(ctx, m.name)) {
      ctx.out(`NOTE: ${m.name} is paused: it stays stopped and is not brought up to date; forge team resume ${m.name}, then forge team converge.`);
      return { instructionsChanged: false };
    }
    // Une VM marquée garde ses partages d'avant : les clones des dépôts sans partage attendent son redémarrage.
    if (!shared) repos = { ...p, repositories: Object.fromEntries(Object.entries(p.repositories).filter(([name]) => !(name in added))) };
  } else {
    // Relue sous le verrou : une pause posée depuis le regard du début l'emporte, le container reste arrêté.
    if (!(await startUnlessPaused(ctx, m.name, () => startBounded(ctx, m.name)))) {
      ctx.out(`NOTE: ${m.name} is paused: it stays stopped and is not brought up to date; forge team resume ${m.name}, then forge team converge.`);
      return { instructionsChanged: false };
    }
    if (opts.holdMemory !== true) await applyMemory(ctx, m.name, p.executors.memory);
  }
  // Les paquets d'abord, comme à la création (T-169) : avant les clones et le jeton ; les consignes donnent ce qui est installé
  // (une VM qui tient une mission garde ses paquets d'avant). Un échec n'empêche pas le reste, puis remonte.
  let failure: unknown = null;
  if (vm && opts.busy !== true) await installPackages(ctx, m.name, p.executors.packages).catch((e: unknown) => { failure = e; });
  await ensureRepos(ctx, repos, m.name);
  const member = agentFiles(p, m);
  // Une connexion arrivée sur l'hôte depuis la création du container.
  await pushAgentState(ctx, m.name, { converge: true });
  await dropModeMarkers(ctx, m.name);
  await trustClones(ctx, repos, m.name);
  const r = await installAgentFiles(ctx, await withPackages(ctx, p, member), vm ? vmAccess(cfg, readSecret(m.name) ?? ensureSecret(m.name)) : AIUSER_SOCKET, trustedDirs(repos));
  if (failure !== null) throw failure;
  return r;
}

// ---------------------------------------------------------------- VM d'exécuteur

// L'attente de l'agent d'une VM après son démarrage (spec 5.5).
export const VM_AGENT_MS = 10 * 60_000;
// L'installation des paquets d'un exécuteur VM, apt-get update compris.
const PACKAGES_MS = 15 * 60_000;

// Ce qu'il faut pour créer un exécuteur VM : QEMU et /dev/kvm, puis l'image VM.
// Vérifié avant de rien créer.
export async function requireVmRuntime(ctx: Context, kvm?: string): Promise<void> {
  const support = await vmSupport(ctx, kvm === undefined ? {} : { kvm });
  if (!support.ok) throw new ForgeError(`the project's executors are VMs, but ${support.reason}`);
  if (!(await imageExists(ctx, BASE_IMAGE_VM))) {
    throw new ForgeError(`the project's executors are VMs, but the image ${BASE_IMAGE_VM} is missing: run forge image build --vm`);
  }
}

const vmAccess = (cfg: ForgeConfig, secret: string): VmAccess => ({ endpoint: vmEndpoint(cfg), secret });

// Une VM est créée arrêtée : chaque partage (le workspace, les miroirs) se pose
// avant son premier démarrage, Incus n'en ajoute pas à une VM qui tourne.
async function launchVm(ctx: Context, p: ProjectConfig, name: string, keys: string[], workspaceDir: string): Promise<void> {
  ctx.out(`Creating VM ${name}...`);
  const disk = p.executors.disk === null ? [] : ["-d", `root,size=${p.executors.disk}`];
  await mustSucceed("incus init", ctx.exec(incus("init", BASE_IMAGE_VM, name, "--vm", "--profile", VM_PROFILE, ...keys, ...disk)));
  await addShares(ctx, p, name, workspaceDir, new Set());
  await startVm(ctx, name);
}

// Le workspace et les deux miroirs de chaque dépôt, ceux qui manquent.
async function addShares(ctx: Context, p: ProjectConfig, name: string, workspaceDir: string, present: Set<string>): Promise<void> {
  if (!present.has("workspace")) {
    ctx.out("Mounting the workspace...");
    await mustSucceed("mount workspace", ctx.exec(incus("config", "device", "add", name, "workspace", "disk",
      `source=${workspaceDir}`, "path=/workspace")));
  }
  for (const repo of Object.keys(p.repositories)) {
    for (const [device, source, path] of [
      [originDevice(repo), repoOriginMirror(repo), `${ORIGINS_MOUNT}/${repo}.git`], [teamDevice(repo), repoTeamMirror(repo), `${TEAMS_MOUNT}/${repo}.git`],
    ]) {
      if (present.has(device)) continue;
      ctx.out(`Mounting ${source} in ${name} (read-only)...`);
      await mustSucceed(`mount ${device}`, ctx.exec(incus("config", "device", "add", name, device, "disk",
        `source=${source}`, `path=${path}`, "readonly=true")));
    }
  }
}

async function startVm(ctx: Context, name: string): Promise<void> {
  await ensureRunning(ctx, name);
  await awaitVm(ctx, name);
}

// Les CPU que forge pose sur une VM d'exécuteur, ou null quand le profil VM
// porte déjà `limits.cpu` : `executors.cpu` d'abord, puis le `limits.cpu` de
// la config de l'hôte (celui du profil), sinon la plage 1-(N-1) à partir de
// 4 CPU de l'hôte, sinon le défaut (CPU de l'hôte moins un). Une VM sans clé
// n'aurait qu'un CPU. La plage va sur l'instance, pas sur le profil VM : Incus
// refuse un changement de `limits.cpu` du profil sur une VM qui tourne.
function vmCpuKey(cfg: ForgeConfig, p: ProjectConfig): number | string | null {
  if (p.executors.cpu !== null) return p.executors.cpu;
  if (cfg.limits.cpu !== null) return null;
  return hostCpuRange(cpus().length) ?? defaultVmCpus(cpus().length);
}

// Ce qui ne s'applique à une VM qu'arrêtée : sa mémoire, ses CPU, son disque,
// un partage qui manque. Rend leurs noms, ceux que dit la marque.
function vmPending(p: ProjectConfig, i: Instance, cpu: number | string | null, holdMemory = false): string[] {
  const pending: string[] = [];
  if (!holdMemory && (i.config["limits.memory"] ?? "") !== (p.executors.memory ?? "")) pending.push("memory");
  if ((i.config["limits.cpu"] ?? "") !== (cpu === null ? "" : String(cpu))) pending.push("cpu");
  if (p.executors.disk !== null && i.devices.root?.size !== p.executors.disk) pending.push("disk");
  const shares = ["workspace", ...Object.keys(p.repositories).flatMap((r) => [originDevice(r), teamDevice(r)])];
  if (shares.some((d) => !(d in i.devices))) pending.push("shares");
  return pending;
}

// Les paquets du projet ne sont pas ceux que la VM dit avoir installés.
const packagesPending = (p: ProjectConfig, i: Instance): boolean =>
  p.executors.packages.length > 0 && (i.config[PACKAGES_KEY] ?? "") !== p.executors.packages.join(" ");

// Une VM d'exécuteur au converge. Ce qui demande un redémarrage s'applique à une
// VM libre, arrêtée puis relancée ; une VM qui tient une mission n'est pas
// touchée : elle est marquée (RESTART_KEY), assign la refuse tant qu'elle tient
// la marque, et l'hôte la redémarre (restartFreeVm, ce même code) dès qu'elle
// est libre, au plus tard à l'attribution suivante. La marque ne part qu'une fois
// la VM revenue, pour qu'aucune mission n'arrive pendant le redémarrage.
// Rend vrai quand tous ses partages sont là.
// Relue à l'instant : une pause posée pendant l'appel l'emporte sur le démarrage.
async function pausedNow(ctx: Context, name: string): Promise<boolean> {
  // Seule une instance arrêtée est « en pause » ici : une marque d'attente sur un exécuteur qui tourne ne le retire pas du converge.
  const i = (await listInstancesOrFail(ctx)).find((x) => x.name === name);
  return i !== undefined && i.status === "Stopped" && pauseMarked(i.config);
}

// Le démarrage d'un converge (convergeExecutor, convergeVm) : sous le verrou des missions, comme la reprise et la pause elles-mêmes, seulement la
// relecture de la pause et le démarrage de l'instance, borné (une pause posée entre la lecture et le démarrage ne se perd pas). Ce qui attend
// l'intérieur de l'instance (l'agent de la VM, son état prêt) se fait après, hors du verrou : il durerait plus que l'attente des autres
// (assign, release, done, ask, pause, resume), comme le redémarrage de restarts.ts. Faux : en pause, rien démarré.
async function startUnlessPaused(ctx: Context, name: string, start: () => Promise<void>, after?: () => Promise<void>): Promise<boolean> {
  const started = await withMissionLock(async () => {
    if (await pausedNow(ctx, name)) return false;
    await start();
    return true;
  }, { target: name });
  if (started) await after?.();
  return started;
}

// Le démarrage d'une instance sous le verrou : l'`incus start` a un délai.
const startBounded = (ctx: Context, name: string): Promise<void> => ensureRunning(ctx, name, { timeoutMs: SERVICE_STOP_MS });

// L'attente d'une VM démarrée : son agent, puis son état prêt. Hors du verrou des missions.
async function awaitVm(ctx: Context, name: string): Promise<void> {
  ctx.out(`Waiting for ${name}'s VM agent...`);
  await waitAgent(ctx, name, { timeoutMs: VM_AGENT_MS });
  await waitReady(ctx, name);
}

// `extra` : ce que le marquage dit en plus de ce qui demande un redémarrage (les paquets d'une VM occupée,
// que l'hôte installera au redémarrage de la VM libre) ; une VM libre l'ignore.
// `holdStart` : une VM occupée, arrêtée, que la règle de la mémoire ne laisse pas démarrer (T-37) : ses réglages
// sont posés et marqués, elle reste arrêtée ; l'hôte la démarre dès que la place est libre (restarts.ts).
async function convergeVm(ctx: Context, cfg: ForgeConfig, p: ProjectConfig, name: string, busy: boolean, extra: string[] = [], holdMemory = false, holdStart = false): Promise<boolean> {
  const found = (await listInstancesOrFail(ctx)).find((i) => i.name === name);
  if (found === undefined) throw new ForgeError(`${name} is gone: run forge team converge again`);
  const cpu = vmCpuKey(cfg, p);
  const pending = vmPending(p, found, cpu, holdMemory);
  if ((pending.length > 0 || extra.length > 0) && busy) {
    const waits = [...pending, ...extra];
    await mustSucceed(`mark ${name}`, configSet(ctx, name, RESTART_KEY, waits.join(", ")));
    ctx.out(`NOTE: ${name} holds a mission: it waits for a restart (${waits.join(", ")}); the host restarts it once the mission is released, at the latest when the next one is assigned to it.`);
    if (!holdStart) await startUnlessPaused(ctx, name, () => startBounded(ctx, name), () => awaitVm(ctx, name));
    return !pending.includes("shares");
  }
  if (pending.length > 0) {
    ctx.out(`Restarting ${name} (${pending.join(", ")})...`);
    await stopVm(ctx, name);
    const e = p.executors;
    if (pending.includes("memory")) {
      await mustSucceed(`set ${name}'s memory`, e.memory === null ? configUnset(ctx, name, "limits.memory") : configSet(ctx, name, "limits.memory", e.memory));
    }
    if (pending.includes("cpu")) {
      await mustSucceed(`set ${name}'s cpu`, cpu === null ? configUnset(ctx, name, "limits.cpu") : configSet(ctx, name, "limits.cpu", String(cpu)));
    }
    if (pending.includes("disk") && e.disk !== null) {
      await mustSucceed(`set ${name}'s disk`, "root" in found.devices
        ? deviceSet(ctx, name, "root", { size: e.disk })
        : deviceOverride(ctx, name, "root", { size: e.disk }));
    }
    await addShares(ctx, p, name, join(workspacesDir(), name), new Set(Object.keys(found.devices)));
  }
  // En pause (forge team pause, peut-être pendant ce redémarrage) : ses réglages sont posés, elle reste
  // arrêtée ; forge team resume la démarre.
  if (holdStart || !(await startUnlessPaused(ctx, name, () => startBounded(ctx, name), () => awaitVm(ctx, name)))) return true;
  // La marque part en dernier : une VM qui n'est pas revenue reste refusée.
  if (found.config[RESTART_KEY] !== undefined) await mustSucceed(`clear ${name}'s restart mark`, configUnset(ctx, name, RESTART_KEY));
  if (found.config[RESTART_FAILED_KEY] !== undefined) await mustSucceed(`clear ${name}'s restart failure`, configUnset(ctx, name, RESTART_FAILED_KEY));
  return true;
}

// Le redémarrage d'une VM d'exécuteur libre marquée, fait par l'hôte (le service
// de l'API) : le converge de cet exécuteur, sans mission, donc le même code que
// `forge team converge` (réglages, partages, jeton, réglages de l'agent). Le
// service tourne sous le même utilisateur et lit les mêmes fichiers de l'hôte.
export async function restartFreeVm(ctx: Context, cfg: ForgeConfig, m: ProjectMember): Promise<void> {
  // Une VM marquée pour autre chose ne s'agrandit pas si la place manque (T-18) : seule la mémoire en place compte.
  requireProject(cfg);
  const fit = await vmFit(ctx, cfg, await listInstancesOrFail(ctx), m.name, (e) => e.target);
  await convergeExecutor(ctx, cfg, m, { busy: false, holdMemory: !fit.fits });
  // La VM a rétréci : ce qui attendait de la place (T-18) est créé, sans geste de l'humain.
  await createWaitingExecutors(ctx, cfg).catch((e) => ctx.err(`WARNING: creating the executors that waited for memory failed (${printableText(e instanceof Error ? e.message : "internal error").slice(0, 300)}): run forge team converge`));
}

// Les créations une à une dans ce processus : deux VM libérées en même temps ne
// comptent pas deux fois la même place.
let creating: Promise<void> = Promise.resolve();

// Crée les exécuteurs absents que la règle de la mémoire laisse maintenant
// passer. Au mieux : un échec (l'agent SSH que les miroirs demandent n'est pas
// là, par exemple) laisse l'exécuteur absent, et le prochain `forge team
// converge` le crée ; le message d'attente le dit.
// `ramBytes` et `create` : pour les tests seulement.
export function createWaitingExecutors(ctx: Context, cfg: ForgeConfig,
  t: { ramBytes?: number; create?: typeof provisionExecutor } = {}): Promise<void> {
  const run = creating.then(async () => {
    const p = cfg.project;
    // Seules les VM attendent : un container absent est affaire du converge de l'humain.
    if (p === null || p.executors.kind !== "vm") return;
    for (const m of projectMembers(p)) {
      if (m.kind !== "executor") continue;
      // L'état relu avant chaque création : un converge de l'humain a pu passer entre-temps.
      const instances = await listInstancesOrFail(ctx);
      if (instances.some((i) => i.name === m.name)) continue;
      // Seule la mémoire en place compte : une réduction qui n'a pas eu lieu ne libère rien.
      if (!(await vmFit(ctx, cfg, instances, m.name, (e) => e.target, t.ramBytes)).fits) continue;
      // Une préparation qui échoue (T-169) n'arrête que cet exécuteur : il est hors service, dit, et les autres se créent.
      await (t.create ?? provisionExecutor)(ctx, cfg, m).catch((e: unknown) => {
        if (!(e instanceof PrepareFailure)) throw e;
        ctx.err(`WARNING: ${printableText(e.message).slice(0, 300)}`);
      });
    }
  });
  creating = run.catch(() => {});
  return run;
}

// Ce que `forge project` applique tout de suite après un changement de réglage des VM : seulement ce que ce
// changement demande, sur une VM d'exécuteur déjà là, avec le code du converge (convergeVm, installPackages)
// sans le reste (fichiers, clones, jeton). `restart` : mémoire, CPU, disque ; `install` : les paquets.
// Ce qui dérangerait un agent au travail n'est jamais lancé sur une VM qui tient une mission : elle est
// marquée (RESTART_KEY), assign la refuse, et l'hôte la redémarre dès qu'elle est libre (restartFreeVm), ce
// qui installe aussi ses paquets. Rend vrai quand tout est appliqué, faux quand l'exécuteur attend.
export type ApplyScope = { install: boolean; restart: boolean };
export async function applyExecutorChange(ctx: Context, cfg: ForgeConfig, m: ProjectMember, scope: ApplyScope, busy: boolean): Promise<boolean> {
  const p = requireProject(cfg);
  if (p.executors.kind !== "vm" || (!scope.install && !scope.restart)) return true;
  const found = (await listInstancesOrFail(ctx)).find((i) => i.name === m.name);
  if (found === undefined) throw new ForgeError(`${m.name} is gone: run forge team converge again`);
  // Hors service (T-169) : ni paquets ni consignes ne s'y posent ; le script changé, ou forge team remove, le refait.
  const closed = prepareMark(found.config);
  if (closed === "unreadable" || (closed !== null && closed.state === "failed")) {
    ctx.out(`NOTE: ${m.name} is out of service (the project's preparation script failed on it): nothing is applied to it.`);
    return true;
  }
  if (busy) {
    const wait = (scope.install && p.executors.packages.length > 0) || packagesPending(p, found) ? ["packages"] : [];
    if (scope.restart) {
      // Une VM qui tient une mission et qui est arrêtée ne démarre pas si la place manque (T-37) : seule la
      // mémoire en place compte, comme à l'attribution. Une VM en pause ne démarre jamais ici.
      const stopped = found.status === "Stopped" && !pauseMarked(found.config);
      const fit = stopped ? await vmFit(ctx, cfg, await listInstancesOrFail(ctx), m.name, (e) => e.inPlace) : { fits: true as const };
      if (!fit.fits) {
        ctx.out(`WAITING: ${missingMessage(m.name, "start", fit)}: it stays stopped; the host starts it once memory is free.`);
        // Laissée arrêtée par la règle : marquée, le minuteur la réessaie (T-37).
        await markMemoryStopped(ctx, m.name);
      }
      await convergeVm(ctx, cfg, p, m.name, true, wait, false, !fit.fits);
      return fit.fits && vmPending(p, found, vmCpuKey(cfg, p)).length === 0 && wait.length === 0;
    }
    if (wait.length === 0) return true;
    // Rien à redémarrer maintenant : seulement l'attente des paquets, avec ce qui attendait déjà.
    const waits = [...new Set([...(found.config[RESTART_KEY]?.split(", ") ?? []), ...wait])];
    await mustSucceed(`mark ${m.name}`, configSet(ctx, m.name, RESTART_KEY, waits.join(", ")));
    ctx.out(`NOTE: ${m.name} holds a mission: it waits (${waits.join(", ")}); the host does it once the mission is released, and it takes no new mission until then.`);
    return false;
  }
  // Une VM libre ne grandit ni ne démarre si la place manque (T-18) : seule la mémoire en place compte.
  const running = found.status !== "Stopped";
  const grows = scope.restart && vmPending(p, found, vmCpuKey(cfg, p)).includes("memory");
  // Ce qu'elle prendra : la nouvelle limite si elle change, sinon celle en place (un démarrage).
  const fit = running && !grows ? { fits: true as const }
    : await vmFit(ctx, cfg, await listInstancesOrFail(ctx), m.name, (e) => (grows ? e.target : e.inPlace));
  if (!fit.fits) {
    ctx.out(`WAITING: ${missingMessage(m.name, running ? "growth" : "start", fit)}: run forge team converge again once memory is free.`);
    // Une VM qui tourne s'applique sans sa mémoire ; une VM arrêtée ne démarre pas.
    if (running) await convergeVm(ctx, cfg, p, m.name, false, [], true);
    return false;
  }
  if (scope.restart) await convergeVm(ctx, cfg, p, m.name, false);
  else await startVm(ctx, m.name);
  if (scope.install) {
    // Comme la création et la convergence : un échec d'installation n'empêche pas les consignes (elles disent ce qui est
    // vraiment installé), puis l'échec remonte.
    let failure: unknown = null;
    await installPackages(ctx, m.name, p.executors.packages).catch((e: unknown) => { failure = e; });
    // La liste change : les consignes de la session suivante la disent.
    await installAgentFiles(ctx, await withPackages(ctx, p, agentFiles(p, m)), vmAccess(cfg, readSecret(m.name) ?? ensureSecret(m.name)), trustedDirs(p));
    if (failure !== null) throw failure;
  }
  return true;
}

// Un arrêt propre, borné ; puis forcé : la VM est libre, et l'agent, root, peut
// ignorer la demande d'arrêt.
async function stopVm(ctx: Context, name: string): Promise<void> {
  if ((await listInstances(ctx)).find((i) => i.name === name)?.status === "Stopped") return;
  const clean = await instanceCall(ctx, name, ["stop", name, "--timeout", "60"], { timeoutMs: SERVICE_STOP_MS });
  if (clean.code === 0) return;
  await mustSucceed(`stop ${name}`, instanceCall(ctx, name, ["stop", name, "--force"], { timeoutMs: SERVICE_STOP_MS }));
}

// Les paquets du projet, en root, d'un seul apt-get (spec 5.1) ; apt n'installe
// que ce qui manque. Un échec arrête cet exécuteur, avec la dernière ligne d'apt.
async function installPackages(ctx: Context, name: string, packages: string[]): Promise<void> {
  if (packages.length === 0) return;
  ctx.out(`Installing ${packages.join(" ")} in ${name}...`);
  const r = await instanceCall(ctx, name, ["exec", name, "--env", "DEBIAN_FRONTEND=noninteractive", "--",
    "sh", "-c", 'apt-get update -q && apt-get install -y -q -- "$@"', "sh", ...packages], { timeoutMs: PACKAGES_MS });
  if (r.code === 0 && !r.timedOut) {
    await mustSucceed(`record ${name}'s packages`, configSet(ctx, name, PACKAGES_KEY, packages.join(" ")));
    return;
  }
  // La ligne vient de la VM, où l'agent est root : rendue imprimable et coupée.
  const last = `${r.stderr}\n${r.stdout}`.split("\n").map((l) => l.trim()).filter((l) => l !== "").at(-1);
  const why = r.timedOut ? `no answer after ${PACKAGES_MS / 60_000} min` : last === undefined ? `exit code ${r.code}` : printableText(last.slice(0, 500));
  throw new ForgeError(`${name}: installing ${packages.join(" ")} failed: ${why}`);
}

// Les filtres LFS globaux d'aiuser : avec le smudge dès qu'un dépôt lit ses
// objets LFS (chaque clone règle ensuite le sien, `--local`).
const lfsFilters = (p: ProjectConfig) => (Object.values(p.repositories).some((r) => r.lfs) ? LFS_FILTERS_READ : LFS_FILTERS_INSTALL);

// Les fichiers que forge et Claude Code écrivent dans le clone, jamais du travail.
const EXCLUDED = ["/.claude/bash-audit.log", "/.claude/settings.local.json"];

// Idempotent : les filtres LFS globaux, puis par dépôt les deux devices s'ils
// manquent, le clone s'il manque, et à chaque passage le remote `team` et
// les exclusions (EXCLUDED), qu'un clone interrompu après coup n'aurait pas.
// Git ne tourne que dans le container, en aiuser.
async function ensureRepos(ctx: Context, p: ProjectConfig, name: string): Promise<void> {
  const present = new Set(await deviceNames(ctx, name));
  // Les filtres d'abord : un clone LFS fait le smudge depuis le miroir.
  await mustSucceed(`git-lfs filters in ${name}`, execAsAgent(ctx, name, lfsFilters(p)));
  for (const [repo, { repo: ownerRepo, lfs }] of Object.entries(p.repositories)) {
    const origin = `${ORIGINS_MOUNT}/${repo}.git`;
    const team = `${TEAMS_MOUNT}/${repo}.git`;
    for (const [device, source, path] of [
      [originDevice(repo), repoOriginMirror(repo), origin], [teamDevice(repo), repoTeamMirror(repo), team],
    ]) {
      if (present.has(device)) continue;
      ctx.out(`Mounting ${source} in ${name} (read-only)...`);
      await mustSucceed(`mount ${device}`, ctx.exec(incus("config", "device", "add", name, device, "disk",
        `source=${source}`, `path=${path}`, "readonly=true")));
    }
    const dir = cloneDir(repo);
    if ((await execAsAgentArgv(ctx, name, ["test", "-d", `${dir}/.git`])).code !== 0) {
      await cloneRepo(ctx, name, repo, ownerRepo, lfs);
    } else {
      await noteLfsChange(ctx, name, repo, lfs);
    }
    if ((await execAsAgentArgv(ctx, name, ["git", "-C", dir, "remote", "get-url", "team"])).code !== 0) {
      await mustSucceed(`add the team remote of ${repo}`, execAsAgentArgv(ctx, name, ["git", "-C", dir, "remote", "add", "team", team]));
    }
    // Le hook écrit son journal d'audit dans <cwd>/.claude, et Claude Code y
    // range ses permissions locales (settings.local.json) : sans ces
    // exclusions, un clone neuf paraîtrait sale. `repo` suit REPO_NAME.
    const excludes = EXCLUDED.map((x) => `{ grep -qxF '${x}' .git/info/exclude || echo '${x}' >> .git/info/exclude; }`).join(" && ");
    await mustSucceed("clone excludes", execAsAgent(ctx, name, `cd ${dir} && ${excludes}`));
  }
}

// Un clone garde le réglage LFS de son premier clone (`--skip-smudge` sans
// `lfs`) : un dépôt dont `lfs` a changé depuis le garde tel quel, il peut porter
// du travail. converge le dit (#190, point 9). Un réglage illisible : rien.
async function noteLfsChange(ctx: Context, name: string, repo: string, lfs: boolean): Promise<void> {
  const r = await execAsAgentArgv(ctx, name, ["git", "-C", cloneDir(repo), "config", "--local", "--get", "filter.lfs.smudge"]);
  if (r.code !== 0 || !r.stdout.includes("git-lfs smudge")) return;
  const skips = r.stdout.includes("--skip");
  if (skips !== lfs) return;
  ctx.out(`NOTE: ${name}: the clone of ${repo} was made with lfs ${!lfs}, and the project now says lfs ${lfs}: ` +
    `the clone stays as it is (it may hold work); remove ${cloneDir(repo)} once nothing works in it, then converge again to clone it anew.`);
}

async function cloneRepo(ctx: Context, name: string, repo: string, ownerRepo: string, lfs: boolean): Promise<void> {
  const origin = `${ORIGINS_MOUNT}/${repo}.git`;
  const dir = cloneDir(repo);
  ctx.out(`Cloning ${ownerRepo} into ${name}:${dir}...`);
  // Sans `lfs`, pas de smudge : le miroir n'a aucun objet LFS et le container
  // n'a pas de réseau vers eux. Avec, les objets se lisent dans le miroir.
  const clone = lfs
    ? ["git", "clone", ...lfsMirrorConfig(origin).flatMap(([k, v]) => ["-c", `${k}=${v}`]), "--no-local", origin, dir]
    : ["env", "GIT_LFS_SKIP_SMUDGE=1", "git", "clone", "--no-local", origin, dir];
  await mustSucceed(`clone ${repo} in ${name}`, execAsAgentArgv(ctx, name, clone, { timeoutMs: INSTANCE_LONG_MS }));
  // Les hooks LFS et le filtre de ce clone (`--local`) : un dépôt sans `lfs`
  // garde le smudge sauté même quand un autre dépôt le fait.
  const hooks = await execAsAgentArgv(ctx, name, ["git", "-C", dir, "lfs", "install", "--local", ...(lfs ? [] : ["--skip-smudge"])]);
  if (hooks.code !== 0) {
    ctx.err(`WARNING: installing git-lfs hooks in ${dir} failed: ${answerText(hooks.stderr) || `exit code ${hooks.code}`}`);
  }
}

// ---------------------------------------------------------------- aperçu

// Le container d'aperçu du projet (spec 2026-12-14-host-preview-design.md, §4) :
// le code des agents y tourne pour l'humain, jamais sur son Mac. Un exécuteur
// avec moins de pouvoirs : l'image et le profil d'un exécuteur (son ACL, ou la
// stricte quand les exécuteurs le sont), les miroirs en lecture seule, et rien
// d'autre : ni connexion d'agent (Claude, Codex, OpenCode), ni identité git, ni
// plugin, ni socket de l'API. Jamais une VM : le profil des VM laisse passer le
// port de l'API des containers. Il n'est pas un membre du projet
// (projectMembers) : l'API ne lui donne aucun canal, et son rôle `preview`
// n'ouvre aucun des gestes d'un `executor` (upload-pack, team remove, apply).
export const PREVIEW = "agent-preview";
export const PREVIEW_ROLE = "preview";
// Ce que le container a été construit pour (image, mode, mémoire, dépôts) : un
// autre réglage le fait reconstruire, rien n'y étant à garder.
export const PREVIEW_SPEC_KEY = "user.forge.preview-spec";
// L'état propre, restauré avant chaque aperçu : rien de ce que le code d'un
// ticket a écrit (~/.npmrc, un magasin de paquets, un hook git global) n'atteint
// l'aperçu suivant.
export const PREVIEW_SNAPSHOT = "clean";
export const DEFAULT_PREVIEW_MEMORY = "2GiB";

export const previewMemory = (p: ProjectConfig): string => p.preview?.memory ?? DEFAULT_PREVIEW_MEMORY;

// Le lanceur des étapes et des services (containers/common/forge-preview-run), posé dans l'état propre.
export const PREVIEW_RUNNER = "/usr/local/bin/forge-preview-run";
const previewRunnerSource = () => join(repoRoot(), "containers", "common", "forge-preview-run");
// Le relais d'une connexion du Mac jusqu'à un service (containers/common/forge-pipe), posé lui aussi dans l'état propre.
export const PREVIEW_PIPE = "/usr/local/bin/forge-pipe";
const previewPipeSource = () => join(repoRoot(), "containers", "common", "forge-pipe");
// Le geste qui pose un fichier d'environnement dans la copie du dépôt (containers/common/forge-preview-env), en aiuser.
export const PREVIEW_ENV_WRITER = "/usr/local/bin/forge-preview-env";
const previewEnvWriterSource = () => join(repoRoot(), "containers", "common", "forge-preview-env");
// Le clone du commit de l'aperçu, dans le home d'aiuser : l'état propre n'en a pas.
export const PREVIEW_DIR = "/home/aiuser/preview";

function previewSpec(p: ProjectConfig, image: string): string {
  const repos = Object.entries(p.repositories).map(([name, r]) => [name, r.lfs]).sort();
  const runner = createHash("sha256").update(readFileSync(previewRunnerSource())).update(readFileSync(previewPipeSource())).update(readFileSync(previewEnvWriterSource())).digest("hex").slice(0, 16);
  // `egress` : l'aperçu d'avant avait la sortie ouverte (ou la règle d'un exécuteur strict) ; il est reconstruit.
  return JSON.stringify({ image, strict: p.executors.strict, egress: "proxy", memory: previewMemory(p), repos, runner });
}

export async function previewInstance(ctx: Context): Promise<Instance | undefined> {
  return (await listInstancesOrFail(ctx)).find((i) => i.name === PREVIEW);
}

async function hasCleanSnapshot(ctx: Context): Promise<boolean> {
  const r = await mustSucceed(`list the snapshots of ${PREVIEW}`,
    ctx.exec(incus("snapshot", "list", PREVIEW, "--format", "csv", "--columns", "n")));
  return r.stdout.split("\n").some((l) => l.trim() === PREVIEW_SNAPSHOT);
}

// Un arrêt propre, borné, puis forcé : rien n'est à garder dans l'aperçu.
export async function stopPreviewInstance(ctx: Context): Promise<void> {
  const clean = await instanceCall(ctx, PREVIEW, ["stop", PREVIEW, "--timeout", "30"], { timeoutMs: SERVICE_STOP_MS });
  if (clean.code === 0) return;
  await mustSucceed(`stop ${PREVIEW}`, instanceCall(ctx, PREVIEW, ["stop", PREVIEW, "--force"], { timeoutMs: SERVICE_STOP_MS }));
}

// Le container d'aperçu, construit s'il manque ou ne répond plus à la config, et
// laissé arrêté, son état propre pris. Une instance de ce nom qui n'est pas un
// aperçu de forge (un autre rôle) est refusée, jamais touchée.
export async function ensurePreview(ctx: Context, cfg: ForgeConfig): Promise<void> {
  const p = requireProject(cfg);
  await requireRuntime(ctx);
  const image = await latestImageCommit(ctx);
  const spec = previewSpec(p, image);
  const found = await previewInstance(ctx);
  if (found !== undefined) {
    if (found.config["user.forge.role"] !== PREVIEW_ROLE) {
      throw new ForgeError(`${PREVIEW} exists and is not forge's preview container (role ${printableText(found.config["user.forge.role"] ?? "none")}): forge leaves it alone; remove or rename it`);
    }
    if (found.type === "container" && found.config[PROVISIONING_KEY] === undefined && found.config[PREVIEW_SPEC_KEY] === spec && await hasCleanSnapshot(ctx)) return;
    ctx.out(`Rebuilding ${PREVIEW} (the project or the image changed, or its build did not finish)...`);
    if (found.status === "Running") await stopPreviewInstance(ctx);
    await mustSucceed(`delete ${PREVIEW}`, deleteInstance(ctx, PREVIEW));
  }
  // Les miroirs sont ceux du projet : l'aperçu n'en crée pas (ils demandent
  // l'agent SSH de l'humain, que l'aperçu ne reçoit jamais).
  for (const repo of Object.keys(p.repositories)) {
    if (!existsSync(repoOriginMirror(repo)) || !existsSync(repoTeamMirror(repo))) {
      throw new ForgeError(`the mirrors of ${repo} are not on the host yet: run forge team up first`);
    }
  }
  const plan = await requireStrictRuntime(ctx);
  await launch(ctx, PREVIEW, ["-c", `${PROVISIONING_KEY}=${PREVIEW}`, "-c", `user.forge.role=${PREVIEW_ROLE}`,
    "-c", `limits.memory=${previewMemory(p)}`], plan);
  for (const repo of Object.keys(p.repositories)) {
    for (const [device, source, path] of [
      [originDevice(repo), repoOriginMirror(repo), `${ORIGINS_MOUNT}/${repo}.git`],
      [teamDevice(repo), repoTeamMirror(repo), `${TEAMS_MOUNT}/${repo}.git`],
    ]) {
      await mustSucceed(`mount ${device}`, ctx.exec(incus("config", "device", "add", PREVIEW, device, "disk",
        `source=${source}`, `path=${path}`, "readonly=true")));
    }
  }
  // Les filtres LFS du clone que l'aperçu fera depuis le miroir.
  await mustSucceed(`git-lfs filters in ${PREVIEW}`, execAsAgent(ctx, PREVIEW, lfsFilters(p)));
  await mustSucceed("push forge-preview-run", writeForgeFile(ctx, PREVIEW, PREVIEW_RUNNER, { file: previewRunnerSource() }, { mode: "755" }));
  await mustSucceed("push forge-pipe", writeForgeFile(ctx, PREVIEW, PREVIEW_PIPE, { file: previewPipeSource() }, { mode: "755" }));
  await mustSucceed("push forge-preview-env", writeForgeFile(ctx, PREVIEW, PREVIEW_ENV_WRITER, { file: previewEnvWriterSource() }, { mode: "755" }));
  await mustSucceed("stamp image commit", configSet(ctx, PREVIEW, "user.forge.image_commit", image));
  await mustSucceed("record the preview's settings", configSet(ctx, PREVIEW, PREVIEW_SPEC_KEY, spec));
  await mustSucceed("clear provisioning marker", configUnset(ctx, PREVIEW, PROVISIONING_KEY));
  await stopPreviewInstance(ctx);
  await mustSucceed(`snapshot ${PREVIEW}`, ctx.exec(incus("snapshot", "create", PREVIEW, PREVIEW_SNAPSHOT)));
  ctx.out(`Container ${PREVIEW} built.`);
}

// Avant chaque aperçu : le container construit, remis à son état propre, démarré
// (avec la vérification du mode de sortie de tout démarrage). L'aperçu ne lit plus
// project.executors.env (T-46) : ses variables sont celles du dépôt, chez l'hôte (preview-env).
export async function preparePreview(ctx: Context, cfg: ForgeConfig): Promise<void> {
  const p = requireProject(cfg);
  await ensurePreview(ctx, cfg);
  const found = await previewInstance(ctx);
  if (found?.status === "Running") await stopPreviewInstance(ctx);
  await mustSucceed(`restore ${PREVIEW}`, ctx.exec(incus("snapshot", "restore", PREVIEW, PREVIEW_SNAPSHOT)));
  await ensureRunning(ctx, PREVIEW);
  await waitReady(ctx, PREVIEW);
}

/**
 * Un projet dont `project.executors.env` servait l'aperçu : l'aperçu ne le lit plus, la ligne dit quoi recopier où.
 * Aucune valeur n'est lue ni dite ; rien si le projet n'en a pas. La ligne se dit une fois, puis quand son texte change :
 * l'empreinte du texte dit est gardée à côté de la configuration (aucune valeur dedans), et un lancement ou un converge
 * qui trouve la même empreinte se tait. Une empreinte qu'on ne peut pas écrire se paie d'une ligne de plus, jamais d'un échec.
 */
export function executorsEnvNotice(ctx: Context, p: ProjectConfig): void {
  if (p.executors.env === null) return;
  const text = "NOTE: the preview no longer reads project.executors.env. Copy the variables it needs into the repository's preview " +
    "settings (the Prévisualisation tab of the console's Settings, or forge call preview-env.write): " +
    "each file with its place in the repository, the variables without a file for every step and service. The executors keep reading that file.";
  const stamp = join(dirname(configPath()), "executors-env-notice");
  const digest = createHash("sha256").update(text).digest("hex");
  try { if (readFileSync(stamp, "utf8").trim() === digest) return; } catch { /* jamais dit */ }
  ctx.err(text);
  try { writeFileSync(stamp, `${digest}\n`, { mode: 0o600 }); } catch { /* dit encore au prochain lancement */ }
}

// Le commit de l'aperçu, cloné en aiuser depuis le miroir monté (celui d'équipe pour un ticket, celui
// d'origine pour la base) puis posé détaché : le geste du container, jamais un git de l'hôte dans son
// dossier (principe 7). Un dépôt sans `lfs` saute le smudge, comme le clone d'un exécuteur.
export async function clonePreview(ctx: Context, p: ProjectConfig, repo: string, mirror: "origin" | "team", sha: string): Promise<void> {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new ForgeError(`not a commit: ${printableText(sha)}`);
  const source = `${mirror === "origin" ? ORIGINS_MOUNT : TEAMS_MOUNT}/${repo}.git`;
  const lfs = p.repositories[repo]?.lfs === true;
  const clone = lfs
    ? ["git", "clone", "--no-checkout", ...lfsMirrorConfig(source).flatMap(([k, v]) => ["-c", `${k}=${v}`]), "--no-local", source, PREVIEW_DIR]
    : ["env", "GIT_LFS_SKIP_SMUDGE=1", "git", "clone", "--no-checkout", "--no-local", source, PREVIEW_DIR];
  await mustSucceed(`clone ${repo} in ${PREVIEW}`, execAsAgentArgv(ctx, PREVIEW, clone, { timeoutMs: INSTANCE_LONG_MS }));
  const checkout = lfs ? ["git", "-C", PREVIEW_DIR, "checkout", "--detach", sha]
    : ["env", "GIT_LFS_SKIP_SMUDGE=1", "git", "-C", PREVIEW_DIR, "checkout", "--detach", sha];
  await mustSucceed(`check out ${sha.slice(0, 12)} in ${PREVIEW}`, execAsAgentArgv(ctx, PREVIEW, checkout, { timeoutMs: INSTANCE_LONG_MS }));
}

// Arrête l'aperçu ; rien s'il n'y en a pas. Jamais une instance d'un autre rôle.
export async function stopPreview(ctx: Context): Promise<boolean> {
  const found = await previewInstance(ctx);
  if (found === undefined || found.config["user.forge.role"] !== PREVIEW_ROLE || found.status !== "Running") return false;
  await stopPreviewInstance(ctx);
  return true;
}

// ---------------------------------------------------------------- contrôle

export async function provisionControl(ctx: Context, cfg: ForgeConfig, m: ProjectMember): Promise<void> {
  const p = requireProject(cfg);
  const member = agentFiles(p, m);
  requireSomeAgentCredential();
  const identity = p.gitIdentity ?? await hostGitIdentity(ctx);
  await requireRuntime(ctx);
  const plan = await requireStrictRuntime(ctx);
  briefsDir(p);

  const limit = p.control.memory !== null ? ["-c", `limits.memory=${p.control.memory}`] : [];
  await launch(ctx, m.name, ["-c", `${PROVISIONING_KEY}=${m.name}`, "-c", "user.forge.role=control", "-c", `${BOOT_KEY}=true`, ...limit], plan);
  // Le contrôle ne garde que le Pilote (T-75) : ni la base des tickets, ni l'orchestrateur, ni les
  // identifiants du connecteur ; ils sont dans le conteneur de l'orchestrateur (ensureOrchestrator).
  await ensureControlWorkspace(ctx, p, m.name);
  await ensureBriefStore(ctx, p, m.name, "control");
  await configureGit(ctx, m.name, identity);
  await pushAgentState(ctx, m.name);
  await trustClones(ctx, p, m.name, ["/workspace"]);
  await installAgentFiles(ctx, member, "pilot", ["/workspace", ...trustedDirs(p)]);
  await finish(ctx, member, false);
}

// Les devices qui disent qu'un contrôle d'avant T-75 tient encore l'orchestrateur et sa base : tant que la
// migration (T-75.4) ne l'a pas déplacé, converge n'y touche pas, et le service qui y tourne continue de servir.
const LEGACY_DEVICES = ["tickets", "orch-state", "briefs-orch", "forge-api"];
export async function holdsOrchestrator(ctx: Context, name: string): Promise<boolean> {
  const present = await deviceNames(ctx, name);
  return LEGACY_DEVICES.some((d) => present.includes(d));
}

// Le contrôle déjà là : le workspace et les clones du Pilote (un contrôle de la
// partie 1 n'en a pas : ils s'ajoutent, sans le recréer), ses fichiers et le
// canal du Pilote. Un contrôle qui tient encore l'orchestrateur (avant la migration) le garde tel quel.
export async function convergeControl(ctx: Context, cfg: ForgeConfig, m: ProjectMember): Promise<{ instructionsChanged: boolean }> {
  const p = requireProject(cfg);
  await ensureRunning(ctx, m.name);
  await applyMemory(ctx, m.name, p.control.memory);
  await applyBoot(ctx, m.name, true);
  // Migré (le conteneur de l'orchestrateur est scellé) : le Pilote a son canal, même si le nettoyage de l'ancien
  // orchestrateur (forge-api, etc.) a échoué et reste à finir au converge suivant.
  const migrated = (await listInstancesOrFail(ctx)).some((i) => i.name === ORCHESTRATOR && i.config[PROVISIONING_KEY] === undefined);
  const legacy = !migrated && await holdsOrchestrator(ctx, m.name);
  if (legacy) ctx.out(`NOTE: ${m.name} still runs the orchestrator (an installation of before the orchestrator's own container): it is left as it is.`);
  await ensureControlWorkspace(ctx, p, m.name);
  await ensureBriefStore(ctx, p, m.name, "control");
  const member = agentFiles(p, m);
  await pushAgentState(ctx, m.name, { converge: true });
  await dropModeMarkers(ctx, m.name);
  await trustClones(ctx, p, m.name, ["/workspace"]);
  return installAgentFiles(ctx, member, legacy ? ORCH_SOCKET : "pilot", ["/workspace", ...trustedDirs(p)]);
}

// Le workspace du Pilote (/workspace, un dossier de l'hôte, ses notes y
// survivent à la recréation du container) et un clone de chaque dépôt, tiré des
// miroirs montés en lecture seule, comme chez un exécuteur. Idempotent.
async function ensureControlWorkspace(ctx: Context, p: ProjectConfig, name: string): Promise<void> {
  const present = new Set(await deviceNames(ctx, name));
  if (!present.has("workspace")) {
    const dir = join(workspacesDir(), name);
    mkdirSync(dir, { recursive: true });
    ctx.out("Mounting the workspace...");
    await mustSucceed("mount workspace", ctx.exec(incus("config", "device", "add", name, "workspace", "disk",
      `source=${dir}`, "path=/workspace")));
  }
  // Les miroirs des dépôts dont les devices manquent (SSH, agent de l'humain).
  const added = Object.fromEntries(Object.entries(p.repositories)
    .filter(([repo]) => !present.has(originDevice(repo)) || !present.has(teamDevice(repo))));
  if (Object.keys(added).length > 0) {
    if (Object.values(added).some((r) => r.lfs)) await requireHostLfs(ctx);
    await ensureRepoMirrors(ctx, { ...p, repositories: added });
  }
  await ensureRepos(ctx, p, name);
}

async function requireOrchestratorImage(ctx: Context, name: string): Promise<void> {
  for (const probe of [["which", "setfacl"], ["test", "-x", "/usr/bin/node"]]) {
    if ((await execArgv(ctx, name, probe)).code !== 0) throw new ForgeError(NO_ORCH);
  }
}

// Le compte de service de l'orchestrateur, dans SON conteneur : sans login, sans sudo, du groupe d'aiuser (1001,
// celui sous lequel l'humain voit la base : l'ACL de la base le lui ouvre). L'image ne le porte plus ; une image
// d'avant le porte déjà. Sa maison, 0700, tient la base, les identifiants du connecteur et du Studio.
async function ensureOrchUser(ctx: Context, name: string): Promise<void> {
  if ((await execArgv(ctx, name, ["getent", "passwd", ORCH_USER])).code !== 0) {
    await mustSucceed("create the orchestrator's user", execArgv(ctx, name, ["useradd", "--system", "--uid", String(ORCH_SOCKET.uid),
      "--user-group", "--groups", "aiuser", "--no-create-home", "--home-dir", ORCH_HOME, "--shell", "/usr/sbin/nologin", ORCH_USER]));
  }
  await mustSucceed(`prepare ${ORCH_HOME}`, execArgv(ctx, name, ["install", "-d", "-o", ORCH_USER, "-g", ORCH_USER, "-m", "0700", ORCH_HOME]));
}

// La base des tickets : un dossier de l'humain sur l'hôte (créé en 0770 s'il
// manque), monté en lecture-écriture sous la maison de forge-orch, sans
// `shift` (le raw.idmap du profil y fait voir l'humain en 1001). Dedans, en
// root : le groupe 1001, le setgid, et l'ACL par défaut qui garde ce que crée
// chaque côté (l'humain, quel que soit son umask, ou forge-orch) inscriptible
// par l'autre.
async function ensureTicketBase(ctx: Context, p: ProjectConfig, name: string): Promise<void> {
  const base = ticketsBase(p);
  if (!existsSync(base)) {
    mkdirSync(base, { recursive: true });
    chmodSync(base, 0o770);
  }
  // Avant le device : Incus créerait en root un parent manquant du point de montage.
  await mustSucceed(`prepare ${ORCH_HOME}`, execArgv(ctx, name,
    ["install", "-d", "-o", ORCH_USER, "-g", ORCH_USER, "-m", "0700", ORCH_HOME]));
  if (!(await deviceNames(ctx, name)).includes(TICKETS_DEVICE)) {
    ctx.out(`Mounting the ticket base ${base} in ${name}...`);
    await mustSucceed("mount the ticket base", ctx.exec(incus("config", "device", "add", name, TICKETS_DEVICE, "disk",
      `source=${base}`, `path=${TICKETS_MOUNT}`)));
  }
  for (const argv of [
    ["chgrp", "-R", AIUSER_GROUP, TICKETS_MOUNT],
    ["chmod", "2770", TICKETS_MOUNT],
    ["setfacl", "-R", "-m", `g:${AIUSER_GROUP}:rwX`, "-m", `d:g:${AIUSER_GROUP}:rwX`, TICKETS_MOUNT],
  ]) {
    await mustSucceed(`${argv[0]} the ticket base`, execArgv(ctx, name, argv));
  }
}

// Le dossier des briefs (spec des briefs, §6.1), en lecture seule dans les deux conteneurs qui le lisent :
// dans le contrôle, sous /workspace, où le Pilote le lit comme des fichiers ; dans le conteneur de
// l'orchestrateur, sous la maison de forge-orch. L'hôte est le seul à y écrire : l'orchestrateur lui demande
// d'écrire un brief ou de poser des liens par l'API (brief-write, brief-links). Le dossier est en 0750 sur
// l'hôte, à son groupe, qui est 1001 dans les deux : forge-orch, de ce groupe, le lit. Le device
// inscriptible d'un contrôle d'avant (briefs-rw) est retiré. Les exécuteurs ne le montent pas.
export const BRIEFS_MOUNT = "/workspace/briefs";
export const BRIEFS_ORCH_MOUNT = `${ORCH_HOME}/briefs`;

async function ensureBriefStore(ctx: Context, p: ProjectConfig, name: string, holder: "control" | "orchestrator"): Promise<void> {
  const store = briefsDir(p);
  const present = new Set(await deviceNames(ctx, name));
  if (holder === "orchestrator") {
    if (!present.has("briefs-orch")) {
      ctx.out(`Mounting the brief store ${store} in ${name}, read-only...`);
      await mustSucceed("mount the brief store read-only for the orchestrator", ctx.exec(incus("config", "device", "add", name, "briefs-orch", "disk",
        `source=${store}`, `path=${BRIEFS_ORCH_MOUNT}`, "readonly=true")));
    }
    return;
  }
  if (present.has("briefs-rw")) {
    await mustSucceed("unmount the writable brief store", ctx.exec(incus("config", "device", "remove", name, "briefs-rw")));
  }
  if (!present.has("briefs")) {
    // Le point de montage, dans le workspace de l'hôte : créé ici par
    // l'utilisateur forge, sinon Incus le créerait en root du container, un
    // dossier que l'utilisateur forge ne pourrait plus retirer.
    mkdirSync(join(workspacesDir(), name, "briefs"), { recursive: true });
    await mustSucceed("mount the brief store read-only", ctx.exec(incus("config", "device", "add", name, "briefs", "disk",
      `source=${store}`, `path=${BRIEFS_MOUNT}`, "readonly=true")));
  }
}

// ---------------------------------------------------------------- l'orchestrateur

// Le code de l'orchestrateur dans le contrôle : chaque fichier .ts de CONTROL_SOURCES, à son chemin du
// dépôt sous ORCH_DIR (/opt/forge/containers/control/src/orchestrator/tick.ts), pour que ses imports relatifs tiennent
// (il n'importe que node:* et ce qui est copié : tests/import-rule.test.ts le lit ici). Plan des
// sous-projets, décision 11.
export const ORCH_DIR = "/opt/forge";
export const CONTROL_SOURCES: readonly string[] = [
  "containers/control/src/human-client.ts",
  "containers/control/src/orchestrator.ts",
  "containers/control/src/orchestrator/",
  "containers/control/src/studio/",
  "containers/control/src/tickets/",
  "shared/src/studio-http.ts",
  "shared/src/container-api/",
  "shared/src/safe-text/title.ts",
  "shared/src/ticket/",
];
// Ce que l'hôte lance, en forge-orch dans le contrôle, pour le canal réservé (rpc/control.ts).
export const HUMAN_CLIENT = `${ORCH_DIR}/containers/control/src/human-client.ts`;
export const ORCH_UNIT = "/etc/systemd/system/forge-orchestrator.service";
export const ORCH_SERVICE = "forge-orchestrator";
// Le canal local de l'orchestrateur (plan 2c), dans le dossier d'exécution que
// systemd crée pour le service : forge-orch possède la socket, le groupe
// d'aiuser peut l'écrire (660). Les exécuteurs n'en ont pas.
export const CHANNEL_SOCKET = "/run/forge-orch/channel.sock";
// Le canal réservé aux gestes de l'humain (plan 3d) : 600 à forge-orch, que
// l'hôte atteint en lançant human-client.ts sous cet utilisateur.
export const HUMAN_SOCKET = HUMAN_SOCKET_PATH;
const ORCH_MANIFEST = `${ORCH_DIR}/.manifest`;
const ORCH_STATE = `${ORCH_HOME}/state`;
const STATE_DEVICE = "orch-state";

// Le dossier de l'état de l'orchestrateur sur l'hôte : un par projet Incus.
export function orchestratorStateDir(): string {
  return join(orchestratorDataDir(), forgeProject());
}

// L'état de l'orchestrateur (son curseur et ses ids vus, issue 201) : un
// dossier de l'hôte, à l'utilisateur forge, 0700, monté sur ORCH_STATE. Il
// survit à la recréation du conteneur. Dans le conteneur, ce dossier appartient
// à aiuser (raw.idmap) : une ACL nommée l'ouvre à forge-orch, la maison 0700
// de forge-orch le garde de tout autre. Jamais de chown : le dossier de l'hôte
// resterait à un uid du conteneur.
async function ensureOrchestratorState(ctx: Context, name: string): Promise<void> {
  const dir = orchestratorStateDir();
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
  }
  // Avant le device : Incus créerait en root un parent manquant du point de montage.
  await mustSucceed(`prepare ${ORCH_HOME}`, execArgv(ctx, name,
    ["install", "-d", "-o", ORCH_USER, "-g", ORCH_USER, "-m", "0700", ORCH_HOME]));
  if (!(await deviceNames(ctx, name)).includes(STATE_DEVICE)) {
    ctx.out(`Mounting the orchestrator's state ${dir} in ${name}...`);
    await mustSucceed("mount the orchestrator's state", ctx.exec(incus("config", "device", "add", name, STATE_DEVICE, "disk",
      `source=${dir}`, `path=${ORCH_STATE}`)));
  }
  await mustSucceed("open the orchestrator's state to forge-orch", execArgv(ctx, name,
    ["setfacl", "-R", "-m", `u:${ORCH_USER}:rwX`, "-m", `d:u:${ORCH_USER}:rwX`, ORCH_STATE]));
}

// L'unité : forge-orch, que systemd lance avec ses groupes supplémentaires
// (initgroups), dont 1001, qui lui ouvre la base des tickets ; la ligne
// SupplementaryGroups le redit. Jamais `incus exec --user`, qui les perd.
// UMask 0007 : ce qu'il écrit dans la base reste inscriptible par le groupe.
// Node vient de NodeSource (rôle forge_image), en /usr/bin/node.
// `env` : les variables de proxy, quand le conteneur est derrière le proxy (les variables d'instance
// n'atteignent pas une unité systemd) ; null pour un conteneur d'avant, qui n'y joint pas encore le proxy.
export function orchestratorUnit(tickets: ProjectConfig["tickets"], env: Record<string, string> | null = null): string {
  // La base Markdown, ou l'adaptateur et son fichier d'identifiants.
  const source = tickets.adapter === null
    ? `--base ${TICKETS_MOUNT} --prefix ${tickets.prefix}`
    : `--adapter ${ADAPTER_PATH}${tickets.adapter.credential === null ? "" : ` --adapter-credential ${ADAPTER_CREDENTIAL}`}`;
  return [
    "[Unit]",
    "Description=forge orchestrator (ticket-driven project)",
    "After=network.target",
    "",
    "[Service]",
    `User=${ORCH_USER}`,
    `Group=${ORCH_USER}`,
    `SupplementaryGroups=${AIUSER_GROUP}`,
    // Le proxy pour Node (le Studio, le connecteur) : fetch lit ces variables avec NODE_USE_ENV_PROXY.
    ...Object.entries(env ?? {}).map(([k, v]) => `Environment="${k}=${v}"`),
    // RuntimeDirectory : /run/forge-orch, à forge-orch. Les deux sockets y sont à lui seul (660 et 600) :
    // l'hôte les atteint par les devices `proxy` de Incus (container-api/orchestrator-access.ts), pas par un groupe.
    "RuntimeDirectory=forge-orch",
    "RuntimeDirectoryMode=0750",
    `ExecStart=/usr/bin/node ${ORCH_DIR}/containers/control/src/orchestrator.ts ${source}${tickets.studio ? ` --studio ${ORCH_DIR}/studio.json` : ""} --socket ${CONTAINER_SOCKET} --state ${ORCH_STATE}` +
      ` --channel ${CHANNEL_SOCKET} --human ${HUMAN_SOCKET} --briefs ${BRIEFS_ORCH_MOUNT}`,
    "Restart=always",
    "RestartSec=5",
    "UMask=0007",
    "",
    "[Install]",
    "WantedBy=multi-user.target",
    "",
  ].join("\n");
}

type OrchFile = { dest: string; content: string };

function orchestratorFiles(tickets: ProjectConfig["tickets"], briefs: ProjectConfig["briefs"] | undefined, env: Record<string, string> | null): OrchFile[] {
  const root = repoRoot();
  const read = (rel: string): OrchFile => {
    try {
      return { dest: `${ORCH_DIR}/${rel}`, content: readFileSync(join(root, rel), "utf8") };
    } catch (e) {
      throw new ForgeError(`cannot read ${rel}: ${(e as Error).message}`);
    }
  };
  // Un dossier : ses fichiers .ts, sans descendre ; un fichier : lui-même.
  const code = CONTROL_SOURCES.flatMap((src) => src.endsWith("/")
    ? readdirSync(join(root, src)).filter((f) => f.endsWith(".ts")).sort().map((f) => read(`${src}${f}`))
    : [read(src)]);
  const studio = tickets.studio ? [{ dest: `${ORCH_DIR}/studio.json`, content: JSON.stringify({
    ...tickets.studio, credential: studioCredentialPath(tickets.studio.origin),
    // Le dossier des spécifications tenu au pas d'un jeu (synchro des briefs).
    ...(briefs?.studio && { briefs: briefs.studio }),
  }) }] : [];
  return [...code, ...studio, { dest: ORCH_UNIT, content: orchestratorUnit(tickets, env) }];
}

// Les dossiers du code copié, chacun une fois : ceux des fichiers sous ORCH_DIR.
function codeFolders(files: OrchFile[]): string[] {
  return [...new Set(files.filter((f) => f.dest.startsWith(`${ORCH_DIR}/`) && f.dest.endsWith(".ts")).map((f) => dirname(f.dest)))].sort();
}

// Pose l'orchestrateur et son unité quand le manifeste (sha256 des fichiers et
// de l'unité, comme installReferenceKit) a changé : daemon-reload, enable,
// restart, et rend vrai. Sinon rien n'est poussé : le service est seulement
// démarré s'il n'est pas actif. Le code appartient à root (0644, dossiers
// 0755) : forge-orch le lit sans pouvoir le changer.
export async function installOrchestrator(ctx: Context, cfg: ForgeConfig, name: string): Promise<boolean> {
  const p = requireProject(cfg);
  // Tout est lu avant le moindre appel : un fichier manquant ne casse rien.
  const files = orchestratorFiles(p.tickets, p.briefs, (await proxyUrlFor(ctx, name)) === null ? null : proxyEnv(currentPlan()));
  const hash = createHash("sha256");
  for (const f of files) hash.update(`${f.dest}\0${f.content}\0`);
  const manifest = `${hash.digest("hex")}\n`;
  const svc = (...argv: string[]) => mustSucceed(`systemctl ${argv[0]} ${ORCH_SERVICE}`, execArgv(ctx, name, ["systemctl", ...argv], {}, { timeoutMs: SERVICE_STOP_MS }));

  if ((await pullForgeText(ctx, name, ORCH_MANIFEST)) === manifest) {
    if ((await orchestratorState(ctx, name)) !== "active") await svc("start", ORCH_SERVICE);
    return false;
  }
  ctx.out("Installing the orchestrator...");
  // Un fichier retiré du code doit disparaître du container ; les dossiers
  // d'abord, en root 0755 (--create-dirs ne fixe pas leur mode).
  await mustSucceed(`remove the old ${ORCH_DIR}`, execArgv(ctx, name, ["rm", "-rf", ORCH_DIR]));
  await mustSucceed(`create ${ORCH_DIR}`, execArgv(ctx, name,
    ["install", "-d", "-o", "root", "-g", "root", "-m", "0755", ...codeFolders(files)]));
  for (const f of files) {
    await mustSucceed(`push ${f.dest}`, writeForgeFile(ctx, name, f.dest, f.content, { mode: "644" }));
  }
  await svc("daemon-reload");
  await svc("enable", ORCH_SERVICE);
  await svc("restart", ORCH_SERVICE);
  // Le manifeste en dernier, après le redémarrage réussi : une pose ou un
  // redémarrage interrompus se refont au prochain converge (#190, point 6).
  await mustSucceed("push the orchestrator manifest", writeForgeFile(ctx, name, ORCH_MANIFEST, manifest, { mode: "644" }));
  return true;
}

// ---------------------------------------------------------------- le conteneur de l'orchestrateur (T-75)

// Sa limite de mémoire, explicite : un conteneur sans limite propre se verrait celle du profil (75 % de la RAM)
// dans le compte de la règle de la mémoire (T-18). Le conteneur nu pèse environ 28 Mo, l'orchestrateur au repos
// environ 45 Mo de plus (docs/superpowers/spikes/2026-12-19-orchestrator-container-finding.md, §2).
export const ORCHESTRATOR_MEMORY = "1GiB";

// Le conteneur de l'orchestrateur : le service, la base des tickets, les adaptateurs du connecteur, le pont du
// Studio, rien d'autre. Ni jeton Claude, ni outil d'agent (aucun fichier d'agent, aucun plugin, aucun clone) :
// il est lancé de l'image de base, dont les binaires d'agent restent présents et inutilisés, et la clé de
// l'App GitHub n'y entre jamais (le conteneur relais est un autre conteneur). Créé ou mis à jour, dans cet ordre,
// chaque étape se reprend :
//   le dossier des sockets de l'hôte, le conteneur, le compte de service, la base ou l'adaptateur, les identifiants
//   du Studio, les briefs (lecture seule), l'état, le canal de l'API, le service, puis les deux sockets de l'hôte.
// Un conteneur à moitié provisionné est laissé tel quel (converge le dit).
export async function ensureOrchestrator(ctx: Context, cfg: ForgeConfig): Promise<"created" | "updated" | "half-provisioned"> {
  const p = requireProject(cfg);
  const studioToken = requireTickets(p);
  briefsDir(p);
  const name = ORCHESTRATOR;
  // Avant tout conteneur : un dossier de sockets qu'un device monte est refusé, rien n'est créé.
  ensureSocketDir();
  await requireSocketDirUnshared(ctx);
  const found = (await listInstancesOrFail(ctx)).find((i) => i.name === name);
  let created = false;
  if (found === undefined) {
    await createOrchestratorContainer(ctx, p, name);
    created = true;
  } else {
    if (found.config[PROVISIONING_KEY] !== undefined && (await provisioningMarker(ctx, name)) !== null) {
      ctx.err(`WARNING: ${name} is half-provisioned: left as is. Delete it (incus --project ${forgeProject()} delete ${name} --force) and run converge again.`);
      return "half-provisioned";
    }
    await checkStudioMounts(ctx, p, name);
    await ensureRunning(ctx, name);
    await applyMemory(ctx, name, ORCHESTRATOR_MEMORY);
    await applyBoot(ctx, name, true);
    await requireOrchestratorImage(ctx, name);
  }
  await fillOrchestratorData(ctx, p, name, studioToken);
  await startOrchestrator(ctx, cfg, name);
  if (created) await sealOrchestrator(ctx, name);
  return created ? "created" : "updated";
}

// Les chemins des deux sockets de l'hôte tiennent dans une adresse de socket : sinon la première erreur viendrait
// après la création du conteneur (ou, en migration, après l'arrêt de l'ancien service). Lève avant tout geste.
function requireSocketPaths(): void {
  humanSocketPath();
  pilotSocketPath();
}

// Le conteneur, lancé de l'image de base avec sa limite et son marqueur de provisionnement. Ce qu'il ne peut pas
// tenir, ou un montage qui ne convient pas : il est retiré, rien n'y est monté.
async function createOrchestratorContainer(ctx: Context, p: ProjectConfig, name: string): Promise<void> {
  requireSocketPaths();
  await requireRuntime(ctx);
  const plan = await requireStrictRuntime(ctx);
  await launch(ctx, name, ["-c", `${PROVISIONING_KEY}=${name}`, "-c", "user.forge.role=orchestrator", "-c", `${BOOT_KEY}=true`,
    "-c", `limits.memory=${ORCHESTRATOR_MEMORY}`], plan, { settings: false });
  try {
    await requireOrchestratorImage(ctx, name);
    await checkStudioMounts(ctx, p, name);
    // After the checks: a container that is refused gets nothing pushed. It has no agent: no file in an agent's home.
    await applyStrictSettings(ctx, name, plan, { agentHome: false });
  } catch (e) {
    await deleteInstance(ctx, name);
    dropSocketFiles();
    throw e;
  }
}

// Ce que le service lit et écrit, avant qu'il tourne : le compte, la base ou l'adaptateur, les identifiants du
// Studio, les briefs, l'état, le canal de l'API.
async function fillOrchestratorData(ctx: Context, p: ProjectConfig, name: string, studioToken: string | null): Promise<void> {
  await ensureOrchUser(ctx, name);
  if (p.tickets.adapter !== null) await ensureAdapter(ctx, p, name);
  else await dropAdapter(ctx, name).then(() => ensureTicketBase(ctx, p, name));
  await installStudioCredential(ctx, name, p.tickets.studio, studioToken);
  await ensureBriefStore(ctx, p, name, "orchestrator");
  await ensureOrchestratorState(ctx, name);
  await ensureApiChannel(ctx, name, ORCH_SOCKET);
}

// Le service, puis les deux sockets de l'hôte (elles n'existent qu'une fois le service posé).
async function startOrchestrator(ctx: Context, cfg: ForgeConfig, name: string): Promise<void> {
  await installOrchestrator(ctx, cfg, name);
  await ensureOrchestratorSockets(ctx, name);
}

// Le conteneur est prêt : le commit d'image, puis le marqueur de provisionnement retiré en dernier.
async function sealOrchestrator(ctx: Context, name: string): Promise<void> {
  await mustSucceed("stamp image commit", configSet(ctx, name, "user.forge.image_commit", await latestImageCommit(ctx, "container")));
  await mustSucceed("clear provisioning marker", configUnset(ctx, name, PROVISIONING_KEY));
  ctx.out(`Container ${name} provisioned.`);
}

// ---------------------------------------------------------------- la migration d'un hôte installé (T-75.4)

// Un hôte d'avant T-75 tient l'orchestrateur dans le contrôle : son service, sa base des tickets, son état, ses
// briefs, son canal d'API et ses identifiants sous la maison de forge-orch. À la mise à jour (forge update, forge
// setup, forge team up : tous passent par converge), sans geste, il passe dans son conteneur, dans cet ordre :
//   1. le conteneur est créé (rien n'y est monté, rien n'y tourne) ;
//   2. l'ancien service est arrêté : plus aucun écrivain sur la base ;
//   3. les montages (la base, l'état, les briefs) quittent le contrôle et sont posés dans le conteneur ;
//      la base est lue avant et après (noms, tailles, dates) : un ticket perdu ou réécrit refuse la migration ;
//   4. le nouveau service démarre, ses deux sockets sont posées, une vraie lecture y passe : le marqueur de provisionnement
//      est retiré en dernier, c'est le point de non-retour ;
//   5. le contrôle est nettoyé (l'ancienne unité, le code copié, la maison de forge-orch, le compte, le canal
//      d'API), et le canal du Pilote lui vient du converge, comme sur une installation neuve.
// Une étape qui échoue avant le point de non-retour remet l'hôte dans son état d'avant : le conteneur supprimé,
// les montages rendus au contrôle (les dossiers de l'hôte n'ont jamais bougé), l'ancien service relancé s'il
// tournait. La migration suivante repart de zéro. Un converge interrompu (le programme tué) laisse le conteneur
// marqué et ce qu'il faut pour revenir en arrière dans sa config (MIGRATION_KEY) : le converge suivant le fait.
export type MigrationStep = "check" | "create" | "stop-old" | "move-base" | "start-new";
export type MigrationResult = { status: "migrated" } | { status: "rolled-back"; step: MigrationStep; reason: string };
export const MIGRATION_KEY = "user.forge.migration";
// Les montages que l'orchestrateur d'avant tenait dans le contrôle, et qui passent dans son conteneur.
const MOVED_DEVICES = [TICKETS_DEVICE, STATE_DEVICE, "briefs-orch"];
type Snapshot = { devices: Record<string, Record<string, string>>; wasActive: boolean };

// L'état de la base, sans en lire les fichiers : chemins, tailles et dates de modification. Ce que chgrp, chmod
// et setfacl changent (le groupe, le mode, l'ACL) n'y entre pas ; un ticket ajouté, retiré ou réécrit, si.
function baseFingerprint(dir: string): string {
  try {
    return fingerprintOf(dir);
  } catch (e) {
    if (e instanceof ForgeError) throw e;
    throw new ForgeError(`the ticket base ${dir} could not be read: ${e instanceof Error ? e.message : String(e)}`);
  }
}
function fingerprintOf(dir: string): string {
  const hash = createHash("sha256");
  if (!existsSync(dir)) return hash.digest("hex");
  const walk = (folder: string, rel: string): void => {
    for (const e of readdirSync(folder, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = join(folder, e.name);
      if (e.isDirectory()) {
        hash.update(`d ${rel}/${e.name}\0`);
        walk(path, `${rel}/${e.name}`);
      } else {
        const st = lstatSync(path);
        hash.update(`f ${rel}/${e.name} ${st.size} ${st.mtimeMs}\0`);
      }
    }
  };
  walk(dir, "");
  return hash.digest("hex");
}

// L'enregistrement relu dans la config du conteneur peut avoir été écrit par autre chose que forge-host : il n'est
// rejoué que s'il est exactement ce que la migration écrit (devices de MOVED_DEVICES, type disk, ses sources et
// points de montage, aucune autre clé). Sinon rien n'est rejoué : le converge le dit.
function parseMigrationRecord(recorded: string, p: ProjectConfig): Snapshot {
  const bad = (why: string) => new ForgeError(`${ORCHESTRATOR} holds an invalid migration record (${MIGRATION_KEY}: ${why}): it is not replayed. ` +
    `Delete ${ORCHESTRATOR} by hand, check that ${CONTROL} still mounts ${MOVED_DEVICES.join(", ")}, then converge again`);
  let rec: unknown;
  try {
    rec = JSON.parse(recorded);
  } catch {
    throw new ForgeError(`${ORCHESTRATOR} holds an unreadable migration record (${MIGRATION_KEY}): delete ${ORCHESTRATOR} by hand, check that ${CONTROL} still mounts ${MOVED_DEVICES.join(", ")}, then converge again`);
  }
  const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  if (!isObject(rec) || typeof rec.wasActive !== "boolean" || !isObject(rec.devices)) throw bad("wrong shape");
  const expected: Record<string, { source: () => string; path: string; readonly?: string }> = {
    [TICKETS_DEVICE]: { source: () => ticketsBase(p), path: TICKETS_MOUNT },
    [STATE_DEVICE]: { source: orchestratorStateDir, path: ORCH_STATE },
    "briefs-orch": { source: () => briefsDir(p), path: BRIEFS_ORCH_MOUNT, readonly: "true" },
  };
  const devices: Snapshot["devices"] = {};
  for (const [device, props] of Object.entries(rec.devices)) {
    const want = MOVED_DEVICES.includes(device) ? expected[device] : undefined;
    if (want === undefined) throw bad(`device ${JSON.stringify(device)} is not one of ${MOVED_DEVICES.join(", ")}`);
    if (!isObject(props) || Object.values(props).some((v) => typeof v !== "string")) throw bad(`device ${device} is not a set of strings`);
    const got = props as Record<string, string>;
    if (got.type !== "disk") throw bad(`device ${device} is not a disk`);
    const extra = Object.keys(got).filter((k) => !["type", "source", "path", "readonly"].includes(k));
    if (extra.length > 0) throw bad(`device ${device} has unexpected keys (${extra.join(", ")})`);
    if (got.path !== want.path || got.readonly !== want.readonly) throw bad(`device ${device} has an unexpected mount point or mode`);
    let source: string | undefined;
    try {
      source = got.source === undefined ? undefined : realPath(got.source);
      if (source !== realPath(want.source())) throw bad(`device ${device} has an unexpected source`);
    } catch (e) {
      throw e instanceof ForgeError && e.message.includes("invalid migration record") ? e : bad(`device ${device} has an unexpected source`);
    }
    devices[device] = { ...got };
  }
  return { devices, wasActive: rec.wasActive };
}

// Ce qui remet l'hôte dans son état d'avant, dans cet ordre et sans sauter d'étape : le conteneur de
// l'orchestrateur supprimé (plus d'écrivain), ses fichiers de socket retirés, les montages rendus au contrôle,
// l'ancien service relancé s'il tournait. Un geste qui échoue arrête tout : relancer l'ancien service sans sa
// base, ou rendre la base à deux conteneurs, serait pire que de le dire.
async function rollbackMigration(ctx: Context, snapshot: Snapshot): Promise<void> {
  const fail = (what: string, e: unknown) => new ForgeError(
    `the migration of the orchestrator failed and could not be undone (${what}: ${e instanceof Error ? e.message : String(e)}). ` +
    `Nothing of the ticket base was touched on the host. Put ${CONTROL} back by hand: remove ${ORCHESTRATOR} ` +
    `(incus --project ${forgeProject()} delete ${ORCHESTRATOR} --force), mount ${MOVED_DEVICES.join(", ")} again, start ${ORCH_SERVICE}.`);
  try {
    if ((await listInstancesOrFail(ctx)).some((i) => i.name === ORCHESTRATOR)) {
      await mustSucceed(`delete ${ORCHESTRATOR}`, deleteInstance(ctx, ORCHESTRATOR));
    }
    dropSocketFiles();
  } catch (e) {
    throw fail(`delete ${ORCHESTRATOR}`, e);
  }
  try {
    const present = await deviceNames(ctx, CONTROL);
    for (const [device, props] of Object.entries(snapshot.devices)) {
      if (present.includes(device)) continue;
      const { type, ...rest } = props;
      await mustSucceed(`mount ${device} in ${CONTROL} again`, ctx.exec(incus("config", "device", "add", CONTROL, device, type ?? "disk",
        ...Object.entries(rest).map(([k, v]) => `${k}=${v}`))));
    }
  } catch (e) {
    throw fail(`mount the devices in ${CONTROL}`, e);
  }
  if (snapshot.wasActive) {
    try {
      await mustSucceed(`start ${ORCH_SERVICE} in ${CONTROL}`,
        execArgv(ctx, CONTROL, ["systemctl", "start", ORCH_SERVICE], {}, { timeoutMs: SERVICE_STOP_MS }));
    } catch (e) {
      throw fail(`start the old service in ${CONTROL}`, e);
    }
  }
}

// Réglages de la sonde (le service peut redémarrer : Restart=always, RestartSec=5) ; les tests les raccourcissent.
export const probeTiming = { attempts: 8, delayMs: 2_000, askMs: 5_000 };

// Une demande sur une socket de l'hôte, réessayée un temps borné ; sans réponse valable, lève (la migration est défaite).
async function probeSocket(path: string, line: string, valid: (reply: Record<string, unknown>) => boolean, what: string): Promise<void> {
  let last = "no answer";
  for (let i = 0; i < probeTiming.attempts; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, probeTiming.delayMs));
    try {
      const reply: unknown = JSON.parse(await askSocket(path, line, { timeoutMs: probeTiming.askMs }));
      if (typeof reply === "object" && reply !== null && valid(reply as Record<string, unknown>)) return;
      last = "its answer is not the one expected";
    } catch (e) {
      last = e instanceof SocketError ? `${e.why}: ${e.message}` : "its answer is not JSON";
    }
  }
  throw new ForgeError(`${ORCH_SERVICE} runs in ${ORCHESTRATOR} but its ${what} does not answer (${last})`);
}

// Les deux sockets de l'hôte avant le sceau. Le Pilote : une vraie lecture (la liste des tickets), `ok` avec ses
// tickets. Le canal réservé (human.sock, par où passent les gestes de l'humain) : un verbe qu'il ne connaît pas,
// que seul ce canal-là refuse sans rien changer (`ok: false`) : une réponse JSON prouve le chemin, le device et le service.
async function probeOrchestratorSocket(): Promise<void> {
  await probeSocket(pilotSocketPath(), JSON.stringify({ op: "tickets" }),
    (r) => r.ok === true && Array.isArray(r.tickets), "Pilot socket (a tickets read)");
  await probeSocket(humanSocketPath(), JSON.stringify({ op: "probe" }),
    (r) => r.ok === false, "reserved socket (human.sock)");
}

// Le travail des étapes, après les vérifications. Lève à la première qui échoue, en disant laquelle.
async function migrationSteps(ctx: Context, cfg: ForgeConfig, p: ProjectConfig, snapshot: Snapshot, studioToken: string | null,
  setStep: (s: MigrationStep) => void): Promise<void> {
  const name = ORCHESTRATOR;
  const markdown = p.tickets.adapter === null;
  setStep("create");
  await createOrchestratorContainer(ctx, p, name);
  await mustSucceed("record the migration", configSet(ctx, name, MIGRATION_KEY, JSON.stringify(snapshot)));
  setStep("stop-old");
  await stopOrchestrator(ctx, CONTROL);
  // L'empreinte se prend une fois l'ancien service arrêté : jusque-là il écrit encore (un statut, un commentaire,
  // pendant la création du conteneur), et ces écritures ne sont pas un changement « pendant le déplacement ».
  const before = markdown ? baseFingerprint(ticketsBase(p)) : null;
  setStep("move-base");
  for (const device of Object.keys(snapshot.devices)) {
    await mustSucceed(`unmount ${device} from ${CONTROL}`, ctx.exec(incus("config", "device", "remove", CONTROL, device)));
  }
  await fillOrchestratorData(ctx, p, name, studioToken);
  if (before !== null && baseFingerprint(ticketsBase(p)) !== before) {
    throw new ForgeError("the ticket base changed while it moved (a ticket was added, removed or rewritten)");
  }
  setStep("start-new");
  await startOrchestrator(ctx, cfg, name);
  if ((await orchestratorState(ctx, name)) !== "active") throw new ForgeError(`${ORCH_SERVICE} does not run in ${name}`);
  // « active » ne prouve pas que le service lit sa base : une vraie lecture passe par la socket avant le sceau.
  await probeOrchestratorSocket();
  // Le point de non-retour : le marqueur de provisionnement part en dernier.
  await sealOrchestrator(ctx, name);
  // Le point de non-retour est passé : la trace du retour en arrière part après lui, et son échec n'annule rien
  // (un converge tué avant elle trouverait un conteneur déjà migré, sans marqueur).
  try {
    await configUnset(ctx, name, MIGRATION_KEY);
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    ctx.err(`WARNING: the migration record of ${name} could not be removed: ${e.message}. It is ignored: the container is migrated.`);
  }
}

// Migre l'orchestrateur d'un contrôle d'avant. Une étape qui échoue : l'hôte est remis dans son état d'avant
// (rolled-back, avec l'étape et la raison) ; si même cela échoue, la migration lève, avec ce qu'il reste à faire.
export async function migrateOrchestrator(ctx: Context, cfg: ForgeConfig): Promise<MigrationResult> {
  const p = requireProject(cfg);
  let step: MigrationStep = "check";
  let snapshot: Snapshot | null = null;
  try {
    // Avant tout geste : ce qui peut refuser la migration, et ce qu'il faut pour revenir en arrière.
    const studioToken = requireTickets(p);
    briefsDir(p);
    ensureSocketDir();
    requireSocketPaths();
    await requireSocketDirUnshared(ctx);
    await ensureRunning(ctx, CONTROL);
    const control = (await listInstancesOrFail(ctx)).find((i) => i.name === CONTROL);
    if (control === undefined) throw new ForgeError(`${CONTROL} is not there`);
    const devices: Snapshot["devices"] = {};
    for (const d of MOVED_DEVICES) if (control.devices[d] !== undefined) devices[d] = { ...control.devices[d] };
    const tickets = devices[TICKETS_DEVICE];
    if (p.tickets.adapter === null && tickets !== undefined &&
        (tickets.source === undefined || realPath(tickets.source) !== ticketsBase(p) || tickets.path !== TICKETS_MOUNT)) {
      throw new ForgeError(`the ticket base mounted in ${CONTROL} (${tickets.source ?? "?"}) is not project.tickets.base (${p.tickets.base}): ` +
        "reconcile the mount, then converge again");
    }
    // Un état gardé dans le contrôle même (sans le dossier de l'hôte monté) serait effacé avec la maison de forge-orch :
    // la migration le refuse, et le dit. Une sonde qui ne répond pas ne refuse rien.
    if (devices[STATE_DEVICE] === undefined) {
      const local = await execArgv(ctx, CONTROL, ["find", ORCH_STATE, "-mindepth", "1", "-print", "-quit"]);
      if (local.code === 0 && local.stdout.trim() !== "") {
        throw new ForgeError(`${CONTROL} keeps the orchestrator's state in ${ORCH_STATE}, not in a folder of the host: run converge with the previous release first, or move it to ${orchestratorStateDir()}`);
      }
    }
    snapshot = { devices, wasActive: (await orchestratorState(ctx, CONTROL)) === "active" };
    await migrationSteps(ctx, cfg, p, snapshot, studioToken, (s) => { step = s; });
    return { status: "migrated" };
  } catch (cause) {
    // Une erreur simple (un appel fs brut) une fois le snapshot pris : l'ancien service est peut-être arrêté, la
    // migration est défaite comme pour une ForgeError. Avant le snapshot (« check »), rien n'a bougé : elle sort telle quelle.
    if (!(cause instanceof ForgeError) && snapshot === null) throw cause;
    const e = cause instanceof ForgeError ? cause : new ForgeError(cause instanceof Error ? cause.message : String(cause));
    if (snapshot !== null) await rollbackMigration(ctx, snapshot);
    ctx.err(`WARNING: the orchestrator's migration to ${ORCHESTRATOR} failed at "${step}" and was undone: ${e.message}. ` +
      `${CONTROL} keeps the orchestrator; the next converge tries again.`);
    return { status: "rolled-back", step, reason: e.message };
  }
}

// Le contrôle une fois l'orchestrateur ailleurs : son ancienne unité, le code copié, la maison de forge-orch
// (ses identifiants d'adaptateur et de Studio avec elle), le compte, puis le canal d'API, dernier à partir : tant
// qu'il est là, le prochain converge reprend. Jamais avant que les montages aient quitté le contrôle : retirer
// la maison de forge-orch sous un montage encore là effacerait la base des tickets.
export async function dropLegacyOrchestrator(ctx: Context): Promise<void> {
  const present = await deviceNames(ctx, CONTROL);
  if (MOVED_DEVICES.some((d) => present.includes(d))) {
    throw new ForgeError(`${CONTROL} still mounts ${MOVED_DEVICES.filter((d) => present.includes(d)).join(", ")}: nothing of its old orchestrator is removed`);
  }
  const run = (what: string, argv: string[]) => mustSucceed(what, execArgv(ctx, CONTROL, argv, {}, { timeoutMs: SERVICE_STOP_MS }));
  if ((await execArgv(ctx, CONTROL, ["test", "-e", ORCH_UNIT])).code === 0) {
    await run("stop the old orchestrator service", ["systemctl", "disable", "--now", ORCH_SERVICE]);
    await run("remove the old unit", ["rm", "-f", ORCH_UNIT]);
    await run("reload systemd", ["systemctl", "daemon-reload"]);
  }
  await run("remove the old orchestrator's files", ["rm", "-rf", "--one-file-system", ORCH_DIR, ORCH_HOME]);
  if ((await execArgv(ctx, CONTROL, ["getent", "passwd", ORCH_USER])).code === 0) await run(`remove ${ORCH_USER}`, ["userdel", ORCH_USER]);
  if (present.includes(API_DEVICE)) {
    await mustSucceed("remove the old API channel", ctx.exec(incus("config", "device", "remove", CONTROL, API_DEVICE)));
  }
  ctx.out(`${CONTROL} no longer holds the orchestrator.`);
}

// L'orchestrateur d'un converge : migré s'il tient encore dans le contrôle, mis à jour sinon. Un converge
// interrompu en pleine migration (le conteneur porte son marqueur et MIGRATION_KEY) revient d'abord en arrière.
// Rend "legacy" quand le contrôle tient encore l'orchestrateur (migration défaite, ou impossible).
export async function convergeOrchestrator(ctx: Context, cfg: ForgeConfig): Promise<"updated" | "migrated" | "legacy"> {
  const instances = await listInstancesOrFail(ctx);
  const control = instances.find((i) => i.name === CONTROL);
  if (control === undefined || !(await holdsOrchestrator(ctx, CONTROL))) {
    await ensureOrchestrator(ctx, cfg);
    return "updated";
  }
  const orchestrator = instances.find((i) => i.name === ORCHESTRATOR);
  if (orchestrator !== undefined && orchestrator.config[PROVISIONING_KEY] === undefined) {
    // Migré, nettoyage resté à moitié : il se reprend, puis l'orchestrateur se met à jour.
    try {
      await ensureRunning(ctx, CONTROL);
      await dropLegacyOrchestrator(ctx);
    } catch (e) {
      if (!(e instanceof ForgeError)) throw e;
      ctx.err(`WARNING: ${CONTROL} still holds the old orchestrator's files: ${e.message}. The next converge tries again.`);
    }
    await ensureOrchestrator(ctx, cfg);
    return "updated";
  }
  if (orchestrator !== undefined) {
    // Une migration interrompue : de quoi revenir en arrière est dans sa config. Sans cette trace, rien n'avait encore bougé.
    const recorded = orchestrator.config[MIGRATION_KEY];
    let snapshot: Snapshot = { devices: {}, wasActive: false };
    if (recorded !== undefined) {
      snapshot = parseMigrationRecord(recorded, requireProject(cfg));
    }
    ctx.out(`An earlier migration of the orchestrator did not finish: undoing it.`);
    await rollbackMigration(ctx, snapshot);
  }
  const result = await migrateOrchestrator(ctx, cfg);
  if (result.status === "rolled-back") return "legacy";
  // Le nettoyage du contrôle : un échec n'est pas la migration, il se reprend au converge suivant.
  try {
    await dropLegacyOrchestrator(ctx);
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    ctx.err(`WARNING: ${CONTROL} still holds the old orchestrator's files: ${e.message}. The next converge tries again.`);
  }
  return "migrated";
}

const ORCH_STATES: readonly string[] = ["active", "failed", "inactive"];

// `systemctl is-active` dans le contrôle, avec un délai. Il sort en erreur pour
// un service inactif ou en échec mais en écrit l'état : seul stdout compte ;
// un délai dépassé, un container injoignable ou un autre état valent `unknown`.
export async function orchestratorState(ctx: Context, name: string, timeoutMs = 10_000): Promise<OrchestratorState> {
  const r = await instanceCall(ctx, name, ["exec", name, "--", "systemctl", "is-active", ORCH_SERVICE], { timeoutMs });
  if (r.timedOut) return "unknown";
  const state = r.stdout.trim();
  return ORCH_STATES.includes(state) ? state as OrchestratorState : "unknown";
}
