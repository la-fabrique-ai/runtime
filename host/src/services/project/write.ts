// L'hôte rend et écrit la config de son projet pour forge project, le guide de
// la machine de dev (spec first-install, §6.3, étape 5). Une seule source de
// vérité, le fichier de config de l'hôte : le guide n'en lit que les clés qu'il
// sait changer, les autres (l'adaptateur, specDir, les plugins, env…) sont
// nommées comme gardées et restent telles quelles. L'écriture valide la config
// entière avant de remplacer l'ancienne, gardée en copie. Aucune réponse ne
// porte le chemin d'une clé.
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { dirname, join } from "node:path";
import { ForgeError, mustSucceed, type Context } from "../../../../shared/src/system/context.ts";
import { parseConfig } from "../config/config.ts";
import { checkDeployKey } from "./deploy-key.ts";
import { hostPath } from "../config/host-paths.ts";
import { ensureMirror, refreshMirror } from "../git/mirror.ts";
import { vmSupport } from "../incus/incus.ts";
import { repoOriginMirror } from "./project.ts";
import { checkedScreens, screensProblem, type ScreensSetting } from "../../../../shared/src/config/screens.ts";
import { DEFAULT_CI_TIMEOUT_SECONDS, isCiCommand, isCiTimeout, REPO_NAME, type CiSetting, type ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { isPushed } from "./pushed.ts";
import { knownBase, learnBase, repoBase } from "../git/repo-base.ts";
import { hostReserveBytes } from "./team-memory.ts";

// Ce que le guide lit et écrit. `deployKey` : vrai quand le dépôt en a une ;
// à l'écriture, vrai la garde, faux la retire, "create" la crée sur l'hôte.
// `contributor` : se lit seulement ; il ne s'écrit que par `forge team contributor` (après « prêt ? »).
// `ci` : la commande de CI du dépôt ; à l'écriture, absent la garde, null la retire (capacité `project.ci`).
export type GuideRepository = { repo: string; deployKey: boolean | "create"; base: string | null; contributor?: boolean; ci?: CiSetting | null; screens?: ScreensSetting | null };
// `screens` (T-232, capacité `project.screens`) : comme `ci`, absent le garde, null le retire.
// `kind`, `disk`, `packages` (#347) : à l'écriture, absents ils restent tels
// quels (un guide plus ancien) ; `kind: "container"` retire les deux autres.
export type GuideExecutors = { count: number; memory: string | null; cpu?: number | null; kind?: "container" | "vm"; disk?: string | null; packages?: string[] };
export type GuideProject = {
  repositories: Record<string, GuideRepository>;
  executors: GuideExecutors;
  control: { memory: string | null };
};
// `read` : les dépôts dont l'hôte a le miroir d'origine (il les a lus une
// fois) ; `publicKeys` : la moitié publique des clés de déploiement qu'il a
// créées, pour la montrer de nouveau tant que le dépôt ne se lit pas.
// `vm` : l'hôte peut lancer une VM (le pilote qemu d'Incus et /dev/kvm), sondé à chaque lecture.
export type ProjectRead = {
  version: 1; project: GuideProject | null; kept: string[]; vm: boolean;
  host: { memoryBytes: number; cpus: number; reserveBytes: number; rootDisk: string };
  bases: Record<string, string | null>;
  read: Record<string, boolean>; publicKeys: Record<string, string>;
  // Le pont du Studio, sans le chemin du jeton (forge connect studio).
  studio: { origin: string; backlog: string; epic: string; repository: string; organisation?: string } | null;
  // T-205.1 (capacité `project.settings`) : les réglages que la page Projet montre, nommés un à un. Jamais le chemin d'une clé ou d'un
  // jeton, ni la liste des exceptions de sortie (leur nombre). Hors du guide : `forge project` ne le renvoie pas à project-write.
  settings?: ProjectSettings;
};
export type ProjectSettings = {
  repositories: Record<string, { lfs: boolean; specDir: string | null }>;
  executors: { strict: boolean; egressExceptions: number };
  tickets: { connector: "markdown" | "studio" | "adapter"; prefix: string; gitIdentity: { name: string; email: string } | null };
  briefs: { dir: string; studio?: { folder: string; set: string } };
};

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);

// Les clés que le guide connaît, par niveau.
const KNOWN_REPO = ["repo", "deployKey", "base", "contributor", "ci", "screens"];
const KNOWN_EXECUTORS = ["count", "memory", "cpu", "kind", "disk", "packages"];
const KNOWN_CONTROL = ["memory"];
const KNOWN_TOP = ["repositories", "executors", "control"];

export function readRaw(path: string): { raw: Raw; text: string | null } {
  if (!existsSync(path)) return { raw: {}, text: null };
  const text = readFileSync(path, "utf8");
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (e) { throw new ForgeError(`${path}: invalid JSON: ${(e as Error).message}`); }
  if (!isObject(raw)) throw new ForgeError(`${path}: not a JSON object`);
  return { raw, text };
}

// Les clés du projet que le guide ne connaît pas, en chemins pointés.
function keptKeys(project: Raw): string[] {
  const kept: string[] = [];
  const under = (prefix: string, obj: unknown, known: string[]) => {
    if (!isObject(obj)) return;
    for (const k of Object.keys(obj)) if (!known.includes(k)) kept.push(`${prefix}.${k}`);
  };
  if (isObject(project.repositories)) {
    for (const [name, r] of Object.entries(project.repositories)) under(`repositories.${name}`, r, KNOWN_REPO);
  }
  under("executors", project.executors, KNOWN_EXECUTORS);
  under("control", project.control, KNOWN_CONTROL);
  for (const [k, v] of Object.entries(project)) {
    if (KNOWN_TOP.includes(k)) continue;
    if (isObject(v) && Object.keys(v).length) for (const sub of Object.keys(v)) kept.push(`${k}.${sub}`);
    else kept.push(k);
  }
  return kept;
}

export async function readProject(ctx: Context, path: string, opts: { kvm?: string } = {}): Promise<ProjectRead> {
  const cfg = parseConfig(path, readRaw(path).raw);
  const host = { memoryBytes: totalmem(), cpus: cpus().length, reserveBytes: await hostReserveBytes(ctx), rootDisk: cfg.limits.rootDisk };
  const vm = (await vmSupport(ctx, opts.kvm === undefined ? {} : { kvm: opts.kvm })).ok;
  const p = cfg.project;
  if (p === null) return { version: 1, project: null, kept: [], vm, host, bases: {}, read: {}, publicKeys: {}, studio: null };
  const project: GuideProject = {
    repositories: Object.fromEntries(Object.entries(p.repositories).map(([name, r]) =>
      [name, { repo: r.repo, deployKey: r.deployKey !== null, base: r.base, contributor: r.contributor, ...(r.ci && { ci: r.ci }), ...(r.screens && { screens: r.screens }) }])),
    executors: { count: p.executors.count, memory: p.executors.memory, cpu: p.executors.cpu, kind: p.executors.kind, disk: p.executors.disk, packages: p.executors.packages },
    control: { memory: p.control.memory },
  };
  const bases = Object.fromEntries(Object.keys(p.repositories).map((name) => [name, repoBase(p, name)]));
  const read = Object.fromEntries(Object.keys(p.repositories).map((name) => [name, existsSync(repoOriginMirror(name))]));
  const publicKeys: Record<string, string> = {};
  for (const [name, r] of Object.entries(p.repositories)) {
    const created = deployKeyPath(path, name);
    if (r.deployKey !== null && hostPath(r.deployKey) === created && existsSync(`${created}.pub`)) {
      publicKeys[name] = readFileSync(`${created}.pub`, "utf8").trim();
    }
  }
  const s = p.tickets.studio;
  const studio = s === undefined ? null : { origin: s.origin, backlog: s.backlog, epic: s.epic, repository: s.repository,
    ...(s.organisation !== undefined && { organisation: s.organisation }) };
  const settings: ProjectSettings = {
    repositories: Object.fromEntries(Object.entries(p.repositories).map(([name, r]) => [name, { lfs: r.lfs, specDir: r.specDir }])),
    executors: { strict: p.executors.strict, egressExceptions: p.egress?.allowlist.length ?? 0 },
    tickets: { connector: p.tickets.adapter ? "adapter" : p.tickets.studio ? "studio" : "markdown", prefix: p.tickets.prefix,
      gitIdentity: p.gitIdentity === null ? null : { name: p.gitIdentity.name, email: p.gitIdentity.email } },
    briefs: { dir: p.briefs.dir, ...(p.briefs.studio && { studio: { folder: p.briefs.studio.folder, set: p.briefs.studio.set } }) },
  };
  return { version: 1, project, kept: keptKeys(readRaw(path).raw.project as Raw), vm, host, bases, read, publicKeys, studio, settings };
}

// La forme reçue, vérifiée avant toute fusion : rien d'autre n'entre.
function parseIncoming(text: string): GuideProject {
  let v: unknown;
  try { v = JSON.parse(text); } catch { throw new ForgeError("forge team project-write reads a project as JSON on stdin"); }
  const bad = (what: string) => new ForgeError(`forge team project-write: ${what}`);
  if (!isObject(v) || !isObject(v.repositories) || !isObject(v.executors)) throw bad("a project with repositories and executors is expected");
  const repositories: Record<string, GuideRepository> = {};
  for (const [name, r] of Object.entries(v.repositories)) {
    if (!isObject(r) || typeof r.repo !== "string") throw bad(`repositories.${name} needs a repo`);
    const dk = r.deployKey ?? false;
    if (dk !== true && dk !== false && dk !== "create") throw bad(`repositories.${name}.deployKey is true, false or "create"`);
    const base = r.base ?? null;
    if (base !== null && typeof base !== "string") throw bad(`repositories.${name}.base is null or a branch`);
    const entry: GuideRepository = { repo: r.repo, deployKey: dk, base };
    if (r.ci !== undefined && r.ci !== null) {
      const c = r.ci;
      if (!isObject(c) || !isCiCommand(c.command) || !isCiTimeout(c.timeoutSeconds ?? DEFAULT_CI_TIMEOUT_SECONDS)) {
        throw bad(`repositories.${name}.ci is null or a command and a number of seconds`);
      }
      entry.ci = { command: c.command, timeoutSeconds: (c.timeoutSeconds as number | undefined) ?? DEFAULT_CI_TIMEOUT_SECONDS };
    } else if (r.ci === null) entry.ci = null;
    // Le réglage d'écrans est validé en entier : refusé avec sa faute, jamais lu à moitié.
    if (r.screens !== undefined && r.screens !== null) {
      const problem = screensProblem(r.screens);
      if (problem !== null) throw bad(`repositories.${name}.screens is null or ${problem}`);
      entry.screens = checkedScreens(r.screens);
    } else if (r.screens === null) entry.screens = null;
    repositories[name] = entry;
  }
  const memory = (x: unknown, at: string) => {
    if (x === undefined || x === null) return null;
    if (typeof x !== "string") throw bad(`${at} is null or a size`);
    return x;
  };
  const control = isObject(v.control) ? v.control : {};
  const executors: GuideExecutors = { count: v.executors.count as number, memory: memory(v.executors.memory, "executors.memory") };
  // Le reste se valide avec la config entière (parseConfig) : ici, seulement la forme.
  const e = v.executors;
  if (e.kind !== undefined) {
    if (e.kind !== "container" && e.kind !== "vm") throw bad('executors.kind is "container" or "vm"');
    executors.kind = e.kind;
  }
  if (e.cpu !== undefined && e.cpu !== null) {
    if (typeof e.cpu !== "number" || !Number.isInteger(e.cpu) || e.cpu < 1) throw bad("executors.cpu is null or a positive integer");
  }
  if (e.cpu !== undefined) executors.cpu = e.cpu as number | null;
  if (e.disk !== undefined) executors.disk = memory(e.disk, "executors.disk");
  if (e.packages !== undefined) {
    if (!Array.isArray(e.packages) || !e.packages.every((n) => typeof n === "string")) throw bad("executors.packages is a list of package names");
    executors.packages = e.packages as string[];
  }
  return {
    repositories,
    executors,
    control: { memory: memory(control.memory, "control.memory") },
  };
}

// La clé de déploiement d'un dépôt, dans le dossier de config de forge.
const deployKeyPath = (path: string, name: string) => join(dirname(path), "deploy-keys", name);

export async function writeProject(ctx: Context, path: string, text: string): Promise<{ publicKeys: Record<string, string> }> {
  const incoming = parseIncoming(text);
  const { raw, text: oldText } = readRaw(path);
  const oldProject = isObject(raw.project) ? raw.project : {};
  const oldRepos = isObject(oldProject.repositories) ? oldProject.repositories : {};

  // La fusion : les clés connues du guide, le reste tel quel.
  const repositories: Raw = {};
  const create: string[] = [];
  for (const [name, r] of Object.entries(incoming.repositories)) {
    const old = isObject(oldRepos[name]) ? oldRepos[name] as Raw : {};
    const entry: Raw = { ...old, repo: r.repo };
    // Un autre dépôt GitHub n'hérite pas du mode contributeur : « prêt ? » ne l'a pas vu.
    // Idem pour une autre base : « prêt ? » a lu la branche où le travail finissait, pas celle-là.
    if (old.repo !== r.repo || (old.base ?? null) !== r.base) delete entry.contributor;
    if (r.base === null) delete entry.base; else entry.base = r.base;
    if (r.ci === null) delete entry.ci; else if (r.ci !== undefined) entry.ci = r.ci;
    if (r.screens === null) delete entry.screens; else if (r.screens !== undefined) entry.screens = r.screens;
    if (r.deployKey === false) delete entry.deployKey;
    else if (r.deployKey === true) {
      if (typeof old.deployKey !== "string") throw new ForgeError(`${name} has no deploy key to keep: say "create" to make one on the host`);
    } else {
      // Un nom que la config refuserait n'entre jamais dans un chemin.
      if (!REPO_NAME.test(name)) throw new ForgeError(`project.repositories: ${JSON.stringify(name)} is not a repository name such as web or api-2`);
      entry.deployKey = deployKeyPath(path, name);
      create.push(name);
    }
    repositories[name] = entry;
  }
  const project: Raw = { ...oldProject, repositories };
  const executors: Raw = { ...(isObject(oldProject.executors) ? oldProject.executors : {}), count: incoming.executors.count };
  if (incoming.executors.memory === null) delete executors.memory; else executors.memory = incoming.executors.memory;
  const { kind, cpu, disk, packages } = incoming.executors;
  if (kind === "container") { delete executors.kind; delete executors.disk; delete executors.packages; }
  else if (kind === "vm") executors.kind = "vm";
  // cpu : null le retire, absent le garde (un container peut en porter un).
  if (cpu === null) delete executors.cpu; else if (cpu !== undefined) executors.cpu = cpu;
  if (kind !== "container") {
    if (disk === null) delete executors.disk; else if (disk !== undefined) executors.disk = disk;
    if (packages !== undefined) { if (packages.length === 0) delete executors.packages; else executors.packages = packages; }
  }
  project.executors = executors;
  const control: Raw = { ...(isObject(oldProject.control) ? oldProject.control : {}) };
  if (incoming.control.memory === null) delete control.memory; else control.memory = incoming.control.memory;
  if (Object.keys(control).length) project.control = control; else delete project.control;
  const merged = { ...raw, project };

  // La config entière, validée comme forge la lira, avant de rien créer.
  const cfg = parseConfig(path, merged);
  // Incus refuse de démarrer une VM qui a plus de CPU que son hôte ; le total
  // (count × cpu) peut le dépasser : les VM se partagent des CPU.
  const hostCpus = cpus().length;
  if (cfg.project?.executors.kind === "vm" && (cfg.project.executors.cpu ?? 0) > hostCpus) {
    throw new ForgeError(`project.executors.cpu is ${cfg.project.executors.cpu}: this host has ${hostCpus} CPUs, a VM cannot have more`);
  }

  // Les clés à créer, puis chaque clé vérifiée : un fichier de l'utilisateur forge, mode 600.
  const publicKeys: Record<string, string> = {};
  for (const name of create) {
    const key = deployKeyPath(path, name);
    if (!existsSync(key)) {
      mkdirSync(dirname(key), { recursive: true, mode: 0o700 });
      await mustSucceed(`create the deploy key of ${name}`,
        ctx.exec(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", `forge-deploy-${name}`, "-f", key]));
    }
    publicKeys[name] = readFileSync(`${key}.pub`, "utf8").trim();
  }
  for (const [name, r] of Object.entries(cfg.project!.repositories)) if (r.deployKey !== null) checkKeyOf(name, r.deployKey);

  replaceConfig(path, merged, oldText);
  return { publicKeys };
}

// Fichier temporaire puis rename ; l'ancien gardé à côté, en config.json.before.
export function replaceConfig(path: string, merged: Raw, oldText: string | null): void {
  mkdirSync(dirname(path), { recursive: true });
  const mode = oldText === null ? 0o600 : statSync(path).mode & 0o777;
  const tmp = `${path}.forge-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(merged, null, 2)}\n`, { mode });
  if (oldText !== null) copyFileSync(path, `${path}.before`);
  renameSync(tmp, path);
}

// La clé d'un dépôt vérifiée ; le refus la nomme par son dépôt, jamais par
// son chemin, que le guide montrerait sur la machine de l'humain.
function checkKeyOf(name: string, path: string): void {
  try {
    checkDeployKey(hostPath(path));
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    const full = hostPath(path);
    throw new ForgeError(`the deploy key of ${name} ${e.message.replace(`the deploy key ${full} `, "")}`);
  }
}

// L'hôte lit-il le dépôt, avec ce que dit la config (sa clé de déploiement, ou
// l'agent transmis) ? Le miroir d'origine est créé ou rafraîchi, la base lue.
type Check = { readable: boolean; base: string | null; error: string | null };

// Chaque nom est vérifié avant tout fetch ; puis chaque dépôt, dans l'ordre.
export async function checkRepositories(ctx: Context, path: string, names: string[]): Promise<Record<string, Check>> {
  const p = parseConfig(path, readRaw(path).raw).project;
  for (const name of names) {
    if (p === null || !Object.hasOwn(p.repositories, name)) {
      throw new ForgeError(`${printableText(name)} is not a repository of the project: write it first (forge team project-write)`);
    }
  }
  const out: Record<string, Check> = {};
  for (const name of names) out[name] = await checkRepository(ctx, p!, name);
  return out;
}

async function checkRepository(ctx: Context, p: ProjectConfig, name: string): Promise<Check> {
  const { repo, deployKey } = p.repositories[name];
  const key = deployKey === null ? undefined : hostPath(deployKey);
  const mirror = repoOriginMirror(name);
  try {
    if (deployKey !== null) checkKeyOf(name, deployKey);
    // Niveau 2 : la machine de l'humain pousse ce miroir, l'hôte ne le lit pas.
    if (isPushed(p, name)) {
      if (!existsSync(mirror)) throw new ForgeError(`${name} is pushed by your machine and has no mirror yet`);
      return { readable: true, base: await knownBase(ctx, p, name, mirror), error: null };
    }
    // Sans l'indice de forge team up : forge project dit lui-même quoi vérifier.
    if ((await ensureMirror(ctx, mirror, repo, undefined, key, false)) === "kept") {
      const r = await refreshMirror(ctx, mirror, repo, undefined, key);
      if (r.code !== 0) throw new ForgeError(r.stderr.trim() || `git fetch exited with ${r.code}`);
    }
    return { readable: true, base: await learnBase(ctx, p, name, repo, mirror, { key }), error: null };
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    return { readable: false, base: null, error: e.message };
  }
}
