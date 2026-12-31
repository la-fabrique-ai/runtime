// Le réveil du Pilote qui suit un geste d'écriture quand le poste a demandé de répondre d'abord (`answerFirst`, capacité
// `ticket.answer-first`, T-248.1). Le `forge-host rpc` qui a répondu ne reste pas en vie : le client SSH attend sa sortie. Il lance un
// enfant détaché (`forge-host pilot-wake <genre> <ticket>`), qui lit la session du Pilote, la lance au besoin, lui passe la main et
// tape la ligne fixe d'une pause ou d'une reprise, comme le geste le faisait dans l'écriture.
//
// Bornes : au plus un réveil à la fois par ticket, au plus WAKE_MAX_TICKETS réveils à la fois sur l'hôte, WAKE_MAX_MS chacun. Un
// geste de plus sur un ticket qui a déjà un réveil laisse un marqueur (`<ticket>.again`) : l'enfant refait un tour à sa fin, jamais
// une seconde session. Au-delà des bornes, le réveil n'a pas lieu et la réponse le dit (`not told`).
// Un réveil interrompu (l'enfant tué) ne défait rien : le geste est écrit, son créneau est repris quand il est périmé, et ce qui
// rattrape un Pilote non prévenu (la file des lignes sur disque, le passage de l'orchestrateur, ses relances, la note de silence,
// « Relancer le Pilote ») reste en place. L'enfant ne garde ni secret ni connexion du poste : l'environnement de SSH lui est retiré.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../shared/src/config/project-config.ts";
import type { Warning } from "../../../shared/src/workstation-api/envelope.ts";
import { printableText } from "../../../shared/src/safe-text/printable.ts";
import { apiDataDir } from "../services/config/paths.ts";
import { CONTROL } from "../services/project/project.ts";
import { lineTicket } from "../services/sessions/pilot-lines.ts";
import { queuePilotLine } from "../services/sessions/pilot-notice.ts";
import { sessionState, type SessionState } from "../services/sessions/hc-session.ts";
import { ensurePilot } from "../services/sessions/pilot.ts";
import { humanCall } from "./control.ts";
import { refreshPilotClones } from "./pilot.ts";

// Ce que le Pilote apprend de la pause d'un ticket et de sa reprise (T-145) : une ligne fixe, tapée dans sa session si elle tourne.
// Le ticket seul y entre, jamais un texte d'agent ni de l'humain. Rien n'est lancé pour la dire : un Pilote arrêté la lit
// dans sa boîte de réception (`forge-team inbox`, `parked`).
export const pausedLine = (id: string) =>
  `[forge] ${lineTicket(id)}: the human paused this ticket; what you file is kept, nothing follows from it before the ticket resumes (forge-team inbox ${id})`;
export const resumedLine = (id: string) => `[forge] ${lineTicket(id)}: the human resumed this ticket (forge-team inbox ${id})`;

// La session du Pilote qui ne tourne pas : rien n'y est tapé, elle n'est pas lancée.
export const PILOT_DOWN: readonly SessionState[] = ["none", "exited", "lost"];

// Le délai maximal d'un réveil : celui que le moteur de la console donne à `pilot.start`.
export const WAKE_MAX_MS = 180_000;
// Le nombre de réveils à la fois sur l'hôte (un par ticket) ; au-delà, le réveil n'a pas lieu.
export const WAKE_MAX_TICKETS = 8;
// Le réveil d'un geste (les clones du Pilote rafraîchis si la session est à lancer), celui de `prepare` (ses clones le sont déjà),
// la ligne d'une pause, celle d'une reprise.
export const WAKE_KINDS = ["wake", "wake-cloned", "paused", "resumed"] as const;
export type WakeKind = (typeof WAKE_KINDS)[number];

// Le temps qui reste avant `end` (Date.now()) borne chaque commande et chaque attente ;
// passé `end`, une commande répond tout de suite comme expirée.
export function within(ctx: Context, end: number): Context {
  const left = () => end - Date.now();
  return {
    ...ctx,
    exec: (argv, o) => {
      const ms = left();
      if (ms < 1) return Promise.resolve({ code: 124, stdout: "", stderr: "no time left in the verb's budget", timedOut: true });
      return ctx.exec(argv, { ...o, timeoutMs: Math.min(o?.timeoutMs ?? ms, ms) });
    },
    sleep: async (ms) => {
      const wait = Math.max(0, Math.min(ms, left()));
      if (ctx.sleep) await ctx.sleep(wait);
      else await new Promise((resolve) => setTimeout(resolve, wait));
    },
  };
}

// Le réveil lui-même, comme le geste le faisait : une session absente est lancée (ses clones d'abord), puis l'orchestrateur applique
// la règle de son tour (`pilot-pass`) : la ligne n'est tapée que si la session est au repos, pour un seul ticket. Lève quand il échoue.
export async function wakePilot(
  after: Context, p: ProjectConfig, opts: { cloned: boolean }, warn: (w: Warning) => void,
): Promise<"told" | "started" | null> {
  let started = false;
  if (PILOT_DOWN.includes(await sessionState(after, CONTROL))) {
    if (!opts.cloned) await refreshPilotClones(after, Object.keys(p.repositories), warn);
    await ensurePilot(after);
    started = true;
  }
  const pass = await humanCall(after, { op: "pilot-pass" });
  return started ? "started" : pass.told === true ? "told" : null;
}

// La ligne fixe d'une pause ou d'une reprise : seulement si la session du Pilote tourne, jamais de lancement. Un échec de la ligne ne
// défait rien.
export async function pauseLine(after: Context, kind: "paused" | "resumed", id: string): Promise<"told" | "not told" | null> {
  try {
    if (PILOT_DOWN.includes(await sessionState(after, CONTROL))) return null;
    return queuePilotLine(kind === "paused" ? pausedLine(id) : resumedLine(id)) === "told" ? "told" : "not told";
  } catch {
    return "not told";
  }
}

// ---------------------------------------------------------------- les créneaux (sur disque, d'un processus à l'autre)
const wakeDir = (): string => join(apiDataDir(), "pilot-wakes");
const runFile = (ticket: string): string => join(wakeDir(), `${ticket}.run`);
const againFile = (ticket: string): string => join(wakeDir(), `${ticket}.again`);
type Run = { at: number; pid: number | null };
// Un créneau qui n'est pas lisible n'en est pas un ; son ticket est lu dans le nom du fichier (jamais dans son contenu).
const readRun = (file: string): Run | null => {
  try {
    const v = JSON.parse(readFileSync(file, "utf8")) as Partial<Run>;
    return typeof v.at === "number" ? { at: v.at, pid: typeof v.pid === "number" ? v.pid : null } : null;
  } catch { return null; }
};
export const pidAlive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
};
const stale = (r: Run | null, now: number, alive: (pid: number) => boolean): boolean =>
  r === null || now - r.at > WAKE_MAX_MS + 10_000 || (r.pid !== null && !alive(r.pid));

function runningTickets(now: number, alive: (pid: number) => boolean): string[] {
  const live: string[] = [];
  for (const f of readdirSync(wakeDir())) {
    if (!f.endsWith(".run")) continue;
    const ticket = f.slice(0, -4);
    if (stale(readRun(join(wakeDir(), f)), now, alive)) { rmSync(join(wakeDir(), f), { force: true }); rmSync(againFile(ticket), { force: true }); continue; }
    live.push(ticket);
  }
  return live;
}

export type Slot = "started" | "joined" | "full";
// Prend le créneau d'un réveil : `started` (aucun ne tourne pour ce ticket : celui-ci part), `joined` (un tourne : il refera un tour à
// sa fin si `again`), `full` (WAKE_MAX_TICKETS tournent).
export function takeSlot(ticket: string, kind: WakeKind, o: { again: boolean; now?: number; alive?: (pid: number) => boolean }): Slot {
  const now = o.now ?? Date.now();
  mkdirSync(wakeDir(), { recursive: true });
  const live = runningTickets(now, o.alive ?? pidAlive);
  const join_ = (): Slot => {
    if (o.again && !againKinds(ticket).includes(kind)) appendFileSync(againFile(ticket), `${kind}\n`);
    return "joined";
  };
  if (live.includes(ticket)) return join_();
  if (live.length >= WAKE_MAX_TICKETS) return "full";
  try {
    writeFileSync(runFile(ticket), JSON.stringify({ at: now, pid: null } satisfies Run), { flag: "wx" });
  } catch {
    return join_();
  }
  return "started";
}
export const releaseSlot = (ticket: string): void => {
  rmSync(runFile(ticket), { force: true });
  rmSync(againFile(ticket), { force: true });
};
function againKinds(ticket: string): WakeKind[] {
  try {
    return readFileSync(againFile(ticket), "utf8").split("\n").filter((k): k is WakeKind => (WAKE_KINDS as readonly string[]).includes(k));
  } catch { return []; }
}
// Les genres qui attendent un tour de plus, retirés du marqueur.
function takeAgain(ticket: string): WakeKind[] {
  const kinds = againKinds(ticket);
  rmSync(againFile(ticket), { force: true });
  return kinds;
}

// ---------------------------------------------------------------- planifier (le programme qui répond)
export type Spawner = (kind: WakeKind, ticket: string) => void;
// L'enfant détaché : ni entrée ni sortie héritées, sans l'environnement de la connexion SSH du poste.
export const spawnWake: Spawner = (kind, ticket) => {
  const env = { ...process.env };
  for (const k of ["SSH_AUTH_SOCK", "SSH_CONNECTION", "SSH_CLIENT", "SSH_TTY"]) delete env[k];
  const child = spawn(process.execPath, [...process.execArgv, process.argv[1]!, "pilot-wake", kind, ticket], { detached: true, stdio: "ignore", env });
  child.on("error", () => releaseSlot(ticket));
  child.unref();
};

export type Scheduled = "pending" | "not told";
// Planifie le réveil d'un geste appliqué et rend tout de suite : `pending` (en cours, ou déjà en cours pour ce ticket), `not told`
// (au-delà des bornes, ou l'enfant n'a pas pu partir : rien n'est perdu, la file et les relances du Pilote rattrapent).
export function scheduleWake(ticket: string, kind: WakeKind, o: { again: boolean; spawner?: Spawner; now?: number; alive?: (pid: number) => boolean }): Scheduled {
  try {
    const slot = takeSlot(ticket, kind, o);
    if (slot === "full") return "not told";
    if (slot === "started") {
      try { (o.spawner ?? spawnWake)(kind, ticket); } catch { releaseSlot(ticket); return "not told"; }
    }
    return "pending";
  } catch {
    return "not told";
  }
}

// ---------------------------------------------------------------- exécuter (l'enfant)
// Le réveil et ses tours de plus, bornés ensemble par WAKE_MAX_MS ; le créneau est rendu à la fin, quoi qu'il arrive. Ne lève jamais.
export async function runWake(ctx: Context, p: ProjectConfig, ticket: string, kind: WakeKind, o: { now?: () => number } = {}): Promise<void> {
  const now = o.now ?? Date.now;
  const end = now() + WAKE_MAX_MS;
  try {
    writeFileSync(runFile(ticket), JSON.stringify({ at: now(), pid: process.pid } satisfies Run));
    const after = within(ctx, end);
    const todo: WakeKind[] = [kind];
    for (let k = todo.shift(); k !== undefined && now() < end; k = todo.shift()) {
      try {
        if (k === "paused" || k === "resumed") await pauseLine(after, k, ticket);
        else await wakePilot(after, p, { cloned: k === "wake-cloned" }, () => {});
      } catch (e) {
        // Rien à défaire ni à renvoyer : le geste est écrit, ce qui rattrape un Pilote non prévenu reste en place.
        ctx.err(`pilot-wake ${ticket}: ${printableText(e instanceof Error ? e.message : String(e))}`);
      }
      for (const more of takeAgain(ticket)) if (!todo.includes(more)) todo.push(more);
    }
  } catch { /* le créneau est rendu ci-dessous */ } finally {
    releaseSlot(ticket);
  }
}

export const isWakeKind = (v: unknown): v is WakeKind => typeof v === "string" && (WAKE_KINDS as readonly string[]).includes(v);
