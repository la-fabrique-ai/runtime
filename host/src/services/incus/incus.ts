// Couche transport : parle à Incus, ne sait rien de forge. Tout ce qui est
// spécifique au domaine vit dans containers.ts / worktrees.ts.
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { answerText, ForgeError, type Context, type ExecResult } from "../../../../shared/src/system/context.ts";

export type Instance = {
  name: string;
  status: string;
  type: "container" | "virtual-machine";
  config: Record<string, string>;
  // La config avec celle des profils dessous (`expanded_config`) : la limite que l'instance a vraiment.
  // Absente des JSON minimaux : la config locale la remplace alors.
  expandedConfig: Record<string, string>;
  // Les devices locaux de l'instance, sans ceux de ses profils.
  devices: Record<string, Record<string, string>>;
  expandedDevices: Record<string, Record<string, string>>;
  ipv4: string[];
};

export const DEFAULT_PROJECT = "agent-forge";

// Instances, profils et images de forge vivent dans un projet Incus à part :
// forge ne voit ni ne touche rien d'autre sur l'Incus de l'hôte.
// FORGE_INCUS_PROJECT pointe le CLI vers un projet jetable : il sert aux
// tests et n'est délibérément pas documenté pour les utilisateurs.
export function forgeProject(): string {
  return process.env.FORGE_INCUS_PROJECT || DEFAULT_PROJECT;
}

// Préfixe de tout appel qui touche un objet du projet.
export function incus(...args: string[]): string[] {
  return ["incus", "--project", forgeProject(), ...args];
}

// Every call that runs or reads in an instance is bounded, in time and in the
// size of its answer (#347, spec 5.7): in a VM, the agent owns the program that
// answers the host, which may never answer or answer without end.
export const INSTANCE_CALL_MS = 60_000;
export const INSTANCE_OUTPUT_MAX = 4 * 1024 * 1024;
// A clone, a package install: work that takes longer than a call, never unbounded.
export const INSTANCE_LONG_MS = 30 * 60_000;
// systemctl stop and restart: systemd gives a service 90 s to stop (DefaultTimeoutStopSec).
export const SERVICE_STOP_MS = 120_000;

// `timeoutMs`: a bound the caller chose (longer or shorter). With it, a timeout
// or an answer past the size bound comes back in the result (`timedOut`,
// `tooLarge`, a non-zero code), for the caller to decide, as before: a status
// probe reads that one executor "unreadable", never a refusal of the whole team;
// mustSucceed names it. Without it, the call gets INSTANCE_CALL_MS and either is
// a refusal: a probe's code 124 or 125 must never read as "absent".
export type InstanceCallOptions = { timeoutMs?: number; input?: string; inputFile?: string };

// The words that name a call in a refusal: the command after `--`, a script
// reduced to its first words, never its content (a node -e program, a shell line).
function callName(args: string[]): string {
  const sep = args.indexOf("--");
  const words = sep >= 0 ? args.slice(sep + 1) : args.slice(0, 2);
  return words.slice(0, 4).map((w) => (w.length > 40 || w.includes("\n") ? "…" : w)).join(" ");
}

// `args`: what follows `incus --project <p>`, `exec <name> …` or `file … <name>/…`.
export async function instanceCall(ctx: Context, name: string, args: string[], opts: InstanceCallOptions = {}): Promise<ExecResult> {
  const r = await ctx.exec(incus(...args), {
    ...(opts.input === undefined ? {} : { input: opts.input }),
    ...(opts.inputFile === undefined ? {} : { inputFile: opts.inputFile }),
    timeoutMs: opts.timeoutMs ?? INSTANCE_CALL_MS,
    maxOutputBytes: INSTANCE_OUTPUT_MAX,
  });
  if (r.tooLarge && opts.timeoutMs === undefined) {
    throw new ForgeError(`${name}: ${callName(args)} answered more than ${INSTANCE_OUTPUT_MAX / 1024 / 1024} MiB (larger than the bound): stopped`);
  }
  if (r.timedOut && opts.timeoutMs === undefined) {
    throw new ForgeError(`${name}: ${callName(args)} timed out after ${INSTANCE_CALL_MS / 1000} s`);
  }
  return r;
}

// `incus list -f json` est analysé par JSON.parse : le CLI n'a pas besoin de
// jq sur l'hôte. Une sonde : [] en cas d'échec.
export async function listInstances(ctx: Context, opts: { timeoutMs?: number } = {}): Promise<Instance[]> {
  return (await readInstances(ctx, opts)) ?? [];
}

// Les instances, ou un refus : une liste en échec, hors délai ou illisible ne
// se lit jamais comme « aucune instance » (#190, point 4). Pour ce qui décide
// d'une mission : qui est libre, qui tient quoi.
export async function listInstancesOrFail(ctx: Context, opts: { timeoutMs?: number } = {}): Promise<Instance[]> {
  const found = await readInstances(ctx, opts);
  if (found === null) throw new ForgeError("incus list failed or answered something unreadable: try again in a moment");
  return found;
}

async function readInstances(ctx: Context, opts: { timeoutMs?: number }): Promise<Instance[] | null> {
  const argv = incus("list", "-f", "json");
  const r = opts.timeoutMs === undefined ? await ctx.exec(argv) : await ctx.exec(argv, { timeoutMs: opts.timeoutMs });
  if (r.timedOut || r.code !== 0) return null;
  try {
    const parsed: unknown = JSON.parse(r.stdout);
    if (!Array.isArray(parsed)) return null;
    type Raw = {
      name: string; status: string; type?: string; config?: Record<string, string>;
      expanded_config?: Record<string, string>;
      devices?: Record<string, Record<string, string>>;
      expanded_devices?: Record<string, Record<string, string>>;
      state?: { network?: { eth0?: { addresses?: { family?: string; address?: string }[] } } };
    };
    return parsed
      .filter((i): i is Raw =>
        typeof i === "object" && i !== null &&
        typeof (i as Raw).name === "string" &&
        typeof (i as Raw).status === "string")
      .map((i) => ({
        name: i.name,
        status: i.status,
        type: i.type === "virtual-machine" ? "virtual-machine" as const : "container" as const,
        config: i.config ?? {},
        expandedConfig: i.expanded_config ?? i.config ?? {},
        devices: i.devices ?? {},
        expandedDevices: i.expanded_devices ?? {},
        // Les JSON minimaux (tests) n'ont ni state ni adresses. Les adresses
        // d'une VM, Incus les tient de l'agent qui tourne dedans, où l'agent de
        // forge est root : aucune n'est crue (le proxy, le journal de sortie).
        ipv4: (i.type === "virtual-machine" ? [] : i.state?.network?.eth0?.addresses ?? [])
          .filter((a) => a.family === "inet" && typeof a.address === "string")
          .map((a) => a.address as string),
      }));
  } catch {
    return null;
  }
}

export type Lease = { hostname: string; address: string };

// Sonde : les baux DHCP d'un réseau, ceux des instances arrêtées compris
// (`incus list` ne leur montre plus d'adresse). Le bridge vit dans `default`,
// atteint par --project comme les autres commandes réseau. Le hostname d'un
// bail dynamique est celui que le client a envoyé. Un échec vaut « aucun bail ».
export async function listLeases(ctx: Context, network: string): Promise<Lease[]> {
  const r = await ctx.exec(incus("network", "list-leases", network, "-f", "json"));
  if (r.code !== 0) return [];
  try {
    const parsed: unknown = JSON.parse(r.stdout);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((l): l is Lease =>
        typeof l === "object" && l !== null &&
        typeof (l as Lease).hostname === "string" && typeof (l as Lease).address === "string")
      .map((l) => ({ hostname: l.hostname, address: l.address }));
  } catch {
    return [];
  }
}

export async function instanceStatus(ctx: Context, name: string): Promise<string | null> {
  const found = (await listInstances(ctx)).find((i) => i.name === name);
  return found ? found.status : null;
}

export async function instanceExists(ctx: Context, name: string): Promise<boolean> {
  return (await ctx.exec(incus("info", name))).code === 0;
}

// `timeoutMs` : un appel de l'API, dans sa file ; dépassé, c'est un refus qui
// nomme l'étape plutôt qu'une valeur vide.
export async function configGet(ctx: Context, name: string, key: string, opts: { timeoutMs?: number } = {}): Promise<string> {
  const argv = incus("config", "get", name, key);
  const r = opts.timeoutMs === undefined ? await ctx.exec(argv) : await ctx.exec(argv, { timeoutMs: opts.timeoutMs });
  if (r.timedOut) throw new ForgeError(`incus config get ${key} of ${name} timed out after ${(opts.timeoutMs ?? 0) / 1000} s`);
  return r.code === 0 ? r.stdout.trim() : "";
}

// Comme configGet, mais un échec est un refus, jamais une valeur vide : une
// clé de mission illisible ne se lit pas « aucune mission » (#190, point 4).
export async function configRead(ctx: Context, name: string, key: string, opts: { timeoutMs?: number } = {}): Promise<string> {
  const argv = incus("config", "get", name, key);
  const r = opts.timeoutMs === undefined ? await ctx.exec(argv) : await ctx.exec(argv, { timeoutMs: opts.timeoutMs });
  if (r.timedOut) throw new ForgeError(`incus config get ${key} of ${name} timed out after ${(opts.timeoutMs ?? 0) / 1000} s`);
  if (r.code !== 0) throw new ForgeError(`incus config get ${key} of ${name} failed: ${r.stderr.trim() || `exit code ${r.code}`}`);
  return r.stdout.trim();
}

// Sonde : les noms des devices de l'instance, [] en cas d'échec.
export async function deviceNames(ctx: Context, name: string): Promise<string[]> {
  const r = await ctx.exec(incus("config", "device", "list", name));
  if (r.code !== 0) return [];
  return r.stdout.split("\n").map((l) => l.trim()).filter((l) => l !== "");
}

// Les mutateurs ci-dessous rendent leur ExecResult au lieu de le jeter :
// c'est l'appelant qui décide (via mustSucceed) d'échouer bruyamment. Renvoyer
// void revenait à avaler le code de sortie ET le stderr capturé.
// `timeoutMs` (facultatif, ici et pour startInstance, configUnset, writeForgeFile) :
// un appel fait dans la file d'`exclusive()` de l'API, qu'un incus muet ne doit
// pas bloquer ; le résultat porte alors `timedOut`, que l'appelant tranche.
const withTimeout = (opts: { timeoutMs?: number }) => (opts.timeoutMs === undefined ? undefined : { timeoutMs: opts.timeoutMs });

export function configSet(ctx: Context, name: string, key: string, value: string, opts: { timeoutMs?: number } = {}): Promise<ExecResult> {
  // Le client incus lit la valeur sur stdin quand elle vaut `-` (aussi dans
  // `clé=-`) : stdin vide, valeur vide, clé retirée.
  if (value === "-") throw new Error(`incus config set ${key}: a value of "-" is read from stdin`);
  const o = withTimeout(opts);
  const argv = incus("config", "set", name, `${key}=${value}`);
  return o ? ctx.exec(argv, o) : ctx.exec(argv);
}

export async function imageProperty(ctx: Context, alias: string, key: string): Promise<string> {
  const r = await ctx.exec(incus("image", "get-property", alias, key));
  return r.code === 0 ? r.stdout.trim() : "";
}

// Le script est un seul élément d'argv : aucun shell hôte ne le réinterprète
// avant `su`. La validation des noms interpolés dedans reste indispensable
// (validate.ts).
export function execAsAgent(ctx: Context, name: string, script: string, opts: { timeoutMs?: number } = {}): Promise<ExecResult> {
  return instanceCall(ctx, name, ["exec", name, "--", "su", "-", "aiuser", "-c", script], opts);
}

export function startInstance(ctx: Context, name: string, opts: { timeoutMs?: number } = {}): Promise<ExecResult> {
  const o = withTimeout(opts);
  return o ? ctx.exec(incus("start", name), o) : ctx.exec(incus("start", name));
}

export function stopInstance(ctx: Context, name: string): Promise<ExecResult> {
  return ctx.exec(incus("stop", name));
}

export function deleteInstance(ctx: Context, name: string): Promise<ExecResult> {
  return ctx.exec(incus("delete", name, "--force"));
}

export type ServerInfo = { environment?: { firewall?: string; server_version?: string; driver?: string } };

// `incus query /1.0` rend les infos du serveur en JSON — les mêmes que
// `incus info`, sans parseur YAML. Niveau hôte : pas de --project.
export async function serverInfo(ctx: Context): Promise<{ ok: true; info: ServerInfo } | { ok: false; error: string }> {
  const r = await ctx.exec(["incus", "query", "/1.0"]);
  if (r.code !== 0) return { ok: false, error: r.stderr.trim() || `exit code ${r.code}` };
  try {
    return { ok: true, info: JSON.parse(r.stdout) as ServerInfo };
  } catch {
    return { ok: false, error: "unreadable answer to incus query /1.0" };
  }
}

// Ce qu'il faut à l'hôte pour lancer une VM (#347) : le pilote qemu d'Incus (le paquet incus complet, pas
// incus-base) et /dev/kvm. `reason` dit ce qui manque et comment l'ajouter. `kvm` : le chemin, que les tests fixent.
const VM_FIX = "set incus_vm_support: true in the host's inventory, then run forge install --host <host> again";
// Same wording as the incus role's check (host/ansible/roles/incus/tasks/main.yml).
const KVM_FIX = "this host has no hardware virtualisation; on a cloud VM, use an instance type with nested virtualisation, enabled when the instance is created";
export async function vmSupport(ctx: Context, opts: { kvm?: string } = {}): Promise<{ ok: true } | { ok: false; reason: string }> {
  const server = await serverInfo(ctx);
  if (!server.ok) return { ok: false, reason: `cannot read Incus's drivers (${server.error})` };
  // /dev/kvm first: without it Incus does not load the qemu driver, even with the full package, so the
  // missing driver would only hide the real cause (and point at a fix that is already applied).
  const kvm = opts.kvm ?? "/dev/kvm";
  if (!existsSync(kvm)) return { ok: false, reason: `${kvm} does not exist: ${KVM_FIX}` };
  const drivers = (server.info.environment?.driver ?? "").split("|").map((d) => d.trim());
  if (!drivers.includes("qemu")) {
    return { ok: false, reason: `this host's Incus has no qemu driver (incus-base, without QEMU): ${VM_FIX}` };
  }
  return { ok: true };
}

// Sonde : les pools sont globaux, pas de --project.
export async function storagePoolExists(ctx: Context, name: string): Promise<boolean> {
  const r = await ctx.exec(["incus", "storage", "list", "-f", "json"]);
  if (r.code !== 0) return false;
  try {
    const pools: unknown = JSON.parse(r.stdout);
    return Array.isArray(pools) && pools.some((p) => (p as { name?: unknown })?.name === name);
  } catch {
    return false;
  }
}

// Les objets que `forge setup` possède. Les réseaux et les ACL passent aussi
// par --project : avec features.networks=false, Incus les résout dans
// `default`, et un utilisateur restreint (B) ne peut pas forcément nommer ce
// projet-là. Les projets, eux, sont globaux.
export type ObjectKind = "project" | "network" | "network acl" | "profile";

export type IncusObject = {
  name: string;
  description?: string;
  config?: Record<string, string>;
  devices?: Record<string, Record<string, string>>;
  ingress?: Record<string, string>[];
  egress?: Record<string, string>[];
};

function objectArgv(kind: ObjectKind, ...args: string[]): string[] {
  const words = kind.split(" ");
  return kind === "project" ? ["incus", ...words, ...args] : incus(...words, ...args);
}

// Sonde : une liste en échec ou illisible vaut « aucun objet ». La création
// qui suit échoue alors avec le message d'Incus, remonté par mustSucceed.
export async function listObjects(ctx: Context, kind: ObjectKind): Promise<IncusObject[]> {
  const r = await ctx.exec(objectArgv(kind, "list", "-f", "json"));
  if (r.code !== 0) return [];
  try {
    const parsed: unknown = JSON.parse(r.stdout);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((o): o is IncusObject =>
      typeof o === "object" && o !== null && typeof (o as IncusObject).name === "string");
  } catch {
    return [];
  }
}

// L'objet entier passe sur stdin, en JSON (YAML 1.2 en est un sur-ensemble).
// Jamais via ctx.attach : `create`/`edit` lisent stdin dès qu'il n'est pas un
// terminal, et un stdin vide remplacerait l'objet par un objet vide.
export function createObject(ctx: Context, kind: ObjectKind, name: string, body: object): Promise<ExecResult> {
  return ctx.exec(objectArgv(kind, "create", name), { input: JSON.stringify(body) });
}

export function editObject(ctx: Context, kind: ObjectKind, name: string, body: object): Promise<ExecResult> {
  return ctx.exec(objectArgv(kind, "edit", name), { input: JSON.stringify(body) });
}

// Attend que systemd ait fini de démarrer l'instance. `degraded` compte pour
// prêt : une unité en échec (souvent liée au matériel dans un container) ne
// doit pas bloquer forge. Partagé par le build d'image et le provisioning.
// Juste après `launch`, systemctl ne répond rien (le bus n'est pas encore là)
// ou répond `offline` (systemd n'est pas encore PID 1) avant de donner un vrai
// état : on réessaie tant que l'état est vide ou `offline`. Tout autre état
// (maintenance, stopping...) échoue aussitôt.
export async function waitReady(
  ctx: Context, name: string, opts: { attempts?: number; delayMs?: number } = {},
): Promise<void> {
  const attempts = opts.attempts ?? 60;
  const delayMs = opts.delayMs ?? 1000;
  for (let i = 1; ; i++) {
    // Each attempt is bounded; one that times out counts as "not yet" (no state).
    const r = await instanceCall(ctx, name, ["exec", name, "--", "systemctl", "is-system-running", "--wait"], { timeoutMs: INSTANCE_CALL_MS });
    const state = r.stdout.trim();
    if (state === "running" || state === "degraded") return;
    if ((state !== "" && state !== "offline") || i >= attempts) {
      throw new ForgeError(
        `${name} did not finish booting (systemd state: ${answerText(state) || "unknown"}): ${answerText(r.stderr) || `exit code ${r.code}`}`);
    }
    // L'horloge du contexte (les tests la rendent immédiate), sinon un vrai délai.
    await (ctx.sleep ? ctx.sleep(delayMs) : new Promise<void>((res) => setTimeout(res, delayMs)));
  }
}

// L'agent d'Incus dans une VM : tant qu'il ne répond pas, aucun `exec` ne
// passe. Chaque essai a son délai ; à `timeoutMs`, un refus qui dit que la VM
// démarre encore. `delayMs` : l'écart entre deux essais (les tests le fixent).
export async function waitAgent(ctx: Context, name: string, opts: { timeoutMs: number; delayMs?: number }): Promise<void> {
  const until = Date.now() + opts.timeoutMs;
  for (;;) {
    const left = until - Date.now();
    const r = await instanceCall(ctx, name, ["exec", name, "--", "true"], { timeoutMs: Math.max(1000, Math.min(left, INSTANCE_CALL_MS)) });
    if (r.code === 0) return;
    if (Date.now() + (opts.delayMs ?? 2000) >= until) {
      throw new ForgeError(`${name} is still starting: its VM agent did not answer within ${Math.round(opts.timeoutMs / 1000)} s`);
    }
    await new Promise((res) => setTimeout(res, opts.delayMs ?? 2000));
  }
}

// Sonde : l'empreinte de l'image qui porte l'alias, ou null.
export async function imageFingerprint(ctx: Context, alias: string): Promise<string | null> {
  const r = await ctx.exec(incus("image", "list", "-f", "json"));
  if (r.code !== 0) return null;
  try {
    const images = JSON.parse(r.stdout) as { fingerprint?: string; aliases?: { name?: string }[] }[];
    return images.find((i) => i.aliases?.some((a) => a.name === alias))?.fingerprint ?? null;
  } catch {
    return null;
  }
}

// La règle des écritures de l'hôte dans une instance (T-114) : jamais en root dans un chemin
// qu'un utilisateur de l'instance peut changer, à quelque niveau que ce soit (`incus file push`
// s'exécute en root, suit un lien symbolique posé par cet utilisateur et donne à la cible le
// propriétaire demandé). Deux portes, et aucune autre :
//   - writeForUser : un fichier de l'utilisateur, écrit PAR lui ;
//   - writeForgeFile : un fichier de forge, en root, sous un parent à root, hors du dossier d'un
//     utilisateur (une destination dessous est refusée).
// Les lectures suivent : pullAsUser pour un fichier d'un utilisateur, pullForgeText pour un fichier de forge.
export type InstanceUser = { uid: number; gid: number; home: string };
export const AIUSER: InstanceUser = { uid: 1001, gid: 1001, home: "/home/aiuser" };
// L'utilisateur de l'orchestrateur dans son conteneur (provision.ts : ORCH_USER, ORCH_HOME).
export const ORCH_ACCOUNT: InstanceUser = { uid: 1002, gid: 1002, home: "/var/lib/forge-orch" };

// Un fichier de forge n'est écrit que sous un de ces dossiers, que l'image ou l'hôte (en root) possède et
// qu'aucun utilisateur de l'instance ne change : une liste d'autorisés, pas d'interdits (une maison,
// /tmp, /workspace, /run… n'y sont pas, ni /var/lib/forge-orch, qui n'est pas sous /var/lib/forge).
const FORGE_DIRS = ["/etc", "/usr", "/opt", "/var/lib/forge"];

function assertAbsolute(path: string): void {
  if (!path.startsWith("/") || path.includes("\0") || posix.normalize(path) !== path) {
    throw new ForgeError(`${path}: not an absolute, normalized path`);
  }
}

// Un fichier de forge n'a pas le droit d'être dans un dossier que l'agent change : un lien à un niveau du chemin
// ferait écrire (ou lire) en root n'importe où.
function assertForgePath(path: string): void {
  assertAbsolute(path);
  if (!FORGE_DIRS.some((d) => path.startsWith(`${d}/`))) {
    throw new ForgeError(`${path}: a forge file goes under ${FORGE_DIRS.join(", ")} only, where an instance user cannot plant a link; ` +
      "for a file of that user, write it as that user (writeForUser)");
  }
}

// Le programme que l'utilisateur lance pour écrire son fichier : le contenu arrive sur stdin, jamais dans
// un argv ni dans une chaîne de shell. Le fichier est écrit à côté puis renommé : un lien symbolique à sa
// place est remplacé, jamais suivi. Le mode est le second argument (600 par défaut), le dossier parent
// est créé 0700. Le troisième argument est le nombre d'octets attendus : une entrée plus courte (fichier
// de l'hôte illisible, flux coupé) fait échouer la commande sans toucher à la destination.
export const AGENT_WRITE_SCRIPT = `
// forge:write-for-user
const fs = require("fs");
const path = require("path");
const file = process.argv[1];
const mode = parseInt(process.argv[2] || "600", 8);
fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
const expected = process.argv[3];
const tmp = file + ".forge-" + process.pid;
try {
  const data = fs.readFileSync(0);
  if (expected !== undefined && data.length !== Number(expected)) {
    throw new Error("input is " + data.length + " bytes, expected " + expected);
  }
  fs.writeFileSync(tmp, data, { mode, flag: "wx" });
  fs.chmodSync(tmp, mode);
  fs.renameSync(tmp, file);
} catch (e) {
  try { fs.unlinkSync(tmp); } catch {}
  throw e;
}
`;

// Porte 1 : écrit un fichier de l'utilisateur, en tant que lui. Root n'y touche jamais.
export async function writeForUser(
  ctx: Context, name: string, user: InstanceUser, file: string, content: string | { file: string }, opts: { mode?: string; timeoutMs?: number } = {},
): Promise<ExecResult> {
  assertAbsolute(file);
  const mode = opts.mode ?? "600";
  if (!/^[0-7]{3,4}$/.test(mode)) throw new ForgeError(`${file}: ${mode} is not an octal mode`);
  // La taille attendue : un fichier de l'hôte illisible ou coupé en route ne remplace jamais la destination.
  let size: number;
  try {
    size = typeof content === "string" ? Buffer.byteLength(content) : statSync(content.file).size;
  } catch (e) {
    return { code: 1, stdout: "", stderr: `${typeof content === "string" ? file : content.file}: ${String(e)}` };
  }
  const args = ["exec", name, "--user", String(user.uid), "--group", String(user.gid), "--env", `HOME=${user.home}`, "--",
    "node", "-e", AGENT_WRITE_SCRIPT, file, mode, String(size)];
  return instanceCall(ctx, name, args, {
    ...(opts.timeoutMs === undefined ? {} : { timeoutMs: opts.timeoutMs }),
    // Un fichier de l'hôte (un secret) est branché sur l'entrée de la commande : il ne passe ni par un argv
    // ni par la mémoire de forge-host.
    ...(typeof content === "string" ? { input: content } : { inputFile: content.file }),
  });
}

export function writeAsAgent(
  ctx: Context, name: string, file: string, content: string, opts: { timeoutMs?: number } = {},
): Promise<ExecResult> {
  return writeForUser(ctx, name, AIUSER, file, content, opts);
}

// Comme execAsAgent, mais sans shell : chaque valeur est un élément d'argv.
// Pour les valeurs venues de l'hôte (l'identité git : apostrophes, espaces,
// accents), qui n'ont pas de jeu de caractères à valider. `timeoutMs` : un délai
// au client incus, pour une commande que l'agent pourrait faire attendre.
export function execAsAgentArgv(ctx: Context, name: string, argv: string[], opts: { timeoutMs?: number; input?: string } = {}): Promise<ExecResult> {
  return instanceCall(ctx, name, ["exec", name, "--user", "1001", "--group", "1001", "--env", "HOME=/home/aiuser", "--", ...argv], opts);
}

export async function imageExists(ctx: Context, alias: string): Promise<boolean> {
  return (await ctx.exec(incus("image", "info", alias))).code === 0;
}

// Porte 2 : écrit un fichier de forge, en root (propriétaire root, `gid` en plus pour un fichier que
// ce groupe lit), sous un parent à root. Refuse une destination sous le dossier d'un utilisateur de
// l'instance. Le contenu passe par un fichier temporaire de l'hôte (répertoire neuf, retiré dans tous les cas).
export async function writeForgeFile(
  ctx: Context, instance: string, dest: string, content: string | { file: string },
  opts: { mode?: string; gid?: number; timeoutMs?: number } = {},
): Promise<ExecResult> {
  assertForgePath(dest);
  const push = (src: string) => instanceCall(ctx, instance, [
    "file", "push", src, `${instance}${dest}`,
    "--uid", "0", "--gid", String(opts.gid ?? 0), "--mode", opts.mode ?? "644", "--create-dirs"],
  opts.timeoutMs === undefined ? {} : { timeoutMs: opts.timeoutMs });
  // Un fichier de l'hôte (le Node du relais, un brief) est poussé tel quel.
  if (typeof content !== "string") return push(content.file);
  const dir = mkdtempSync(join(tmpdir(), "forge-push-"));
  try {
    const src = join(dir, "content");
    writeFileSync(src, content);
    return await push(src);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Une lecture est bornée en taille et en temps, et l'hôte ne croit pas ce qu'il lit : il s'en sert pour
// dire « a changé ou non ». Un texte plus long que la borne revient coupé à READ_MAX_BYTES + 1 octets,
// ce qu'aucun texte écrit par forge n'égale.
export const READ_MAX_BYTES = 1024 * 1024;
export const READ_TIMEOUT_S = 10;

// Sonde : le fichier d'un utilisateur de l'instance, lu EN TANT QUE lui (un lien qu'il a planté ne lui
// donne que ce qu'il lit déjà). null si le fichier n'existe pas, n'est pas lisible ou ne répond pas à temps.
export async function pullAsUser(ctx: Context, instance: string, user: InstanceUser, path: string): Promise<string | null> {
  assertAbsolute(path);
  const r = await instanceCall(ctx, instance, ["exec", instance, "--user", String(user.uid), "--group", String(user.gid),
    "--env", `HOME=${user.home}`, "--", "timeout", String(READ_TIMEOUT_S), "head", "-c", String(READ_MAX_BYTES + 1), "--", path],
  { timeoutMs: (READ_TIMEOUT_S + 5) * 1000 });
  return r.code === 0 && !r.timedOut ? r.stdout : null;
}

// Sonde : un fichier de forge (sous un parent à root, que l'agent ne change pas). Borné par instanceCall
// (taille de la réponse, délai). null s'il n'existe pas.
export async function pullForgeText(ctx: Context, instance: string, path: string): Promise<string | null> {
  assertForgePath(path);
  const r = await instanceCall(ctx, instance, ["file", "pull", `${instance}${path}`, "-"]);
  return r.code === 0 ? r.stdout : null;
}

function kv(pairs: Record<string, string>): string[] {
  return Object.entries(pairs).map(([k, v]) => `${k}=${v}`);
}

export function configSetMany(ctx: Context, instance: string, pairs: Record<string, string>): Promise<ExecResult> {
  return ctx.exec(incus("config", "set", instance, ...kv(pairs)));
}

export function configUnset(ctx: Context, instance: string, key: string, opts: { timeoutMs?: number } = {}): Promise<ExecResult> {
  const o = withTimeout(opts);
  return o ? ctx.exec(incus("config", "unset", instance, key), o) : ctx.exec(incus("config", "unset", instance, key));
}

// override : crée un device local qui masque celui du profil ; set : modifie
// un device local existant.
export function deviceOverride(ctx: Context, instance: string, device: string, pairs: Record<string, string>): Promise<ExecResult> {
  return ctx.exec(incus("config", "device", "override", instance, device, ...kv(pairs)));
}

export function deviceSet(ctx: Context, instance: string, device: string, pairs: Record<string, string>): Promise<ExecResult> {
  return ctx.exec(incus("config", "device", "set", instance, device, ...kv(pairs)));
}

export function deviceRemove(ctx: Context, instance: string, device: string): Promise<ExecResult> {
  return ctx.exec(incus("config", "device", "remove", instance, device));
}

export function restartInstance(ctx: Context, name: string): Promise<ExecResult> {
  return ctx.exec(incus("restart", name));
}

// Comme execAsAgentArgv mais en root, avec un environnement explicite.
export function execArgv(
  ctx: Context, name: string, argv: string[], env: Record<string, string> = {}, opts: { timeoutMs?: number; input?: string } = {},
): Promise<ExecResult> {
  return instanceCall(ctx, name, ["exec", name, ...Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`]), "--", ...argv], opts);
}

// Récupération du travail de l'agent : `git-upload-pack` tourne dans le
// container en tant qu'aiuser, pas sur l'hôte. --force-noninteractive (forme
// longue de -T) : pas de pty, stdout porte le protocole git. GIT_PROTOCOL
// n'est transmis que s'il a la forme `version=N`. `dir` : le dépôt servi,
// /workspace, ou le clone d'un dépôt chez un exécuteur de projet.
export function uploadPackArgv(container: string, gitProtocol: string | undefined, dir = "/workspace"): string[] {
  const protocol = gitProtocol !== undefined && /^version=[0-9]$/.test(gitProtocol)
    ? ["--env", `GIT_PROTOCOL=${gitProtocol}`]
    : [];
  return [
    ...incus("exec", container, "--force-noninteractive"),
    "--user", "1001", "--group", "1001",
    "--cwd", dir,
    "--env", "HOME=/home/aiuser",
    ...protocol,
    "--", "git-upload-pack", dir,
  ];
}
