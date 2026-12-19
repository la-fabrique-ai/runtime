// `forge init`, sur la machine de l'humain (spec first-install, §6.3, décision
// 53) : de rien à un Pilote qui sait quoi construire. Chaque étape lit d'abord
// l'état réel de ce qu'elle met en place (les outils présents, l'hôte retenu,
// le projet sur l'hôte) et passe ce qui est fait, en le disant : forge init
// relancé reprend à la première étape qui ne l'est pas, sans état à lui. Chaque
// étape est aussi une commande (forge install, forge project, forge team up,
// forge briefs push, forge pilot). Une étape qui échoue arrête là. Sur macOS et Linux,
// forge init finit par la console (docs/console.md) : préparée après un oui,
// puis ouverte sur le Pilote, à qui l'humain dit là ce qu'il veut construire.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { isAgentKind, modelFits, ROLES, type AgentKind, type AgentProfile, type Role } from "../../../../shared/src/config/agent.ts";
import { SIZE } from "../../../../shared/src/config/config-fields.ts";
import type { AgentsRead } from "../../../../shared/src/workstation-api/results.ts";
import { readAgentChoice, writeAgentChoice } from "../../services/config/agent-choice.ts";
import { request } from "../../services/host/answered.ts";
import { CONTROL as CONTROL_BYTES, EXECUTOR_MIN, gib, LAPTOP_KEEPS, sizeLines, VM_SYSTEM, type SizeLine } from "../../services/install/sizing.ts";
import { EMBEDDED_NODE_VERSION, embeddedNodeState, ensureEmbeddedNode, type EmbeddedNodeState } from "../../services/install/embedded-node.ts";
import { limaInstance, LIMA_NAME, resizeLimaVm, type LimaSize } from "../../services/install/lima.ts";
import { consoleDir, consoleReady as realConsoleReady, consoleSupported, hasScreen as realHasScreen, herdrAppHint, herdrAppSource, openConsole as realOpenConsole, setUpConsole as realSetUpConsole } from "../../services/herdr/console.ts";
import { machineName } from "../../services/herdr/machines.ts";
import { installMissing as realInstallMissing, printPrerequisites } from "../../services/install/prereqs-install.ts";
import { allPrerequisites, type HostKind, type Prerequisite } from "../../services/install/prereqs.ts";
import { answered, HostUnreachable, remoteExec } from "../../services/host/remote.ts";
import { loadHosts, selectHost, type LaptopHost } from "../../services/host/state.ts";
import { cmdBriefs } from "../briefs/index.ts";
import { cmdInstall, stepsFor, type InstallOptions } from "./install.ts";
import { pilotStartupCommand } from "../pilot/open.ts";
import { askBeforeCut } from "../pilot/cut.ts";
import { PILOT_RUNNING } from "../../../../shared/src/workstation-api/pilot-diagnostics.ts";
import { askSize, cmdProject, type ProjectOptions } from "../project/project.ts";
import { cmdTeamLaptop } from "../team/index.ts";
import { teamReady } from "../team/up.ts";

// Les étapes, remplaçables par les tests.
export type InitDeps = {
  machine(): { memoryBytes: number; cpus: number };
  // L'état du Node embarqué du checkout (node/bin/node), et sa pose quand il manque.
  embeddedNode(ctx: Context): Promise<EmbeddedNodeState>;
  ensureEmbeddedNode(ctx: Context): Promise<string>;
  prerequisites(ctx: Context, kind: HostKind, platform: NodeJS.Platform, agent: AgentKind): Promise<Prerequisite[]>;
  installMissing(ctx: Context, list: Prerequisite[], kind: HostKind, platform: NodeJS.Platform, agent: AgentKind): Promise<Prerequisite[]>;
  limaVm(ctx: Context): Promise<{ memoryBytes: number; cpus: number } | null>;
  resizeVm(ctx: Context, size: LimaSize): Promise<void>;
  install(ctx: Context, opts: InstallOptions): Promise<number>;
  hasProject(ctx: Context, host: LaptopHost): Promise<boolean>;
  // La taille du projet de l'hôte, en une ligne ; null sans projet.
  projectSize(ctx: Context, host: LaptopHost): Promise<string | null>;
  project(ctx: Context, opts: ProjectOptions): Promise<number>;
  teamReady(ctx: Context, host: LaptopHost): Promise<boolean>;
  teamUp(ctx: Context, host: LaptopHost): Promise<number>;
  // Les rôles pilot/dev/qa qui ne nomment pas l'agent choisi (agents.read) :
  // vide quand l'étape est faite.
  agentsToWrite(ctx: Context, host: LaptopHost, agent: AgentKind): Promise<Role[]>;
  agentsWrite(ctx: Context, host: LaptopHost, role: Role, profile: AgentProfile): Promise<void>;
  briefsPush(ctx: Context, host: LaptopHost): Promise<number>;
  pilot(ctx: Context, host: LaptopHost, brief: string | undefined): Promise<number>;
  // Le texte tapé, jusqu'à une ligne « . » ou la fin de l'entrée.
  typeText(ctx: Context): Promise<string>;
  // La console : prête, le binaire Herdr App à copier, sa préparation, son
  // ouverture (rend le journal de l'app), et s'il y a un écran où l'ouvrir.
  consoleReady(): boolean;
  herdrApp(): string | null;
  setUpConsole(ctx: Context, source: string): Promise<void>;
  openConsole(): string;
  hasScreen(): boolean;
};

export type InitOptions = { host?: string; json?: boolean; tty?: boolean; platform?: NodeJS.Platform; agent?: string; deps?: Partial<InitDeps> };

const realDeps: InitDeps = {
  machine: () => ({ memoryBytes: totalmem(), cpus: cpus().length }),
  embeddedNode: (ctx) => embeddedNodeState(ctx),
  ensureEmbeddedNode: (ctx) => ensureEmbeddedNode(ctx),
  prerequisites: (ctx, kind, platform, agent) => allPrerequisites(ctx, kind, platform, agent),
  installMissing: (ctx, list, kind, platform, agent) => realInstallMissing(ctx, list, kind, platform, agent),
  limaVm: async (ctx) => {
    const vm = await limaInstance(ctx, LIMA_NAME);
    return vm === null ? null : { memoryBytes: vm.memoryBytes, cpus: vm.cpus };
  },
  resizeVm: (ctx, size) => resizeLimaVm(ctx, LIMA_NAME, size),
  install: (ctx, opts) => cmdInstall(ctx, opts),
  hasProject: (ctx, host) => projectReady(ctx, host),
  projectSize: (ctx, host) => projectSize(ctx, host),
  project: (ctx, opts) => cmdProject(ctx, opts),
  teamReady: (ctx, host) => teamReady(ctx, host),
  teamUp: (ctx, host) => cmdTeamLaptop(ctx, ["up"], { host: host.name }),
  agentsToWrite: async (ctx, host, agent) => {
    try {
      const data = await request(ctx, host, "agents.read", {});
      const read = data as unknown as AgentsRead;
      return ROLES.filter((r) => read.settings.roles[r].agent !== agent);
    } catch {
      return [...ROLES];
    }
  },
  agentsWrite: async (ctx, host, role, profile) => {
    await request(ctx, host, "agents.write", { target: role, profile });
  },
  briefsPush: (ctx, host) => cmdBriefs(ctx, ["push"], { host: host.name }),
  pilot: (ctx, host, brief) => startPilot(ctx, host, brief),
  typeText: async () => {
    const rl = createInterface({ input: process.stdin, terminal: false });
    const typed: string[] = [];
    try {
      for await (const line of rl) {
        if (line === ".") break;
        typed.push(line);
      }
    } finally {
      rl.close();
    }
    const text = typed.join("\n").trim();
    return text === "" ? "" : `${text}\n`;
  },
  consoleReady: () => realConsoleReady(),
  herdrApp: () => herdrAppSource(),
  setUpConsole: (ctx, source) => realSetUpConsole(ctx, source),
  openConsole: () => realOpenConsole(),
  hasScreen: () => realHasScreen(),
};

// Le Pilote, sans l'agent : le démarrer ne touche pas GitHub. forge team up le
// démarre déjà : une session qui tourne (code 3) est le cas courant, rien n'est
// dit, et le message de l'hôte, qui demande un ticket, n'est pas montré.
// `fresh` (forge start --fresh): a new session even when one runs, without auto
// mode's checker when `bypassPermissions` says so.
export async function startPilot(ctx: Context, host: LaptopHost, brief: string | undefined,
  fresh: { fresh?: boolean; yes?: boolean; bypassPermissions?: boolean } = {}): Promise<number> {
  const freshArgs = fresh.fresh ? ["--fresh", ...(fresh.bypassPermissions ? ["--bypass-permissions"] : [])] : [];
  const run = async (extra: string[]): Promise<number> => {
    const argv = await pilotStartupCommand(ctx, host, [...(brief ? ["--brief", brief] : []), ...freshArgs, ...extra]);
    const r = answered(host, await remoteExec(ctx, host, argv));
    if (r.code === PILOT_RUNNING) return 0;
    for (const line of r.stdout.trimEnd().split("\n")) if (line !== "") ctx.out(line);
    for (const line of r.stderr.trimEnd().split("\n")) if (line !== "") ctx.err(line);
    return r.code;
  };
  return fresh.fresh ? askBeforeCut(ctx, fresh.yes, run) : run([]);
}

// Le projet est fait quand l'hôte en a un et a lu chacun de ses dépôts : un
// dépôt qu'il ne lit pas encore ramène forge init à forge project, jamais à
// l'équipe.
export async function projectReady(ctx: Context, host: LaptopHost): Promise<boolean> {
  const r = answered(host, await remoteExec(ctx, host, ["forge-host", "team", "project-read"]));
  if (r.code !== 0) return false;
  try {
    const v = JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "") as { project?: unknown; read?: unknown };
    if (v.project == null || typeof v.read !== "object" || v.read === null) return false;
    return Object.values(v.read).every((x) => x === true);
  } catch {
    return false;
  }
}

// La taille du projet de l'hôte, lue par project-read, chaque valeur vérifiée
// avant d'être montrée.
export async function projectSize(ctx: Context, host: LaptopHost): Promise<string | null> {
  const r = answered(host, await remoteExec(ctx, host, ["forge-host", "team", "project-read"]));
  if (r.code !== 0) return null;
  try {
    const p = (JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "") as { project?: { executors?: { count?: unknown; memory?: unknown }; control?: { memory?: unknown } } | null }).project;
    const count = p?.executors?.count;
    if (typeof count !== "number" || !Number.isInteger(count) || count < 1) return null;
    const size = (x: unknown) => (typeof x === "string" && SIZE.test(x) ? x : "the profile's limit");
    return `${count} executor${count > 1 ? "s" : ""} of ${size(p!.executors!.memory)}, the control container ${size(p!.control?.memory)}`;
  } catch {
    return null;
  }
}

type Step = { id: string; label: string; done: boolean; detail: string };
const ADDRESS = /^[A-Za-z0-9][A-Za-z0-9.:-]*$/;
const lacking = (list: Prerequisite[]) => list.filter((p) => p.required && p.state !== "present");

// Avant que la machine soit choisie, Lima n'est requis que pour une VM sur
// cette machine : il est listé, sans arrêter les outils.
function forKind(list: Prerequisite[], known: boolean): Prerequisite[] {
  return known ? list : list.map((p) => (p.id === "lima" ? { ...p, required: false } : p));
}

// Le premier nom libre : first-brief.md, sinon first-brief-2.md…
function freeName(folder: string): string {
  if (!existsSync(join(folder, "first-brief.md"))) return "first-brief.md";
  for (let n = 2; ; n++) if (!existsSync(join(folder, `first-brief-${n}.md`))) return `first-brief-${n}.md`;
}

// La taille d'une VM locale est faite quand elle tient le minimum (son système,
// le contrôle, un exécuteur au plus petit), ou que l'hôte a déjà un projet : le
// projet a choisi sa taille dans la VM qu'il a trouvée.
const MIN_VM = VM_SYSTEM + CONTROL_BYTES + EXECUTOR_MIN;
const sizeDone = (vm: { memoryBytes: number } | null, project: boolean) => vm !== null && (vm.memoryBytes >= MIN_VM || project);

async function knownHost(ctx: Context, wanted: string | undefined): Promise<LaptopHost | null> {
  if (wanted !== undefined) return selectHost(ctx, wanted);
  const hosts = loadHosts().filter((h) => h.kind !== "cloud");
  if (hosts.length === 0) return null;
  return hosts.find((h) => h.name === LIMA_NAME) ?? (hosts.length === 1 ? hosts[0] : selectHost(ctx));
}

// The agent that runs the forge, resolved before the Tools step (spec
// 2026-12-14-opencode-first-init-design): --agent validates and stores it;
// otherwise the stored choice is read; asked once when nothing is stored
// (never without a terminal, where the default claude applies).
async function resolveAgent(ctx: Context, opts: InitOptions, tty: boolean): Promise<AgentKind> {
  if (opts.agent !== undefined) {
    if (!isAgentKind(opts.agent)) {
      throw new ForgeError(`--agent takes claude, codex or opencode, not ${opts.agent}`);
    }
    writeAgentChoice(opts.agent);
    return opts.agent;
  }
  const stored = readAgentChoice();
  if (stored !== null) return stored;
  if (!tty) return "claude";
  const i = await ctx.prompt.pick("Which agent runs the forge?", ["claude (Claude Code)", "codex (Codex)", "opencode (OpenCode)"]);
  if (i === null) throw new ForgeError("no agent chosen: run forge init again, or pass --agent <claude|codex|opencode>");
  const kind: AgentKind = (["claude", "codex", "opencode"] as const)[i - 1];
  writeAgentChoice(kind);
  return kind;
}

// Ce que chaque étape trouve, sans rien demander ni lancer.
async function survey(ctx: Context, deps: InitDeps, opts: InitOptions, platform: NodeJS.Platform, agent: AgentKind): Promise<Step[]> {
  const host = opts.host !== undefined ? await selectHost(ctx, opts.host) : loadHosts().find((h) => h.kind !== "cloud") ?? null;
  const tools = forKind(await deps.prerequisites(ctx, host?.kind ?? "lima", platform, agent), host !== null);
  const missing = lacking(tools);
  const node = await deps.embeddedNode(ctx);
  const steps: Step[] = [{ id: "node", label: "Node", done: node.state === "present",
    detail: node.state === "present" ? `embedded ${node.found} in node/bin/node` : "not embedded yet" }];
  steps.push({ id: "tools", label: "Tools", done: missing.length === 0,
    detail: missing.length ? `missing: ${missing.map((p) => p.label).join(", ")}` : `${tools.filter((p) => p.state === "present").length} present` });
  steps.push({ id: "machine", label: "Machine", done: host !== null, detail: host ? `${host.name} (${host.kind === "lima" ? "a VM on this machine" : host.address})` : "none yet" });
  const installed = host !== null && stepsFor(host.kind).every((s) => host.done.includes(s));
  const vm = host?.kind === "lima" ? await deps.limaVm(ctx) : null;
  const project = installed ? await deps.hasProject(ctx, host!) : false;
  steps.push(host?.kind === "remote"
    ? { id: "size", label: "Size", done: project, detail: (project ? await deps.projectSize(ctx, host!) : null) ?? "chosen with the project, from the host's memory" }
    : { id: "size", label: "Size", done: sizeDone(vm, project), detail: vm ? `${LIMA_NAME}: ${gib(vm.memoryBytes)}, ${vm.cpus} CPUs` : "no VM yet" });
  steps.push({ id: "install", label: "Install", done: installed, detail: installed ? `${host!.name} installed` : host ? `resumes ${host.name}'s install` : "not started" });
  steps.push({ id: "project", label: "Project", done: project, detail: project ? `a project on ${host!.name}, every repository read` : "none yet, or a repository not read" });
  const team = project ? await deps.teamReady(ctx, host!) : false;
  steps.push({ id: "team", label: "Team", done: team, detail: team ? "every container is up" : "not up" });
  const agents = team ? (await deps.agentsToWrite(ctx, host!, agent)).length === 0 : false;
  steps.push({ id: "agents", label: "Agents", done: agents, detail: agents ? `pilot, dev and qa run ${agent}` : `pilot, dev or qa does not run ${agent} yet` });
  if (consoleSupported(platform)) {
    const ready = deps.consoleReady();
    steps.push({ id: "console", label: "Console", done: ready, detail: ready ? `set up in ${consoleDir()}, opened on the Pilot at the end` : `a separate Herdr App in ${consoleDir()}, asked at the end` });
  }
  steps.push({ id: "brief", label: "What to build", done: false, detail: consoleSupported(platform) ? "told to the Pilot in the console, or asked at the end without it" : "asked at the end" });
  return steps;
}

export async function cmdInit(ctx: Context, opts: InitOptions = {}): Promise<number> {
  const deps: InitDeps = { ...realDeps, ...opts.deps };
  const platform = opts.platform ?? process.platform;
  const tty = opts.tty ?? process.stdin.isTTY === true;
  const agent = await resolveAgent(ctx, opts, tty);
  if (opts.json || !tty) {
    ctx.out(JSON.stringify({ version: 1, steps: (await survey(ctx, deps, opts, platform, agent)).map(({ id, done, detail }) => ({ id, done, detail })) }));
    return 0;
  }
  const already = (label: string, what: string) => ctx.out(`${label}: already done (${what})`);
  // Une étape qui échoue arrête forge init là, avec la commande qui reprend.
  const stop = (e: unknown): never => {
    if (!(e instanceof ForgeError)) throw e;
    const Failure = e instanceof HostUnreachable ? HostUnreachable : ForgeError;
    throw new Failure(`${e.message}\nThen run forge init again: it resumes there.`);
  };

  // 0. Le Node embarqué du checkout : node/bin/node, que le lanceur préfère au node du PATH, pour
  // que forge tourne même avec un PATH restreint (hc, ssh vers la VM Lima). Posé après un oui —
  // il change le Node de toutes les commandes forge suivantes — comme les outils s'installent
  // après un oui. Proposé, pas imposé : un non continue avec le node du PATH s'il convient (24+).
  const node = await deps.embeddedNode(ctx);
  if (node.state === "present") already("Node", `embedded ${node.found} in node/bin/node`);
  else {
    const i = await ctx.prompt.pick(`Embed the pinned Node.js v${EMBEDDED_NODE_VERSION} in the checkout (node/bin/node, sha256 pinned in the repo)? The launcher runs it before the PATH's node.`, ["yes", "no"]);
    if (i === 1) {
      const v = await deps.ensureEmbeddedNode(ctx).catch(stop);
      ctx.out(`Node: embedded ${v} in node/bin/node (the launcher runs it before the PATH's node)`);
    } else {
      const r = await ctx.exec(["node", "-v"]);
      const v = r.code === 0 ? r.stdout.trim() : "";
      const major = /^v(\d+)\./.exec(v)?.[1];
      if (major !== undefined && Number(major) >= 24) ctx.out(`Node: not embedded; the PATH's node ${v} runs forge.`);
      else {
        ctx.err(`forge init stops at the Node: nothing embedded, and the PATH's node is ${v === "" ? "absent or not runnable" : v}, under 24. Install Node.js 24+ on this machine, or run forge init again and say yes.`);
        return 1;
      }
    }
  }

  // 1. Les outils : tous listés d'abord, puis ce qui manque, installé après un oui.
  let host = await knownHost(ctx, opts.host);
  let kind: HostKind = host?.kind ?? "lima";
  let tools = forKind(await deps.prerequisites(ctx, kind, platform, agent), host !== null);
  if (lacking(tools).length === 0) already("Tools", `${tools.filter((p) => p.state === "present").length} present`);
  else {
    printPrerequisites(ctx, tools);
    tools = forKind(await deps.installMissing(ctx, tools, kind, platform, agent), host !== null);
    if (lacking(tools).length > 0) {
      ctx.err(`forge init stops at the tools: ${lacking(tools).map((p) => p.label).join(", ")} still missing. Run forge init again once they are there.`);
      return 1;
    }
  }

  // 2. La machine : une VM sur celle-ci, ou une autre machine (son adresse).
  let remote: string | undefined;
  if (host) already("Machine", `${host.name}, ${host.kind === "lima" ? "a VM on this machine" : host.address}`);
  else {
    const i = await ctx.prompt.pick("Where does the forge run?", ["a VM on this machine (Lima)", "another machine (its address)"]);
    if (i === null) return 1;
    if (i === 2) {
      kind = "remote";
      for (;;) {
        const a = await ctx.prompt.ask("Address of the machine (a host name or an IP address)");
        if (a === null) { ctx.err("No address: run forge init again with the machine's address at hand."); return 1; }
        if (ADDRESS.test(a)) { remote = a; break; }
        ctx.err(`${a} is not a host name or an IP address.`);
      }
    } else {
      const lima = tools.find((p) => p.id === "lima");
      if (lima && lima.state !== "present") {
        ctx.err(`A VM on this machine needs Lima: ${lima.manual ?? "install it"}. Run forge init again once it is there.`);
        return 1;
      }
    }
  }

  // 3. La taille. Une VM locale la prend ici ; un hôte distant la donne au
  // projet, qui lit sa mémoire une fois installé.
  let chosen: SizeLine | undefined;
  if (kind === "lima") {
    const m = deps.machine();
    const machine = { ...m, local: true };
    const vm = await deps.limaVm(ctx);
    const lines = sizeLines(machine, VM_SYSTEM);
    const installed = host !== null && stepsFor(host.kind).every((s) => host!.done.includes(s));
    if (vm !== null && sizeDone(vm, installed && await deps.hasProject(ctx, host!))) already("Size", `${LIMA_NAME}: ${gib(vm.memoryBytes)}, ${vm.cpus} CPUs`);
    else {
      if (lines.length === 0) {
        ctx.err(`This machine cannot hold a forge VM: it has ${gib(m.memoryBytes)}, keeps ${gib(LAPTOP_KEEPS)} for itself, ` +
          "and the smallest VM needs room for its system, the control container and one executor of 2 GiB. Install on another machine: forge init, then another machine.");
        return 1;
      }
      const line = await askSize(ctx, machine, VM_SYSTEM);
      if (line === null) return 1;
      chosen = line;
      const size = { memoryGiB: line.vmBytes! / 2 ** 30, cpus: line.vmCpus! };
      if (vm !== null && vm.memoryBytes < line.vmBytes!) {
        if ((await ctx.prompt.pick(`Resize ${LIMA_NAME} to ${size.memoryGiB} GiB? It is stopped and started.`, ["yes", "no"])) !== 1) {
          // Sous le plus petit forge, aucune autre taille ne tient (recette #236).
          ctx.err(vm.memoryBytes < MIN_VM
            ? `${LIMA_NAME} keeps ${gib(vm.memoryBytes)}, less than the smallest forge VM (${gib(MIN_VM)}): forge init stops at the size. Run it again and say yes.`
            : `${LIMA_NAME} keeps ${gib(vm.memoryBytes)}: forge init stops at the size. Run it again and say yes, or choose another size ` +
              "(\"another size\", down to 2 GiB per executor) that fits the VM.");
          return 1;
        }
        await deps.resizeVm(ctx, size).catch(stop);
      }
    }
  } else {
    // Un hôte distant qui a déjà un projet : sa taille est faite (#235).
    const installed = host !== null && stepsFor(host.kind).every((s) => host!.done.includes(s));
    const size = installed ? await deps.projectSize(ctx, host!) : null;
    if (size !== null) already("Size", size);
    else ctx.out("Size: chosen with the project, from the host's memory");
  }

  // 4. L'installation, comme forge install la fait.
  if (host && stepsFor(host.kind).every((s) => host!.done.includes(s))) already("Install", `${host.name} installed`);
  else {
    const size = chosen?.vmBytes ? { memoryGiB: chosen.vmBytes / 2 ** 30, cpus: chosen.vmCpus! } : undefined;
    await deps.install(ctx, {
      ...(host ? { host: host.name } : remote ? { remote } : {}),
      ...(size ? { lima: { size } } : {}),
    }).catch(stop);
    host = host
      ? loadHosts().find((h) => h.name === host!.name) ?? host
      : loadHosts().find((h) => (remote ? h.kind === "remote" && h.address === remote : h.name === LIMA_NAME)) ?? null;
    if (host === null) throw new ForgeError("the install recorded no host: run forge init again.");
  }

  // 5. Le projet.
  if (await deps.hasProject(ctx, host)) already("Project", `a project on ${host.name}`);
  else {
    const code = await deps.project(ctx, { host: host.name, ...(chosen ? { size: chosen } : {}) });
    if (code !== 0) {
      ctx.err("forge init stops at the project: run forge init again, or forge project, once it is fixed.");
      return code;
    }
  }

  // 6. L'équipe.
  if (await deps.teamReady(ctx, host)) already("Team", "every container is up");
  else {
    const code = await deps.teamUp(ctx, host);
    if (code !== 0) {
      ctx.err(`forge init stops at the team: run forge init again, or forge team up --host ${host.name}.`);
      return code;
    }
  }

  // 7. Les agents : pilot, dev et qa tournent l'agent choisi, dès la première
  // mission (agents.json sur l'hôte, par le verbe agents.write). Un rôle qui
  // tourne déjà l'agent choisi n'est pas réécrit : une reprise après un échec
  // entre deux écritures continue là où elle s'est arrêtée.
  const toWrite = await deps.agentsToWrite(ctx, host, agent);
  if (toWrite.length === 0) already("Agents", `pilot, dev and qa run ${agent}`);
  else {
    let model: string | null = null;
    if (agent === "opencode") {
      for (;;) {
        const a = (await ctx.prompt.ask("OpenCode model (provider/model, empty for OpenCode's own default; suggestion: mistral/devstral-2512)"))?.trim() ?? "";
        if (a === "") { model = null; break; }
        if (!modelFits("opencode", a)) {
          ctx.err(`${a} is not provider/model, such as mistral/devstral-2512.`);
          continue;
        }
        model = a;
        break;
      }
    }
    for (const role of toWrite) {
      await deps.agentsWrite(ctx, host, role, { agent, model, effort: null }).catch(stop);
    }
    ctx.out(`Agents: ${toWrite.join(", ")} set to ${agent}${model ? ` (${model})` : ""}.`);
  }

  // 8. La console, sur macOS et Linux : préparée une fois, après un oui, et
  // ouverte seulement avec un écran (sur Linux une session graphique : DISPLAY
  // ou WAYLAND_DISPLAY). Avec elle, l'humain dit au Pilote ce qu'il veut
  // construire dans la console : aucune question ici. Sans elle (refusée,
  // Herdr App absent, pas d'écran, un autre système), le premier brief se
  // demande ici, puis le Pilote est dans Herdr App.
  host = loadHosts().find((h) => h.name === host!.name) ?? host;
  const byHand = `Open Herdr App, machine ${machineName(host.name, "agent-control")}, terminal agent.`;
  const noScreen = "No graphical session (DISPLAY or WAYLAND_DISPLAY): the console is not opened here.";
  let withConsole = false;
  if (consoleSupported(platform)) {
    if (deps.consoleReady()) {
      already("Console", `set up in ${consoleDir()}`);
      withConsole = deps.hasScreen();
      if (!withConsole) ctx.out(noScreen);
    } else if (!deps.hasScreen()) {
      ctx.out(`${noScreen} Run forge init from a desktop session to set the console up.`);
    } else {
      const source = deps.herdrApp();
      if (source === null) ctx.out(`The console needs ${herdrAppHint(platform)} (https://herdr.dev): run forge init again once it is there.`);
      else if ((await ctx.prompt.pick(`Set up the console, a separate Herdr App in ${consoleDir()} (a copy of ${source}; yours is not touched)?`, ["yes", "no"])) === 1) {
        await deps.setUpConsole(ctx, source).catch((e: unknown) => stop(e instanceof Error && !(e instanceof ForgeError) ? new ForgeError(e.message) : e));
        ctx.out(`Console: set up in ${consoleDir()}`);
        withConsole = true;
      }
    }
  }
  if (withConsole) {
    // Le Pilote tourne avant que la console ne l'ouvre.
    const code = await deps.pilot(ctx, host, undefined);
    if (code !== 0) return code;
    const log = deps.openConsole();
    ctx.out(`The console opens on the Pilot: tell it what you want to build (the app's output: ${log}). Again later, after closing everything: forge start.`);
    return 0;
  }

  // 9. Ce qu'il faut construire : le premier brief, puis le Pilote.
  let brief: string | undefined;
  if (host.briefs) {
    ctx.out("What do you want to build? A few lines, ended by a line holding only a dot; a dot alone to write it with the Pilot:");
    const text = await deps.typeText(ctx);
    if (text.trim() !== "") {
      mkdirSync(host.briefs.folder, { recursive: true });
      const name = freeName(host.briefs.folder);
      // Jamais par-dessus un fichier : le nom est libre, et `wx` le garantit.
      writeFileSync(join(host.briefs.folder, name), text, { flag: "wx" });
      ctx.out(`Written ${join(host.briefs.folder, name)}.`);
      const pushed = await deps.briefsPush(ctx, host);
      if (pushed !== 0) {
        ctx.err(`forge init stops at the brief: run forge briefs push --host ${host.name}, then forge pilot --host ${host.name}.`);
        return pushed;
      }
      brief = `${host.briefs.set}/${name}`;
    }
  } else {
    ctx.out(`No briefs folder yet (forge project --host ${host.name} sets one): the Pilot writes the first brief with you.`);
  }
  const code = await deps.pilot(ctx, host, brief);
  if (code !== 0) return code;
  ctx.out(byHand);
  return 0;
}
