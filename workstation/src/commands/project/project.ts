// `forge project`, sur la machine de l'humain (spec first-install, §6.3, étape
// 5, décision 57) : un guide qui déclare le projet du forge, ou le change. La
// config du projet reste celle de l'hôte, écrite par forge team project-write
// qui la valide entière ; ce qui est de cette machine (le clone de travail de
// chaque dépôt, le dossier des briefs) va dans hosts.json. Le guide ne crée
// aucun dépôt et ne pousse rien (décision 63) : il dit ce qui manque, montre les
// commandes, attend, regarde de nouveau.
import { existsSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { isSetName } from "../../../../shared/src/ticket/brief-links.ts";
import { SIZE } from "../../../../shared/src/config/config-fields.ts";
import { printable, printableText } from "../../../../shared/src/safe-text/printable.ts";
import {
  DEFAULT_CI_TIMEOUT_SECONDS,
  isCiCommand,
  isCiTimeout,
  MAX_CI_TIMEOUT_SECONDS,
  MAX_PACKAGES,
  PACKAGE_NAME,
  REPO_NAME,
  type CiSetting,
} from "../../../../shared/src/config/project-config.ts";
import { cloneDir } from "../../../../shared/src/config/project-config.ts";
import { MAX_SCREEN_WIDTH, MIN_SCREEN_WIDTH, screensProblem, type ScreensSetting } from "../../../../shared/src/config/screens.ts";
import { defaultVmCpus } from "../../../../shared/src/config/vm-cpus.ts";
import { checkControl, CONTROL, EXECUTOR_MIN, fitFor, GIB, gib, lineFor, PREVIEW_MEMORY, sizeLines, type Machine, type SizeLine } from "../../services/install/sizing.ts";
import { isGitRef } from "../../../../shared/src/ticket/model.ts";
import { validateRepo } from "../../../../shared/src/safe-text/validate.ts";
import { openClone, originRefusal } from "../../services/git/clone.ts";
import { setClone } from "../../services/git/clones.ts";
import { readTickets } from "../../services/host/reading.ts";
import { HostUnreachable } from "../../services/host/remote.ts";
import { callHost } from "../../services/host/rpc-client.ts";
import { Answered, answerLine, exitOf } from "../../services/host/answered.ts";
import { prepareMirrors } from "../../services/git/mirror-levels.ts";
import { hostLine } from "../../services/host/host-line.ts";
import { contributorJourney } from "./contributor-journey.ts";
import { applyNow, effectsOf, hasEffects, say, upNow } from "./apply.ts";
import { connectStudio, linkOf, type StudioLink } from "./connect-studio.ts";
import { loadHosts, saveHost, selectHost, type LaptopHost } from "../../services/host/state.ts";
import { hostHas, readCapabilities, requireCapability } from "../../services/host/capability.ts";
import { printNextSteps } from "../../ui/next-steps.ts";

export type ProjectOptions = {
  host?: string; json?: boolean; cwd?: string; tty?: boolean;
  // La taille déjà choisie par forge init : ni menu, seulement la confirmation.
  size?: SizeLine;
};

// `ci` : la commande de CI du dépôt, seulement quand l'hôte la dit (capacité `project.ci`) ; absente, l'hôte garde la sienne.
// `screens` (T-232) : de même, seulement quand l'hôte la dit (capacité `project.screens`).
type Repo = { repo: string; deployKey: boolean | "create"; base: string | null; ci?: CiSetting | null; screens?: ScreensSetting | null };
// `kind`, `disk`, `packages` (#347) : seulement quand l'hôte les dit, ou quand le guide les a demandés ;
// absents, l'hôte garde ce qu'il a.
type Executors = { count: number; memory: string | null; cpu?: number | null; kind?: "container" | "vm"; disk?: string | null; packages?: string[] };
type Project = { repositories: Record<string, Repo>; executors: Executors; control: { memory: string | null } };
type Read = {
  // `vm` : l'hôte peut lancer une VM ; un hôte plus ancien ne le dit pas (faux).
  vm: boolean;
  project: Project | null; kept: string[]; host: { memoryBytes: number; cpus: number; reserveBytes: number; rootDisk?: string }; bases: Record<string, string | null>;
  read: Record<string, boolean>; publicKeys: Record<string, string>;
  studio: StudioLink | null;
};
// La moitié publique d'une clé ed25519, telle que ssh-keygen l'écrit.
const PUBLIC_KEY = /^ssh-ed25519 [A-Za-z0-9+/=]+ [\x21-\x7e]+$/;

const yes = async (ctx: Context, q: string) => (await ctx.prompt.pick(q, ["yes", "no"])) === 1;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const nonNegative = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

// ---------------------------------------------------------------- l'hôte

// Tout nom lu chez l'hôte est vérifié avant d'être montré, écrit ou utilisé.
function checkRead(host: LaptopHost, v: Record<string, unknown>): Read {
  const bad = () => new ForgeError(`${host.name} described something that is not a forge project`);
  const size = (x: unknown) => x === null || (typeof x === "string" && SIZE.test(x));
  const branch = (x: unknown) => x === null || (typeof x === "string" && isGitRef(x));
  if (!isObj(v.host) || !nonNegative(v.host.memoryBytes) || !nonNegative(v.host.cpus) || !nonNegative(v.host.reserveBytes)) throw bad();
  // `rootDisk` : le disque du profil de l'hôte ; un hôte plus ancien ne le dit pas (aucun chiffre alors).
  if (v.host.rootDisk !== undefined && !(typeof v.host.rootDisk === "string" && SIZE.test(v.host.rootDisk))) throw bad();
  if (!Array.isArray(v.kept) || !v.kept.every((k) => typeof k === "string")) throw bad();
  if (!isObj(v.bases) || !Object.entries(v.bases).every(([k, b]) => REPO_NAME.test(k) && branch(b))) throw bad();
  if (!isObj(v.read) || !Object.entries(v.read).every(([k, b]) => REPO_NAME.test(k) && typeof b === "boolean")) throw bad();
  if (!isObj(v.publicKeys) || !Object.entries(v.publicKeys).every(([k, b]) => REPO_NAME.test(k) && typeof b === "string" && PUBLIC_KEY.test(b))) throw bad();
  let project: Project | null = null;
  if (v.project !== null) {
    const p = v.project;
    if (!isObj(p) || !isObj(p.repositories) || !isObj(p.executors) || !isObj(p.control)) throw bad();
    const repositories: Record<string, Repo> = {};
    for (const [name, r] of Object.entries(p.repositories)) {
      if (!REPO_NAME.test(name) || !isObj(r) || typeof r.repo !== "string" || typeof r.deployKey !== "boolean" || !branch(r.base)) throw bad();
      try { validateRepo(r.repo); } catch { throw bad(); }
      const repo: Repo = { repo: r.repo, deployKey: r.deployKey, base: r.base as string | null };
      if (r.ci !== undefined) {
        if (!isObj(r.ci) || !isCiCommand(r.ci.command) || !isCiTimeout(r.ci.timeoutSeconds)) throw bad();
        repo.ci = { command: printable(r.ci.command), timeoutSeconds: r.ci.timeoutSeconds };
      }
      if (r.screens !== undefined) {
        if (screensProblem(r.screens) !== null) throw bad();
        const c = r.screens as ScreensSetting;
        repo.screens = { widths: [...c.widths], command: printable(c.command), dirs: c.dirs.map((d) => printable(d)) };
      }
      repositories[name] = repo;
    }
    const count = p.executors.count;
    if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || !size(p.executors.memory) || !size(p.control.memory)) throw bad();
    const e = p.executors;
    const executors: Executors = { count, memory: e.memory as string | null };
    if (e.kind !== undefined) {
      if (e.kind !== "container" && e.kind !== "vm") throw bad();
      executors.kind = e.kind;
    }
    if (e.cpu !== undefined) {
      if (e.cpu !== null && (typeof e.cpu !== "number" || !Number.isInteger(e.cpu) || e.cpu < 1)) throw bad();
      executors.cpu = e.cpu as number | null;
    }
    if (e.disk !== undefined) { if (!size(e.disk)) throw bad(); executors.disk = e.disk as string | null; }
    if (e.packages !== undefined) {
      if (!Array.isArray(e.packages) || !e.packages.every((n) => typeof n === "string" && PACKAGE_NAME.test(n))) throw bad();
      executors.packages = e.packages as string[];
    }
    project = {
      repositories,
      executors,
      control: { memory: p.control.memory as string | null },
    };
  }
  const studio = project === null ? null : linkOf(host, v).studio;
  return {
    vm: v.vm === true, project, studio, kept: (v.kept as string[]).map((k) => printable(k)),
    host: v.host as Read["host"], bases: v.bases as Record<string, string | null>,
    read: v.read as Record<string, boolean>, publicKeys: v.publicKeys as Record<string, string>,
  };
}

type Check = { readable: boolean; base: string | null; error: string | null };

// La lecture de forge team repo-check, pour plusieurs dépôts en un appel : une
// seule connexion à l'hôte, transmise quand l'hôte les lit avec l'agent (aucune
// clé de déploiement). Seuls les noms demandés sont lus de la réponse.
async function repoChecks(ctx: Context, host: LaptopHost, names: string[], deployKey: boolean): Promise<Record<string, Check>> {
  if (names.length === 0) return {};
  const { value: v } = await hostLine(ctx, host, ["repo-check", ...names], undefined, !deployKey);
  const bad = () => new ForgeError(`${host.name} answered something that is not forge team repo-check's line`);
  if (!isObj(v.repositories)) throw bad();
  const out: Record<string, Check> = {};
  for (const name of names) {
    const c = v.repositories[name];
    if (!isObj(c) || typeof c.readable !== "boolean" || !(c.base === null || (typeof c.base === "string" && isGitRef(c.base))) ||
      !(c.error === null || typeof c.error === "string")) throw bad();
    out[name] = { readable: c.readable, base: c.base as string | null, error: c.error === null ? null : printableText(c.error as string) };
  }
  return out;
}
const repoCheck = async (ctx: Context, host: LaptopHost, name: string, deployKey: boolean): Promise<Check> =>
  (await repoChecks(ctx, host, [name], deployKey))[name];

// ---------------------------------------------------------------- les questions

// Une réponse tapée, la valeur offerte quand elle est vide.
async function askOr(ctx: Context, label: string, offered: string | null): Promise<string | null> {
  const a = await ctx.prompt.ask(offered === null ? label : `${label} [${offered}]`);
  return a ?? offered;
}

// Le nom court d'un dépôt, tiré du sien : web pour o/Web, api-2 pour o/api_2.
export function shortName(ownerRepo: string): string {
  const base = (ownerRepo.split("/")[1] ?? "").toLowerCase().replace(/\.git$/, "");
  const name = base.replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+/, "").replace(/-+$/, "");
  return REPO_NAME.test(name) ? name : "";
}

const githubUrl = (ownerRepo: string) => `git@github.com:${ownerRepo}.git`;

// Le dépôt existe-t-il, a-t-il un commit ? gh seulement quand il est connecté
// (ni clé SSH, ni connexion de plus : son jeton). null : rien à dire.
async function ghState(ctx: Context, ownerRepo: string): Promise<"missing" | "empty" | null> {
  if ((await ctx.exec(["gh", "auth", "status", "--hostname", "github.com"])).code !== 0) return null;
  const r = await ctx.exec(["gh", "repo", "view", ownerRepo, "--json", "isEmpty"]);
  if (r.code !== 0) return "missing";
  try { return (JSON.parse(r.stdout) as { isEmpty?: unknown }).isEmpty === true ? "empty" : null; } catch { return null; }
}

function sayMissing(ctx: Context, ownerRepo: string, state: "missing" | "empty"): void {
  if (state === "missing") {
    ctx.err(`${ownerRepo} does not exist on GitHub, or your account cannot see it. Create it (on github.com, or gh repo create ${ownerRepo} --private), push a first commit, then check again.`);
  } else {
    ctx.err(`${ownerRepo} has no commit yet: push a first commit to it, for example from a clone of it:`);
  }
  ctx.err("  git commit --allow-empty -m \"First commit\"");
  ctx.err("  git push origin HEAD");
}

// The clone a path is in, for this repository; null otherwise.
// `refused` gets the refusal when the path is a clone whose origin names another repository.
async function cloneOf(ctx: Context, path: string, ownerRepo: string, refused?: (why: string) => void): Promise<string | null> {
  try {
    const c = await openClone(ctx, path);
    if (c.ownerRepo.toLowerCase() === ownerRepo.toLowerCase()) return c.root;
    refused?.(originRefusal(c, ownerRepo));
    return null;
  } catch (e) {
    if (e instanceof ForgeError) return null;
    throw e;
  }
}

// Le clone de travail d'un dépôt : celui du dossier courant, un chemin, ou un
// git clone après un oui (une connexion vers GitHub, sa touche de clé).
async function askClone(ctx: Context, name: string, ownerRepo: string, cwd: string): Promise<string | null> {
  const here = await cloneOf(ctx, cwd, ownerRepo);
  for (;;) {
    const items = [...(here ? [`${here} (this clone)`] : []), "the path of a clone", "clone it into a folder"];
    const i = await ctx.prompt.pick(`Working clone of ${name}`, items);
    if (i === null) return null;
    const choice = here ? i : i + 1;
    if (choice === 1) return here;
    if (choice === 2) {
      const path = await ctx.prompt.ask(`Path of a clone of ${ownerRepo}`);
      if (path === null) continue;
      let why = `${printable(path)} is not a clone of ${ownerRepo}.`;
      const root = await cloneOf(ctx, resolve(cwd, path), ownerRepo, (r) => { why = `${printable(path)}: ${r}`; });
      if (root === null) { ctx.err(why); continue; }
      return root;
    }
    // À côté du clone où l'on est, jamais dedans (recette #236).
    const top = await ctx.exec(["git", "rev-parse", "--show-toplevel"], { cwd });
    const parent = top.code === 0 && top.stdout.trim() !== "" ? dirname(top.stdout.trim()) : cwd;
    const into = await askOr(ctx, `Clone ${ownerRepo} into`, join(parent, name));
    if (into === null) continue;
    const target = resolve(cwd, into);
    if (existsSync(target)) { ctx.err(`${target} already exists.`); continue; }
    const command = ["git", "clone", githubUrl(ownerRepo), target];
    if (!(await yes(ctx, `Run: ${command.join(" ")}?`))) continue;
    const code = await ctx.attach(command);
    if (code !== 0) { ctx.err(`git clone failed (exit code ${code}).`); continue; }
    return target;
  }
}

type Declared = { name: string; repo: Repo; clone: string };

// Un dépôt de plus : son nom GitHub, son nom court, son état, son clone, son
// rafraîchissement. null : aucun (passé, ou plus de réponse).
async function askRepository(ctx: Context, cwd: string, taken: Set<string>, offered: string | null): Promise<Declared | "stop" | null> {
  let ownerRepo: string;
  for (;;) {
    const a = await askOr(ctx, "GitHub repository (owner/repo)", offered);
    if (a === null) return null;
    try { validateRepo(a); ownerRepo = a; break; } catch { ctx.err(`${printable(a)} is not owner/repo.`); offered = null; }
  }
  let name: string;
  for (;;) {
    const a = await askOr(ctx, "Short name", shortName(ownerRepo) || null);
    if (a === null) return null;
    if (!REPO_NAME.test(a)) { ctx.err(`${printable(a)} is not a short name (lower-case words and dashes, such as web or api-2).`); continue; }
    if (taken.has(a)) { ctx.err(`${a} is already a repository of the project.`); continue; }
    name = a;
    break;
  }
  for (;;) {
    const state = await ghState(ctx, ownerRepo);
    if (state === null) break;
    sayMissing(ctx, ownerRepo, state);
    const i = await ctx.prompt.pick("Done?", ["check again", "skip this repository", "stop"]);
    if (i === 1) continue;
    return i === 2 ? null : "stop";
  }
  const clone = await askClone(ctx, name, ownerRepo, cwd);
  if (clone === null) return null;
  const how = await ctx.prompt.pick(`How does the host refresh ${name}?`, [
    "from this machine (forge sync, through your SSH agent)",
    "a deploy key the host uses by itself (read-only, created on the host)",
  ]);
  if (how === null) return null;
  return { name, clone, repo: { repo: ownerRepo, deployKey: how === 2 ? "create" : false, base: null } };
}

const sizeLabel = (l: SizeLine) =>
  `${l.executors} executor${l.executors > 1 ? "s" : ""} of ${gib(l.executorBytes)}, the control container ${gib(l.controlBytes)}` +
  (l.vmBytes === null ? "" : `: a VM of ${gib(l.vmBytes)}, ${l.vmCpus} CPUs`);

// La taille : une ligne du menu, puis la taille de chaque exécuteur confirmée.
// Une taille déjà choisie (par forge init) est prise telle quelle. `grow` :
// ajouté à un refus, quand la machine peut grandir (une VM de cette machine).
export async function askSize(ctx: Context, machine: Machine, reserve: number, chosen?: SizeLine, grow?: string): Promise<SizeLine | null> {
  if (chosen !== undefined) return chosen;
  const refuse = (text: string) => ctx.err(grow === undefined ? text : `${text}\n${grow}`);
  let line: SizeLine;
  {
    const lines = sizeLines(machine, reserve);
    if (lines.length === 0) {
      refuse(`This machine cannot hold one executor at ${gib(EXECUTOR_MIN)}: it has ${gib(machine.memoryBytes)}, ` +
        `${gib(reserve)} of it for the system.`);
      return null;
    }
    ctx.out(`A preview takes ${gib(PREVIEW_MEMORY)} more while it runs, taken from the executors (paused, after a yes) when the host is full.`);
    const i = await ctx.prompt.pick("Size", [...lines.map(sizeLabel), "another number of executors"]);
    if (i === null) return null;
    if (i <= lines.length) line = lines[i - 1];
    else {
      for (;;) {
        const n = await ctx.prompt.ask("Number of executors");
        if (n === null) return null;
        try { line = lineFor(machine, reserve, lines[0].executorBytes, Number(n)); break; } catch (e) {
          if (!(e instanceof ForgeError)) throw e;
          // Plus petits, ils tiennent peut-être : la taille qui les tient est proposée (recette #236).
          const fit = fitFor(machine, reserve, Number(n));
          if (fit !== null) {
            ctx.err(`${e.message} At ${gib(fit.executorBytes)} each, they fit.`);
            line = fit;
            break;
          }
          refuse(e.message);
        }
      }
    }
  }
  ctx.err(`A small project runs in less than ${gib(line.executorBytes)}; an executor too small for its project has its work killed mid-mission.`);
  for (;;) {
    const keep = await ctx.prompt.pick(`Each executor gets ${gib(line.executorBytes)}. Keep it?`, ["yes", "another size"]);
    if (keep === null) return null;
    if (keep === 1) return line;
    for (;;) {
      const g = await ctx.prompt.ask(`Memory per executor, in GiB (at least ${gib(EXECUTOR_MIN)})`);
      if (g === null) break;
      // Une taille tapée et acceptée est la réponse : rien à confirmer de plus.
      try { return lineFor(machine, reserve, Number(g) * GIB, line.executors); } catch (e) {
        if (!(e instanceof ForgeError)) throw e;
        refuse(e.message);
      }
    }
  }
}

// The control container's size (#333), typed in GiB; it fits beside the executors as they are, or is asked again.
async function askControl(ctx: Context, machine: Machine, reserve: number, p: Project, grow?: string): Promise<number | null> {
  ctx.err(`The control container holds the Pilot and the orchestrator; ${gib(CONTROL)} is the default.`);
  for (;;) {
    const g = await ctx.prompt.ask(`Memory of the control container, in GiB (at least ${gib(CONTROL)})`);
    if (g === null) return null;
    try {
      return checkControl(machine, reserve, Number(g) * GIB, p.executors.count, bytesOf(p.executors.memory));
    } catch (e) {
      if (!(e instanceof ForgeError)) throw e;
      ctx.err(grow === undefined ? e.message : `${e.message}\n${grow}`);
    }
  }
}

const memoryOf = (bytes: number) => `${bytes / GIB}GiB`;
// A size as the config writes it, in bytes; null for none (the profile's limit) or a form forge does not count.
const UNITS: Record<string, number> = { B: 1, kB: 1e3, KiB: 2 ** 10, MB: 1e6, MiB: 2 ** 20, GB: 1e9, GiB: GIB, TB: 1e12, TiB: 2 ** 40 };
function bytesOf(size: string | null): number | null {
  const m = /^([0-9]+(?:\.[0-9]+)?)([A-Za-z]+)$/.exec(size ?? "");
  return m === null || UNITS[m[2]!] === undefined ? null : Number(m[1]) * UNITS[m[2]!]!;
}

// Containers or VMs (#347), asked only of a host that can start a VM. With VMs, the root disk and the apt packages.
// `current`: the executors as they are; null: no answer.
const VM_COST = "In a VM the agent is root and can run Incus, Docker or Lima itself. A VM costs more than a container: " +
  "the first one made from a new image waits for the image to be unpacked, once; each takes minutes to start; " +
  "it holds all its memory while it runs; a change of memory, CPU, disk or repositories restarts it.";
// The CPUs of each VM. A value forge computes when none is written (the project's CPUs, then the host's default)
// stays unwritten: the question shows it as automatic, an empty answer keeps what is in place (written or automatic),
// and only a typed number is written. « auto » puts a written value back to automatic (null).
// More than the host has is refused (Incus would not start the VM); the VMs share the host's CPUs.
async function askCpus(ctx: Context, hostCpus: number, had: number | null | undefined): Promise<number | null> {
  const computed = defaultVmCpus(hostCpus);
  const inPlace = typeof had === "number" ? `${had}` : "automatic, forge picks it";
  for (;;) {
    const a = await ctx.prompt.ask(`CPUs of each VM (this host has ${hostCpus}) [${inPlace}]${typeof had === "number" ? ", auto for automatic" : ""}`);
    if (a === null || a.trim() === "") return typeof had === "number" ? had : null;
    if (a.trim().toLowerCase() === "auto") return null;
    const n = Number(a);
    if (!Number.isInteger(n) || n < 1) { ctx.err(`${printable(a)} is not a number of CPUs such as ${computed}.`); continue; }
    if (n > hostCpus) { ctx.err(`This host has ${hostCpus} CPUs: a VM cannot have ${n}.`); continue; }
    return n;
  }
}

// The disk of each VM, in GiB like the memory: a bare number, shown and asked in digits. What is in place is
// proposed; an empty answer keeps it. A written size (80GiB, 500MB) is still accepted. Without a value, the
// profile's disk applies: the host's `limits.rootDisk`, which the host reads out (`read.host.rootDisk`); a host that
// does not say it gets no figure.
const GIB_ONLY = /^([0-9]+(\.[0-9]+)?)(GiB)?$/;
const diskShown = (disk: string): string => { const n = GIB_ONLY.exec(disk)?.[1]; return n === undefined ? disk : `${n} GiB`; };
const profileDisk = (rootDisk: string | undefined): string => rootDisk ? `${diskShown(rootDisk)} (the profile's)` : "the profile's";
async function askDisk(ctx: Context, had: string | null | undefined, rootDisk: string | undefined): Promise<string | null> {
  const shown = had ? diskShown(had).replace(/ GiB$/, "") : (rootDisk ? `${diskShown(rootDisk).replace(/ GiB$/, "")}, the profile's` : "the profile's");
  for (;;) {
    const a = await ctx.prompt.ask(`Disk of each VM, in GiB: the space for its system, packages, images and clones [${shown}]`);
    if (a === null) return had ?? null;
    const gib = /^[0-9]+(\.[0-9]+)?$/.test(a) ? `${a}GiB` : a;
    if (SIZE.test(gib) && Number.parseFloat(gib) > 0) return gib;
    ctx.err(`${printable(a)} is not a number of GiB such as 80.`);
  }
}

// The packages typed in one answer, separated by spaces: null when one is not a package name.
function parsePackages(ctx: Context, text: string): string[] | null {
  const names = text.split(/\s+/).filter((n) => n !== "");
  const bad = names.find((n) => !PACKAGE_NAME.test(n));
  if (bad === undefined) return names;
  ctx.err(`${printable(bad)} is not an apt package name such as git or g++.`);
  return null;
}

// The apt packages (#347), changed by themselves: added or removed one gesture at a time, the others kept.
// Returns the list as it stands; nothing else is asked.
async function askPackages(ctx: Context, had: string[]): Promise<string[]> {
  let list = [...had];
  for (;;) {
    const i = await ctx.prompt.pick(`apt packages installed as root in each VM: ${list.length ? list.join(" ") : "none"}`, [
      "add packages", ...(list.length ? ["remove a package"] : []), "done",
    ]);
    if (i === null) return list;
    if (i === 1) {
      const a = await ctx.prompt.ask("Packages to add, separated by spaces, such as docker.io git. The agent installs what is missing itself, and says so in its report");
      const names = a === null ? [] : parsePackages(ctx, a);
      if (names === null) continue;
      const next = [...list, ...names.filter((n) => !list.includes(n))];
      if (next.length > MAX_PACKAGES) { ctx.err(`At most ${MAX_PACKAGES} packages.`); continue; }
      list = next;
    } else if (list.length && i === 2) {
      const j = await ctx.prompt.pick("Package to remove", [...list, "back"]);
      if (j !== null && j <= list.length) list = list.filter((_, k) => k !== j - 1);
    } else return list;
  }
}

// The kind asked from the one in place. Answering the same kind changes nothing and asks nothing more;
// going to VMs asks what a VM needs (disk, CPUs, packages), each from its value in place.
async function askKind(ctx: Context, current: Executors, hostCpus: number, rootDisk: string | undefined): Promise<Executors | null> {
  ctx.err(VM_COST);
  const was = current.kind === "vm" ? 2 : 1;
  const i = await ctx.prompt.pick("The executors are", ["containers", "VMs"], was);
  if (i === null) return null;
  if (i === was) return current;
  if (i === 1) return { ...current, kind: "container", disk: null, packages: [] };
  const disk = await askDisk(ctx, current.disk, rootDisk);
  const cpu = await askCpus(ctx, hostCpus, current.cpu);
  const packages = await askPackages(ctx, current.packages ?? []);
  return { ...current, kind: "vm", cpu, disk, packages };
}

// Le dossier des briefs : dans un clone, à part, ou plus tard.
async function askBriefs(ctx: Context, clone: string | null, cwd: string): Promise<{ folder: string; set: string } | null> {
  const items = [...(clone ? [`a folder of ${clone} (docs/briefs)`] : []), "a folder of its own", "later"];
  const i = await ctx.prompt.pick("Where do the briefs live?", items);
  if (i === null) return null;
  const choice = clone ? i : i + 1;
  if (choice === 3) return null;
  let folder: string;
  if (choice === 1) {
    const rel = await askOr(ctx, `Folder in ${clone}`, "docs/briefs");
    if (rel === null) return null;
    folder = resolve(clone!, rel);
  } else {
    const path = await ctx.prompt.ask("Folder of the briefs");
    if (path === null) return null;
    folder = isAbsolute(path) ? path : resolve(cwd, path);
  }
  for (;;) {
    const derived = basename(folder).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    const set = await askOr(ctx, "Brief set name", isSetName(derived) ? derived : null);
    if (set === null) return null;
    if (isSetName(set)) return { folder, set };
    ctx.err(`${printable(set)} is not a brief set name (lower-case words and dashes, such as product).`);
  }
}

// ---------------------------------------------------------------- l'écriture

// T-174: whether the host says what CI command a repository has (capability `project.ci`); an older one, or one that does not
// answer, does not: the summary then says "the host does not say" and never claims a setting is missing.
async function hostSaysCi(ctx: Context, host: LaptopHost): Promise<boolean> {
  return readCapabilities(ctx, host).then((h) => hostHas(h, "project.ci"), () => false);
}

function summary(ctx: Context, host: LaptopHost, p: Project, clones: Record<string, string>, briefs: LaptopHost["briefs"], read: Read, ciSaid: boolean): void {
  ctx.out(`Project on ${host.name}:`);
  for (const [name, r] of Object.entries(p.repositories)) {
    const how = r.deployKey === false ? "refreshed from this machine"
      : r.deployKey === "create" ? `a deploy key, created on ${host.name} by: ssh-keygen -t ed25519 -N "" -C forge-deploy-${name} -f <forge's configuration folder>/deploy-keys/${name}`
      : "a deploy key";
    const base = r.base ?? read.bases[name] ?? null;
    ctx.out(`  ${name}: ${r.repo}, ${how}${base ? `, base ${base}` : ""}${clones[name] ? `, clone ${clones[name]}` : ", no clone on this machine"}`);
    // T-174: a line per repository without a CI command, at every pass (nothing remembers it was said): the branches of a stack
    // are not checked one by one there, and GitHub's CI then meets each pull request first.
    if (r.ci != null) continue;
    if (!ciSaid) ctx.out(`    CI command: the host does not say; if there is none, the branches of a stack are not checked one by one before the QA`);
    else ctx.out(`    CI command: none; the branches of a stack are not checked one by one before the QA (forge project, "the CI command")`);
  }
  const e = p.executors;
  const vm = e.kind === "vm"
    ? `, VMs with ${typeof e.cpu === "number" ? `${e.cpu} CPUs each (set)` : "CPUs picked by forge (automatic)"}, a disk of ${e.disk ? `${diskShown(e.disk)}` : profileDisk(read.host.rootDisk)}${e.packages?.length ? ` and ${e.packages.join(" ")}` : ""}`
    : "";
  ctx.out(`  ${e.count} executor${e.count > 1 ? "s" : ""} of ${e.memory ?? "the profile's limit"}${vm}, ` +
    `the control container ${p.control.memory ?? "the profile's limit"}, a preview ${gib(PREVIEW_MEMORY)} while it runs (unless project.preview.memory says otherwise)`);
  ctx.out(`  briefs: ${briefs ? `${briefs.folder}, as ${briefs.set}` : "no folder yet"}`);
  if (read.studio !== null) ctx.out(`  Studio: the tasks of ${read.studio.epic}, ${read.studio.origin}, into ${read.studio.repository}`);
  // Les clés gardées d'un dépôt retiré sont parties avec lui (#235).
  for (const k of read.kept) {
    if (k === "tickets.studio" && read.studio !== null) continue;
    const repo = /^repositories\.([^.]+)\./.exec(k)?.[1];
    if (repo === undefined || Object.hasOwn(p.repositories, repo)) ctx.out(`  ${k}: kept as it is`);
  }
}

// L'écriture, puis chaque clé de déploiement créée ajoutée par l'humain.
function showKey(ctx: Context, host: LaptopHost, name: string, repo: string, pub: string): void {
  ctx.out(`The deploy key of ${name}, created on ${host.name}. Add it to ${repo}, read-only (do not allow write access):`);
  ctx.out(`  ${pub}`);
  ctx.out(`  https://github.com/${repo}/settings/keys/new`);
}

// `written` : ce qui est de cette machine (les clones, le dossier des briefs),
// retenu dès que l'hôte a écrit, avant d'attendre une clé : un guide
// interrompu là ne perd rien.
// The project's repositories, kept on this machine for forge hosts (#240).
function remember(host: LaptopHost, p: Project): void {
  const fresh = loadHosts().find((h) => h.name === host.name);
  if (fresh !== undefined) saveHost({ ...fresh, project: { repositories: Object.keys(p.repositories) } });
}

// Ce que le projet voulu ferait attendre pour la mémoire (T-18.2) : l'hôte le calcule
// depuis ses instances, sans rien écrire. Un hôte plus ancien ne connaît pas le verbe :
// pas d'aperçu, jamais un refus d'écrire.
async function warnWaits(ctx: Context, host: LaptopHost, p: Project): Promise<void> {
  let waits: string[] = [];
  try {
    const { value } = await hostLine(ctx, host, ["project-waits"], JSON.stringify(p));
    if (Array.isArray(value.waits)) waits = value.waits.filter((x): x is string => typeof x === "string");
  } catch (e) {
    if (e instanceof HostUnreachable) throw e;
  }
  if (waits.length === 0) return;
  ctx.out("");
  ctx.out(`WARNING: while ${host.name} applies this change, not everything fits in its memory, so some instances wait:`);
  for (const line of waits) ctx.out(printableText(line));
}

async function write(ctx: Context, host: LaptopHost, p: Project, written: () => void = () => {}): Promise<boolean> {
  await warnWaits(ctx, host, p);
  if (!(await yes(ctx, `Write this project on ${host.name}?`))) return false;
  const { value } = await hostLine(ctx, host, ["project-write"], JSON.stringify(p));
  remember(host, p);
  written();
  const keys = isObj(value.publicKeys) ? value.publicKeys : {};
  for (const [name, r] of Object.entries(p.repositories)) {
    if (r.deployKey !== "create") continue;
    const pub = keys[name];
    if (typeof pub !== "string" || !PUBLIC_KEY.test(pub.trim())) {
      throw new ForgeError(`${host.name} did not give the public half of ${name}'s deploy key`);
    }
    showKey(ctx, host, name, r.repo, pub.trim());
    for (;;) {
      if ((await ctx.prompt.pick("Added?", ["check", "stop"])) !== 1) break;
      const c = await repoCheck(ctx, host, name, true);
      if (c.readable) { ctx.out(`${host.name} reads ${r.repo} with its deploy key.`); break; }
      ctx.err(`${host.name} cannot read ${r.repo} with it yet: ${c.error ?? "no reason given"}`);
    }
  }
  return true;
}

// Après l'écriture : l'hôte lit-il chaque dépôt ? Un dépôt qu'il ne lit pas
// arrête le guide avant l'équipe, avec ce qu'il faut vérifier.
// Un appel pour les dépôts lus avec l'agent, un pour ceux qui ont une clé.
// Rend les dépôts que l'hôte ne lit pas.
async function checkAll(ctx: Context, stale: LaptopHost, p: Project, publicKeys: Record<string, string> = {}): Promise<Set<string>> {
  // The clones are recorded on disk after `host` was read: read the host again, or a repository just added
  // has no known clone and is not seen at level 2 (the agent would be asked for it).
  const host = loadHosts().find((h) => h.name === stale.name) ?? stale;
  const unread = new Set<string>();
  const entries = Object.entries(p.repositories);
  // A repository without a deploy key is first pushed by this machine when it can (level 2: gh and a known
  // clone, the first copy too): the host then reads nothing, and the agent is forwarded only for the ones
  // that have no other way.
  const noKey = entries.filter(([, r]) => r.deployKey === false).map(([n]) => n);
  const prepared = noKey.length === 0 ? null : await prepareMirrors(ctx, host, noKey);
  const late = new Map((prepared?.late ?? []).map((l) => [l.name, l]));
  const viaAgent = noKey.filter((n) => prepared?.levels.get(n) !== 2);
  const checks = {
    ...(await repoChecks(ctx, host, viaAgent, false)),
    ...(await repoChecks(ctx, host, entries.map(([n]) => n).filter((n) => !viaAgent.includes(n) && !late.has(n)), true)),
  };
  for (const [name, r] of entries) {
    const l = late.get(name);
    if (l !== undefined) {
      unread.add(name);
      ctx.err(`${name} (${r.repo}) could not be pushed to ${host.name} from this machine: ${l.why}`);
      continue;
    }
    const c = checks[name]!;
    if (!c.readable) {
      unread.add(name);
      ctx.err(`${host.name} cannot read ${r.repo}: ${c.error ?? "no reason given"}`);
      if (r.deployKey !== false && publicKeys[name] !== undefined) showKey(ctx, host, name, r.repo, publicKeys[name]);
      ctx.err(r.deployKey === false
        ? `Check the name, and that the key in your SSH agent can read it (ssh-add -l), then run forge project --host ${host.name} again.`
        : `Check the name, and that the deploy key is added to ${r.repo}, then run forge project --host ${host.name} again.`);
    } else if (c.base === null) {
      ctx.err(`${name} (${r.repo}) has no commit yet: push a first commit to it, then run forge team sync ${name} --host ${host.name}`);
    } else {
      ctx.out(`${name}: ${host.name} reads ${r.repo}, base ${c.base}.`);
    }
  }
  return unread;
}

// Un dépôt retiré refuse ensuite les missions de ses tickets : ceux qui ne sont
// ni finis ni annulés retiennent le retrait. Des tickets illisibles (le
// contrôle arrêté) : l'humain décide.
async function mayRemove(ctx: Context, host: LaptopHost, name: string): Promise<boolean> {
  let under: string[];
  try {
    under = (await readTickets(ctx, host, [])).reply.tickets.filter((t) => t.repositories?.includes(name)).map((t) => printableText(t.id));
  } catch (e) {
    if (!(e instanceof ForgeError) || e instanceof HostUnreachable) throw e;
    ctx.err(`forge could not read the tickets of ${host.name} (${e.message}): a ticket of ${name} under way would have its missions refused.`);
    return yes(ctx, `Remove ${name} anyway?`);
  }
  if (under.length === 0) return true;
  ctx.err(`${name} has tickets under way: ${under.join(", ")}. Their missions would be refused without it: ` +
    "let them finish, or cancel them (open each ticket in forge: Cancel the ticket), then remove it.");
  return false;
}

function record(host: LaptopHost, clones: Record<string, string>, briefs: LaptopHost["briefs"] | undefined): void {
  for (const [name, path] of Object.entries(clones)) setClone(host.name, name, path);
  if (briefs !== undefined) {
    const fresh = loadHosts().find((h) => h.name === host.name)!;
    saveHost({ ...fresh, briefs });
  }
}

// ---------------------------------------------------------------- les deux parcours

async function firstRun(ctx: Context, host: LaptopHost, read: Read, cwd: string, chosen?: SizeLine): Promise<number> {
  const declared: Declared[] = [];
  let offered = (await openClone(ctx, cwd).catch(() => null))?.ownerRepo ?? null;
  for (;;) {
    const d = await askRepository(ctx, cwd, new Set(declared.map((x) => x.name)), offered);
    if (d === "stop") return 1;
    if (d !== null) declared.push(d);
    offered = null;
    if (!(await yes(ctx, "Another repository?"))) break;
  }
  if (declared.length === 0) { ctx.err("No repository: nothing written."); return 1; }
  const machine: Machine = { memoryBytes: read.host.memoryBytes, cpus: read.host.cpus, local: false };
  const line = await askSize(ctx, machine, read.host.reserveBytes, chosen);
  if (line === null) return 1;
  let executors: Executors = { count: line.executors, memory: memoryOf(line.executorBytes) };
  if (read.vm) {
    const kind = await askKind(ctx, executors, read.host.cpus, read.host.rootDisk);
    if (kind === null) return 1;
    executors = kind;
  }
  const briefs = await askBriefs(ctx, declared[0].clone, cwd);
  const p: Project = {
    repositories: Object.fromEntries(declared.map((d) => [d.name, d.repo])),
    executors,
    control: { memory: memoryOf(line.controlBytes) },
  };
  const clones = Object.fromEntries(declared.map((d) => [d.name, d.clone]));
  summary(ctx, host, p, clones, briefs ?? undefined, read, await hostSaysCi(ctx, host));
  if (!(await write(ctx, host, p, () => record(host, clones, briefs ?? undefined)))) return 1;
  if ((await checkAll(ctx, host, p)).size > 0) return 1;
  if (await yes(ctx, "Import tasks from Le Studio? (its URL and an API token)")) {
    await connectStudio(ctx, host, null, Object.keys(p.repositories));
  }
  printNextSteps(ctx, [{
    todo: "start the team", command: `forge team up --host ${host.name}`, why: ["the project is written, nothing runs it yet"],
    cost: `creates the control container and the ${p.executors.count} executor${p.executors.count > 1 ? "s" : ""}, then adds them to Herdr App`,
    canWait: true,
  }]);
  return 0;
}

// The command a repository's CI runs, and the time it is given (T-127): forge runs it on each branch of a
// stack before the QA. Written by this guide only, an empty answer removes it. A host without `project.ci` refuses.
async function askCi(ctx: Context, host: LaptopHost, p: Project): Promise<Project | null> {
  requireCapability(await readCapabilities(ctx, host), "project.ci", "the CI command setting");
  const names = Object.keys(p.repositories);
  let name = names[0];
  if (names.length > 1) {
    const j = await ctx.prompt.pick("Repository", names);
    if (j === null) return null;
    name = names[j - 1];
  }
  const was = p.repositories[name].ci ?? null;
  if (was !== null) ctx.out(`${name}: ${printable(was.command)} (${was.timeoutSeconds} seconds)`);
  for (;;) {
    // An empty answer removes the setting, a cancel changes nothing: ask() gives null for both, askRaw() tells them apart.
    const question = `The command ${name}'s CI runs, such as pnpm test (empty: none)`;
    const command = await (ctx.prompt.askRaw ?? ctx.prompt.ask).call(ctx.prompt, question);
    if (command === null) return null;
    let ci: CiSetting | null = null;
    if (command.trim() !== "") {
      if (!isCiCommand(command)) { ctx.err("A command is one line of text, 1000 bytes at most."); continue; }
      const t = await ctx.prompt.ask(`Seconds it is given (1 to ${MAX_CI_TIMEOUT_SECONDS}, empty: ${was?.timeoutSeconds ?? DEFAULT_CI_TIMEOUT_SECONDS})`);
      if (t === null) return null;
      const timeoutSeconds = t.trim() === "" ? (was?.timeoutSeconds ?? DEFAULT_CI_TIMEOUT_SECONDS) : Number(t);
      if (!isCiTimeout(timeoutSeconds)) { ctx.err(`${printable(t)} is not a number of seconds from 1 to ${MAX_CI_TIMEOUT_SECONDS}.`); continue; }
      ci = { command, timeoutSeconds };
    }
    if (JSON.stringify(ci) === JSON.stringify(was)) return null;
    return { ...p, repositories: { ...p.repositories, [name]: { ...p.repositories[name], ci } } };
  }
}

// The screens a repository declares (T-232): the widths each screen is captured at, the command that captures, and the folders of the
// repository that are screens. Written by this guide only (a repository never sets it: an agent would edit it in its own diff to dodge
// the rule); an empty command removes it. A host without `project.screens` refuses. Nothing declared: no capture is required.
async function askScreens(ctx: Context, host: LaptopHost, p: Project): Promise<Project | null> {
  requireCapability(await readCapabilities(ctx, host), "project.screens", "the screens setting");
  const names = Object.keys(p.repositories);
  let name = names[0];
  if (names.length > 1) {
    const j = await ctx.prompt.pick("Repository", names);
    if (j === null) return null;
    name = names[j - 1];
  }
  const was = p.repositories[name].screens ?? null;
  if (was !== null) ctx.out(`${name}: ${printable(was.command)}, widths ${was.widths.join(" ")}, folders ${was.dirs.map((d) => printable(d)).join(" ")}`);
  for (;;) {
    const command = await (ctx.prompt.askRaw ?? ctx.prompt.ask).call(ctx.prompt, `The command that captures ${name}'s screens, such as workstation/console/shot.sh (empty: none)`);
    if (command === null) return null;
    let screens: ScreensSetting | null = null;
    if (command.trim() !== "") {
      const w = await ctx.prompt.ask(`Widths in pixels, separated by spaces (${MIN_SCREEN_WIDTH} to ${MAX_SCREEN_WIDTH}, such as 1440 960)`);
      if (w === null) return null;
      const d = await ctx.prompt.ask("Folders of the repository that are screens, separated by spaces (such as src/screens)");
      if (d === null) return null;
      const candidate = { widths: w.trim() === "" ? [] : w.trim().split(/\s+/).map(Number), command, dirs: d.trim() === "" ? [] : d.trim().split(/\s+/) };
      const problem = screensProblem(candidate);
      if (problem !== null) { ctx.err(`Not a screens setting: ${problem}.`); continue; }
      screens = candidate;
    }
    if (JSON.stringify(screens) === JSON.stringify(was)) return null;
    return { ...p, repositories: { ...p.repositories, [name]: { ...p.repositories[name], screens } } };
  }
}

async function changeRun(ctx: Context, host: LaptopHost, read: Read, cwd: string): Promise<number> {
  let p = read.project!;
  // Les dépôts que l'hôte n'a jamais lus (une clé pas encore ajoutée, un accès
  // qui manquait) : vérifiés d'abord, et ils retiennent le guide tant qu'ils ne
  // se lisent pas (forge init ne passe pas à l'équipe).
  const unread = new Set(Object.keys(p.repositories).filter((n) => read.read[n] !== true));
  const recheck = async (names: string[]) => {
    const some = { ...p, repositories: Object.fromEntries(names.map((n) => [n, p.repositories[n]])) };
    const still = await checkAll(ctx, host, some, read.publicKeys);
    for (const name of names) if (still.has(name)) unread.add(name); else unread.delete(name);
  };
  await recheck([...unread]);
  // Ce que l'hôte retient après une écriture : une clé créée devient une clé gardée.
  const settled = (q: Project): Project => ({
    ...q, repositories: Object.fromEntries(Object.entries(q.repositories).map(([n, r]) => [n, { ...r, deployKey: r.deployKey !== false }])),
  });
  // What the guide wrote that the team does not run yet: forge team up, offered at the end.
  let needsUp = false;
  // A write that says first what it does to the running team, then applies only that (forge team apply),
  // or leaves the rest to forge team up. `p` is the project as it stands.
  const save = async (next: Project, written?: () => void): Promise<boolean> => {
    const effects = effectsOf(p, next);
    await say(ctx, host, effects);
    if (!(await write(ctx, host, next, written))) return false;
    if (effects.full) needsUp = true;
    else if (hasEffects(effects) && !(await applyNow(ctx, host, effects, (q) => yes(ctx, q)))) {
      ctx.out(`Not applied yet: forge team up --host ${host.name} does it, when you want.`);
    }
    return true;
  };
  for (;;) {
    const fresh = loadHosts().find((h) => h.name === host.name) ?? host;
    summary(ctx, host, p, fresh.clones ?? {}, fresh.briefs, read, await hostSaysCi(ctx, host));
    for (const n of unread) ctx.out(`  ${n}: ${host.name} cannot read it yet`);
    // The executors' kind (#347): offered on a host that can start a VM, or to go back from VMs.
    const kindItem = read.vm || p.executors.kind === "vm";
    // T-232: the screens setting is offered only on a host that says it knows it (capability `project.screens`); an older one is never asked.
    const screensItem = await readCapabilities(ctx, host).then((h) => hostHas(h, "project.screens"), () => false);
    const e = p.executors;
    const isVm = e.kind === "vm";
    // One entry per setting of the executors, named for what it changes: the kind, then (VMs) the CPUs, the disk, the packages.
    const items = [
      "add a repository", "change the size", "change how a repository is refreshed", "change a clone's path", "change the briefs folder",
      "remove a repository", read.studio === null ? "connect Le Studio" : "the Studio connection",
      ...(kindItem ? [`change the executors' kind (${isVm ? "VMs" : "containers"})`] : []),
      ...(isVm ? [
        `change the CPUs of each VM (${typeof e.cpu === "number" ? e.cpu : "automatic"})`,
        `change the disk of each VM (${e.disk ? `${diskShown(e.disk)}` : profileDisk(read.host.rootDisk)})`,
        `add or remove apt packages (${e.packages?.length ? e.packages.join(" ") : "none"})`,
      ] : []),
      "the CI command", ...(screensItem ? ["the screens"] : []), "contributor mode (the GitHub App)", "nothing",
    ];
    const i = await ctx.prompt.pick("What do you want to change?", items);
    if (i === null || i === items.length) break;
    if (i === items.length - 1) { await contributorJourney(ctx, host); continue; }
    if (screensItem && i === items.length - 2) {
      const next = await askScreens(ctx, host, p);
      if (next !== null && (await save(next))) p = next;
      continue;
    }
    if (i === items.length - (screensItem ? 3 : 2)) {
      const next = await askCi(ctx, host, p);
      if (next !== null && (await save(next))) p = next;
      continue;
    }
    if (kindItem && i === 8) {
      const was = p.executors.kind ?? "container";
      const executors = await askKind(ctx, p.executors, read.host.cpus, read.host.rootDisk);
      if (executors === null || executors === p.executors) continue;
      const next = { ...p, executors };
      if (await write(ctx, host, next)) {
        p = next;
        // Converge does not turn an executor into the other kind (spec 5.1): it refuses until they are removed.
        if (executors.kind !== was) {
          ctx.out(`The executors already made stay ${was === "vm" ? "VMs" : "containers"}: forge team converge refuses them until they are removed. ` +
            `Remove each with forge team remove <executor> (its workspace stays), then run forge team up --host ${host.name}.`);
        }
      }
      continue;
    }
    // A VM setting changed alone: the executors as they are, with this one field.
    if (isVm && i >= 9 && i <= 11) {
      const executors: Executors = i === 9 ? { ...e, cpu: await askCpus(ctx, read.host.cpus, e.cpu) }
        : i === 10 ? { ...e, disk: await askDisk(ctx, e.disk, read.host.rootDisk) }
        : { ...e, packages: await askPackages(ctx, e.packages ?? []) };
      if (JSON.stringify({ ...executors, cpu: executors.cpu ?? null }) === JSON.stringify({ ...e, cpu: e.cpu ?? null })) continue;
      const next = { ...p, executors };
      if (await save(next)) p = next;
      continue;
    }
    const names = Object.keys(p.repositories);
    const pickRepo = async () => {
      if (names.length === 1) return names[0];
      const j = await ctx.prompt.pick("Repository", names);
      return j === null ? null : names[j - 1];
    };
    if (i === 1) {
      const d = await askRepository(ctx, cwd, new Set(names), null);
      if (d === "stop" || d === null) continue;
      const next = { ...p, repositories: { ...p.repositories, [d.name]: d.repo } };
      if (await save(next, () => record(host, { [d.name]: d.clone }, undefined))) {
        p = settled(next);
        await recheck([d.name]);
      }
    } else if (i === 2) {
      ctx.err("A limit lowered under what a container uses now can kill a mission under way (the kernel's OOM killer), at the next converge.");
      const grow = host.kind === "lima"
        ? `${host.name} is a VM on this machine: it can grow. limactl stop ${host.name}, limactl edit --memory <GiB> --cpus <n> ${host.name}, ` +
          `limactl start ${host.name}, then change the size again.`
        : undefined;
      // The control's size as set (#333): the executors are sized beside it, and it is kept when they change.
      const control = bytesOf(p.control.memory) ?? CONTROL;
      const machine = { memoryBytes: read.host.memoryBytes, cpus: read.host.cpus, local: false, controlBytes: control };
      const which = await ctx.prompt.pick("Which size?", [
        `the executors (${p.executors.count} of ${p.executors.memory ?? "the profile's limit"})`,
        `the control container (${p.control.memory ?? "the profile's limit"})`,
      ]);
      if (which === null) continue;
      if (which === 1) {
        const line = await askSize(ctx, machine, read.host.reserveBytes, undefined, grow);
        if (line === null) continue;
        const next = { ...p, executors: { ...p.executors, count: line.executors, memory: memoryOf(line.executorBytes) }, control: { memory: memoryOf(line.controlBytes) } };
        if (await save(next)) p = next;
        continue;
      }
      const bytes = await askControl(ctx, machine, read.host.reserveBytes, p, grow);
      if (bytes === null) continue;
      const next = { ...p, control: { memory: memoryOf(bytes) } };
      if (await save(next)) p = next;
    } else if (i === 3) {
      const name = await pickRepo();
      if (name === null) continue;
      const how = await ctx.prompt.pick(`How does the host refresh ${name}?`, [
        "from this machine (forge sync, through your SSH agent)",
        "a deploy key the host uses by itself (read-only, created on the host)",
      ]);
      if (how === null) continue;
      // Une clé déjà là est gardée ; une autre est créée.
      const had = p.repositories[name].deployKey !== false;
      const deployKey = how === 1 ? false : had ? true : "create" as const;
      const next = { ...p, repositories: { ...p.repositories, [name]: { ...p.repositories[name], deployKey } } };
      if (await save(next)) {
        p = settled(next);
        await recheck([name]);
      }
    } else if (i === 4) {
      const name = await pickRepo();
      if (name === null) continue;
      const clone = await askClone(ctx, name, p.repositories[name].repo, cwd);
      if (clone !== null) record(host, { [name]: clone }, undefined);
    } else if (i === 5) {
      const clone = fresh.clones?.[Object.keys(p.repositories)[0]] ?? null;
      const briefs = await askBriefs(ctx, clone, cwd);
      if (briefs !== null) record(host, {}, briefs);
    } else if (i === 7) {
      // Ni jeton ni réglage ne s'appliquent avant le forge team up qui suit le guide.
      if ((await connectStudio(ctx, host, read.studio, names)) !== "unchanged") {
        const again = checkRead(host, (await hostLine(ctx, host, ["project-read"])).value);
        read = { ...read, studio: again.studio, kept: again.kept };
        needsUp = true;
      }
    } else {
      if (names.length === 1) { ctx.err("A project keeps at least one repository."); continue; }
      const name = await pickRepo();
      if (name === null) continue;
      if (!(await mayRemove(ctx, host, name))) continue;
      const rest = Object.fromEntries(Object.entries(p.repositories).filter(([n]) => n !== name));
      const next = { ...p, repositories: rest };
      if (await save(next)) {
        p = next;
        unread.delete(name);
        // Ce qui reste sur l'hôte (#235) : le converge ne s'en sert plus et ne le retire pas.
        ctx.out(`${name} leaves the project only: on ${host.name}, its two mirrors (the origin's and the agents') stay, and each container ` +
          `keeps its clone ${cloneDir(name)} and both mounts. The next converge neither uses nor removes them; ` +
          `a repository of that name added again finds them there.`);
      }
    }
  }
  if (unread.size > 0) {
    ctx.err(`${[...unread].join(", ")}: ${host.name} cannot read ${unread.size > 1 ? "them" : "it"} yet. Fix it, then run forge project --host ${host.name} again.`);
    return 1;
  }
  if (needsUp) await upNow(ctx, host, (q) => yes(ctx, q));
  return 0;
}

export async function cmdProject(ctx: Context, opts: ProjectOptions = {}): Promise<number> {
  const host = await selectHost(ctx, opts.host);
  // --json: the protocol's answer (project.read), as forge call prints it, without the keys' public halves.
  if (opts.json) {
    const a = await callHost(ctx, host, "project.read", {});
    ctx.out(answerLine(a));
    if (!a.ok) throw new Answered(exitOf(a));
    if (a.data.project !== null) remember(host, a.data.project as unknown as Project);
    return 0;
  }
  const { value } = await hostLine(ctx, host, ["project-read"]);
  const read = checkRead(host, value);
  if (read.project !== null) remember(host, read.project);
  const tty = opts.tty ?? process.stdin.isTTY === true;
  if (!tty) {
    ctx.err(`forge project asks its questions at a terminal: run it in one (forge project --json prints the project of ${host.name}).`);
    return 1;
  }
  const cwd = opts.cwd ?? process.cwd();
  return read.project === null ? firstRun(ctx, host, read, cwd, opts.size) : changeRun(ctx, host, read, cwd);
}
