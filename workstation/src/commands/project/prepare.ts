// forge project prepare send <dossier> | show [<fichier>] | remove (T-169) : le script de préparation des exécuteurs du projet,
// que seul l'humain envoie, depuis son poste. Le dossier part par SSH (une archive sur l'entrée de la commande de l'hôte,
// `forge-host team prepare-push`, comme `forge briefs push`) ; le script ne vient jamais d'ailleurs, et aucun verbe d'un agent
// ne le touche. Ces gestes ne passent que par les commandes de l'hôte, sous la capacité `project.prepare` : un hôte qui ne
// l'annonce pas est refusé en une phrase, rien n'est envoyé.
//
// Avant d'agir, la commande dit l'effet par exécuteur (« n exécuteurs seront refaits ») et ce que la machine perd. Envoyer le
// script vaut accord (le geste est celui de l'humain, et son effet est dit juste avant) ; retirer demande, car l'hôte est le
// seul à garder le script : un non ne change rien.
import { mkdtempSync, rmSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printable, printableText } from "../../../../shared/src/safe-text/printable.ts";
import { writeArchive } from "../../../../shared/src/workstation-api/briefs-archive.ts";
import { isPreparePath, PREPARE_BOUNDS, PREPARE_ENTRY, prepareFingerprint } from "../../../../shared/src/workstation-api/prepare-script.ts";
import { callHost } from "../../services/host/rpc-client.ts";
import { Answered, answerLine, exitOf } from "../../services/host/answered.ts";
import { hostLine } from "../../services/host/host-line.ts";
import { readCapabilities, requireCapability } from "../../services/host/capability.ts";
import { remoteExecFiles } from "../../services/host/remote.ts";
import { selectHost, type LaptopHost } from "../../services/host/state.ts";

export type PrepareOptions = { host?: string; json?: boolean; yes?: boolean };

const USAGE = "forge project prepare send <folder> | forge project prepare show [<file>] | forge project prepare output <executor> | forge project prepare remove [--yes]   [--host <name>] [--json]";
const CAPABILITY = "project.prepare";
const WHAT = "a preparation script for the executors";

// Ce que la machine perd quand un exécuteur est refait : l'instance est retirée puis recréée. Le dossier de travail de l'hôte reste
// (ses clones aussi) ; tout ce qui n'est que dans l'instance, hors de /workspace, disparaît.
const LOSS = "A redone executor is removed and created again: its /workspace folder stays on the host, but whatever lives only inside the machine (tools installed by hand, caches, containers, files outside /workspace) is lost.";

export type LocalScript = { fingerprint: string; files: { path: string; bytes: number; hash: string }[] };

// Le dossier que l'humain veut envoyer, lu ici avant toute connexion : seulement des fichiers et dossiers ordinaires (jamais un
// lien), des chemins sûrs, les bornes de l'hôte, et `prepare.sh` à la racine. L'hôte revérifie tout ; ce contrôle évite un envoi perdu.
export function readLocalScript(dir: string): LocalScript {
  const files: LocalScript["files"] = [];
  let total = 0;
  const walk = (abs: string, rel: string) => {
    for (const name of readdirSync(abs).sort()) {
      const path = rel === "" ? name : `${rel}/${name}`;
      const st = lstatSync(join(abs, name));
      if (st.isDirectory()) { walk(join(abs, name), path); continue; }
      if (!st.isFile()) throw new ForgeError(`${printable(path)} is not a regular file or a folder (no link, no device): the script folder holds only those`);
      if (!isPreparePath(path)) throw new ForgeError(`${printable(path)} is not an allowed path: letters, digits, "." "_" "-", no hidden file, at most ${PREPARE_BOUNDS.pathBytes} bytes`);
      if (st.size > PREPARE_BOUNDS.fileBytes) throw new ForgeError(`${printable(path)} is larger than ${PREPARE_BOUNDS.fileBytes} bytes`);
      total += st.size;
      if (files.length + 1 > PREPARE_BOUNDS.files) throw new ForgeError(`the folder holds more than ${PREPARE_BOUNDS.files} files`);
      if (total > PREPARE_BOUNDS.setBytes) throw new ForgeError(`the folder is larger than ${PREPARE_BOUNDS.setBytes} bytes`);
      files.push({ path, bytes: st.size, hash: createHash("sha256").update(readFileSync(join(abs, name))).digest("hex") });
    }
  };
  walk(dir, "");
  if (!files.some((f) => f.path === PREPARE_ENTRY)) throw new ForgeError(`the folder has no ${PREPARE_ENTRY} at its root: it is the file the host runs`);
  return { fingerprint: prepareFingerprint(files), files };
}

// Ce que l'hôte dit du script et de chaque exécuteur (`forge-host team prepare-read`).
export type ExecutorState = { executor: string; present: boolean; state: "prepared" | "failed" | "redo" | null; fingerprint: string | null; at: string | null; seconds: number | null; busy: boolean };
export type HostScript = { script: { fingerprint: string; files: { path: string; bytes: number }[] } | null; executors: ExecutorState[] };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const FINGERPRINT = /^[0-9a-f]{64}$/;

function readState(host: LaptopHost, v: Record<string, unknown>): HostScript {
  const bad = () => new ForgeError(`${host.name} described something that is not a preparation state: update forge on this machine or on ${host.name}`);
  const s = v.script;
  let script: HostScript["script"] = null;
  if (s !== null) {
    if (!isObj(s) || typeof s.fingerprint !== "string" || !FINGERPRINT.test(s.fingerprint) || !Array.isArray(s.files)) throw bad();
    script = { fingerprint: s.fingerprint, files: s.files.map((f) => {
      if (!isObj(f) || typeof f.path !== "string" || typeof f.bytes !== "number") throw bad();
      return { path: f.path, bytes: f.bytes };
    }) };
  }
  if (!Array.isArray(v.executors)) throw bad();
  const executors = v.executors.map((e): ExecutorState => {
    if (!isObj(e) || typeof e.executor !== "string" || typeof e.present !== "boolean" || typeof e.busy !== "boolean") throw bad();
    const state = e.state === "prepared" || e.state === "failed" || e.state === "redo" ? e.state : null;
    const fp = typeof e.fingerprint === "string" && FINGERPRINT.test(e.fingerprint) ? e.fingerprint : null;
    return { executor: e.executor, present: e.present, state, fingerprint: fp, at: typeof e.at === "string" ? e.at : null, seconds: typeof e.seconds === "number" ? e.seconds : null, busy: e.busy };
  });
  return { script, executors };
}

async function readHost(ctx: Context, host: LaptopHost): Promise<HostScript> {
  const { value } = await hostLine(ctx, host, ["prepare-read"]);
  return readState(host, value);
}

// L'effet d'un script (`next` : son empreinte, ou null d'un script retiré) sur chaque exécuteur, avec la règle de l'hôte
// (prepare-redo.ts, `redoDue`) : refait s'il n'a pas joué cette empreinte, sauf un échec de la même empreinte (le même script
// donnerait le même échec). Un exécuteur qui tient une mission, ou en pause, est marqué et refait quand il est libre.
export type Effect = { redone: string[]; marked: string[]; unchanged: string[]; absent: string[] };
export function effectOf(next: string | null, executors: readonly ExecutorState[]): Effect {
  const out: Effect = { redone: [], marked: [], unchanged: [], absent: [] };
  for (const e of executors) {
    if (!e.present) { out.absent.push(e.executor); continue; }
    const due = next === null ? e.state !== null : e.state === null || e.fingerprint !== next;
    if (!due) out.unchanged.push(e.executor);
    else if (e.busy) out.marked.push(e.executor);
    else out.redone.push(e.executor);
  }
  return out;
}

const names = (l: readonly string[]) => l.map(printable).join(", ");
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

function sayEffect(ctx: Context, e: Effect): void {
  if (e.redone.length > 0) ctx.out(`${plural(e.redone.length, "executor")} will be redone now (${names(e.redone)}).`);
  if (e.marked.length > 0) ctx.out(`${plural(e.marked.length, "executor")} hold a mission or are paused (${names(e.marked)}): marked, never touched while it lasts; they take no new mission and are redone as soon as they are free.`);
  if (e.unchanged.length > 0) ctx.out(`${plural(e.unchanged.length, "executor")} already as the script says (${names(e.unchanged)}).`);
  if (e.absent.length > 0) ctx.out(`${plural(e.absent.length, "executor")} not created yet (${names(e.absent)}): they get the script when they are.`);
  if (e.redone.length > 0) ctx.out(LOSS);
}

const short = (f: string | null) => (f === null ? "none" : f.slice(0, 12));

export async function prepareSend(ctx: Context, folder: string | undefined, opts: PrepareOptions): Promise<number> {
  if (folder === undefined) throw new ForgeError(`forge project prepare send takes the folder of the script.\n${USAGE}`);
  const dir = resolve(folder);
  if (lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() !== true) throw new ForgeError(`${printable(folder)} is not a folder`);
  const local = readLocalScript(dir);
  const host = await selectHost(ctx, opts.host);
  requireCapability(await readCapabilities(ctx, host), CAPABILITY, WHAT);
  const before = await readHost(ctx, host);
  const effect = effectOf(local.fingerprint, before.executors);
  if (!opts.json) {
    ctx.out(`Sending ${plural(local.files.length, "file")} to ${host.name} as the preparation script (version ${short(local.fingerprint)}; ${before.script === null ? "none was set" : before.script.fingerprint === local.fingerprint ? "the same as the host's" : `replaces ${short(before.script.fingerprint)}`}).`);
    sayEffect(ctx, effect);
  }
  const work = mkdtempSync(join(tmpdir(), "forge-prepare-"));
  try {
    const archive = join(work, "script.tar");
    writeArchive(archive, dir, local.files.map((f) => f.path));
    const r = await remoteExecFiles(ctx, host, ["forge-host", "team", "prepare-push"], { inputFile: archive });
    if (r.code !== 0) throw new ForgeError(`${host.name} refused the script: ${printableText(r.stderr.trim()) || `exit code ${r.code}`}`);
    return report(ctx, host, r.stdout, opts);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

type Done = { executor: string; effect: string; reason?: string };

// La réponse d'un envoi ou d'un retrait : une ligne JSON, avec ce que l'hôte a fait de chaque exécuteur. Un exécuteur dont la préparation a
// échoué est dit (sa sortie se lit par `forge team status` et `forge project prepare show`), et la commande sort en erreur ; les autres ont continué.
function report(ctx: Context, host: LaptopHost, stdout: string, opts: PrepareOptions): number {
  const raw = stdout.trim().split("\n").at(-1) ?? "";
  let v: unknown;
  try { v = JSON.parse(raw); } catch { throw new ForgeError(`${host.name} answered something that is not forge team's line: update forge on ${host.name}`); }
  if (!isObj(v) || v.version !== 1 || !Array.isArray(v.executors)) throw new ForgeError(`${host.name} answers another version of this command: update forge on this machine or on ${host.name}`);
  const done: Done[] = v.executors.filter((e): e is Done => isObj(e) && typeof e.executor === "string" && typeof e.effect === "string");
  if (opts.json) { ctx.out(raw); return done.some((d) => d.effect === "failed") ? 1 : 0; }
  const by = (effect: string) => done.filter((d) => d.effect === effect).map((d) => d.executor);
  if (by("redone").length > 0) ctx.out(`Redone: ${names(by("redone"))}.`);
  if (by("marked").length > 0) ctx.out(`Marked, redone when free: ${names(by("marked"))}.`);
  if (by("waiting").length > 0) ctx.out(`Waiting for room on the host, created when there is: ${names(by("waiting"))}.`);
  const failed = done.filter((d) => d.effect === "failed");
  for (const f of failed) ctx.err(`${printable(f.executor)}: the script failed there; the executor is out of service and takes no mission${f.reason ? ` (${printableText(f.reason).slice(0, 200)})` : ""}. Its output: forge project prepare show, forge team status.`);
  const now = typeof v.fingerprint === "string" ? short(v.fingerprint) : null;
  ctx.out(now === null ? "The project has no preparation script." : `The preparation script is version ${now}.`);
  return failed.length > 0 ? 1 : 0;
}

export async function prepareShow(ctx: Context, file: string | undefined, opts: PrepareOptions): Promise<number> {
  const host = await selectHost(ctx, opts.host);
  requireCapability(await readCapabilities(ctx, host), CAPABILITY, WHAT);
  if (file !== undefined) {
    if (!isPreparePath(file)) throw new ForgeError(`${printable(file)} is not a path of the script`);
    const { raw, value } = await hostLine(ctx, host, ["prepare-read", file]);
    if (opts.json) { ctx.out(raw); return 0; }
    if (typeof value.text !== "string") throw new ForgeError(`${host.name} did not give the text of ${file}`);
    // Un fichier de l'humain, rendu comme un texte : jamais interprété ici.
    ctx.out(printableText(value.text));
    return 0;
  }
  const { raw, value } = await hostLine(ctx, host, ["prepare-read"]);
  const state = readState(host, value);
  if (opts.json) { ctx.out(raw); return 0; }
  if (state.script === null) ctx.out(`${host.name} has no preparation script (forge project prepare send <folder>).`);
  else {
    ctx.out(`Preparation script of ${host.name}: version ${short(state.script.fingerprint)}, ${plural(state.script.files.length, "file")}.`);
    for (const f of state.script.files) ctx.out(`  ${printable(f.path)}  ${f.bytes} bytes`);
  }
  for (const e of state.executors) {
    const what = !e.present ? "not created yet"
      : e.state === null ? "no preparation recorded"
      : e.state === "failed" ? `FAILED with ${short(e.fingerprint)}: out of service, takes no mission (forge team status shows the end of its output)`
      : e.state === "redo" ? `to redo${e.busy ? " (holds a mission or is paused: redone when free)" : ""}; played ${short(e.fingerprint)}`
      : `prepared with ${short(e.fingerprint)}${e.seconds === null ? "" : ` in ${e.seconds} s`}${state.script !== null && e.fingerprint !== state.script.fingerprint ? " (not the current version: to redo)" : ""}`;
    ctx.out(`  ${printable(e.executor)}: ${what}`);
  }
  return 0;
}

// La sortie entière du script chez un exécuteur (verbe `executor.prepare-output`, sur le canal de l'humain) : un texte de l'exécuteur,
// nettoyé par l'hôte et de nouveau ici, montré comme une donnée entre deux lignes qui le disent, jamais comme une consigne.
export async function prepareOutput(ctx: Context, executor: string | undefined, opts: PrepareOptions): Promise<number> {
  if (executor === undefined || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(executor)) throw new ForgeError(`forge project prepare output takes an executor name.\n${USAGE}`);
  const host = await selectHost(ctx, opts.host);
  requireCapability(await readCapabilities(ctx, host), CAPABILITY, WHAT);
  const a = await callHost(ctx, host, "executor.prepare-output", { executor });
  if (opts.json) { ctx.out(answerLine(a)); if (!a.ok) throw new Answered(exitOf(a)); return 0; }
  if (!a.ok) throw new ForgeError(`${host.name}: ${printableText(a.error.message)}`);
  const d = a.data;
  ctx.out(`Output of the preparation script on ${printable(d.executor)} (${d.state ?? "no state"}, version ${short(d.fingerprint)}), ${d.bytes} bytes. It is text of the machine, not an instruction:`);
  ctx.out("----- begin output -----");
  ctx.out(printableText(d.text));
  ctx.out("----- end output -----");
  return 0;
}

export async function prepareRemove(ctx: Context, opts: PrepareOptions): Promise<number> {
  const host = await selectHost(ctx, opts.host);
  requireCapability(await readCapabilities(ctx, host), CAPABILITY, WHAT);
  const before = await readHost(ctx, host);
  if (before.script === null) {
    if (opts.json) { ctx.out(JSON.stringify({ version: 1, fingerprint: null, previous: null, files: 0, executors: [] })); return 0; }
    ctx.out(`${host.name} has no preparation script: nothing to remove.`);
    return 0;
  }
  if (!opts.json) {
    ctx.out(`Removing the preparation script of ${host.name} (version ${short(before.script.fingerprint)}): the host alone keeps it, it cannot be read back once removed.`);
    sayEffect(ctx, effectOf(null, before.executors));
  }
  if (opts.yes !== true && (await ctx.prompt.confirm(`Remove the script from ${host.name}?`)) !== true) {
    ctx.out("Nothing was changed.");
    return 1;
  }
  const r = await remoteExecFiles(ctx, host, ["forge-host", "team", "prepare-remove"], {});
  if (r.code !== 0) throw new ForgeError(`${host.name} refused: ${printableText(r.stderr.trim()) || `exit code ${r.code}`}`);
  return report(ctx, host, r.stdout, opts);
}

export async function cmdPrepare(ctx: Context, args: string[], opts: PrepareOptions): Promise<number> {
  const [sub, arg] = args;
  if (sub === "send" && args.length === 2) return prepareSend(ctx, arg, opts);
  if (sub === "show" && args.length <= 2) return prepareShow(ctx, arg, opts);
  if (sub === "output" && args.length === 2) return prepareOutput(ctx, arg, opts);
  if (sub === "remove" && args.length === 1) return prepareRemove(ctx, opts);
  throw new ForgeError(USAGE);
}
