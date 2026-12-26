// La session du Pilote : le terminal `agent` du container de contrôle, où
// l'humain prépare ses tickets (spec §6.8). Seul l'humain y écrit (décision
// 31) : `forge pilot` (son geste), `forge comments` (son geste : une ligne
// avec un ticket et un nombre de commentaires des pairs), `forge briefs push`
// (son geste : une ligne avec un jeu de briefs et un nombre de tickets qu'un
// changement touche, jamais un chemin ni un texte), `forge init` (son geste :
// une ligne qui nomme le brief qu'il vient d'écrire, par `forge pilot --brief`)
// et `forge notify` (le surveillant de mémoire), rien d'autre ; aucune question de développeur,
// aucun message de l'orchestrateur.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { withMissionLock } from "../../container-api/mission-lock.ts";
import { apiDataDir } from "../config/paths.ts";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { readAgentSettings, resolveProfile } from "../project/agents.ts";
import { requireAgentCredential } from "../project/provision-parts.ts";
import { NoticeRefused, PILOT_OPERATION_MS, sessionInfo, startSession, typeNotice, type NoticeTarget } from "./hc-session.ts";
import { execAsAgentArgv } from "../incus/incus.ts";
import { acceptsPilotInput, pilotSessionAbsent, type SessionState } from "../../../../shared/src/workstation-api/pilot-conversation.ts";
import { hostUptimeMs } from "./pilot-deadline.ts";
import { PilotRefusal } from "../../../../shared/src/workstation-api/pilot-checks.ts";
import type { PilotDelivery } from "../../../../shared/src/workstation-api/pilot-diagnostics.ts";
import { isConversationId } from "../../../../shared/src/workstation-api/pilot-conversation.ts";
import { CONTROL } from "../project/project.ts";
import { noteFreshStart, pilotInstructionsStale } from "./pilot-stale.ts";
import { hasQueued, noteTold, queueNotice, restarting, setRestarting, takeQueued, toldRecently } from "./pilot-queue.ts";

export { PilotRefusal };

// Le Pilote tourne avec d'anciennes instructions : la note est tenue par pilot-stale.ts (T-167) ; un démarrage frais l'efface.
export { markPilotInstructionsStale, pilotInstructionsStale } from "./pilot-stale.ts";

export const PILOT_INSTRUCTION = "[forge] You are the Pilot of this project. Read /workspace/notes.md if it exists; if it says nothing of this human and there is no ticket, this is your first meeting (your prompt says how to start it); then wait for the human.";

// La session du Pilote ne peut pas démarrer, rien n'est lancé : son outil n'a pas de
// login sur l'hôte, ou les réglages des agents sont illisibles (le protocole les code).
export class PilotAgentCredential extends ForgeError {}
export class PilotAgentSettings extends ForgeError {}

// Le délai de démarrage du Pilote écoulé : `timeout` pour le protocole.
export class PilotDeadlineExpired extends ForgeError {
  constructor() {
    super("The Pilot startup deadline expired. Try again in a moment.");
  }
}

// The host has its own monotonic budget even if the SSH client disappears.
function pilotOperation(ctx: Context, expiresAt = Infinity, timeout: ForgeError = new PilotRefusal("pilot_send_timeout")) {
  const end = Math.min(hostUptimeMs() + PILOT_OPERATION_MS, expiresAt);
  const localEnd = performance.now() + PILOT_OPERATION_MS;
  const timeLeft = () => Math.min(end - hostUptimeMs(), localEnd - performance.now());
  function remaining(): number {
    const ms = Math.floor(timeLeft());
    if (ms < 1) throw timeout;
    return ms;
  }
  const bounded: Context = {
    ...ctx,
    exec: (argv, opts) => ctx.exec(argv, {
      ...opts, timeoutMs: Math.min(remaining(), opts?.timeoutMs ?? Infinity), expired: () => timeLeft() < 1,
    }),
    sleep: async ms => {
      const delay = Math.min(ms, remaining());
      if (ctx.sleep) await ctx.sleep(delay);
      else await new Promise(resolve => setTimeout(resolve, delay));
      remaining();
    },
  };
  return { bounded, remaining };
}

async function withPilotLock<T>(fn: () => Promise<T>, implicitStartup = false): Promise<T> {
  const path = join(apiDataDir(), "pilot.lock");
  if (implicitStartup) {
    return withMissionLock(fn, {
      path, waitMs: 0, busyError: new NoticeRefused("the Pilot is busy with a conversation change or a message delivery"),
    });
  }
  const busyError = new PilotRefusal("pilot_busy");
  let acquired = false;
  try {
    return await withMissionLock(() => {
      acquired = true;
      return fn();
    }, { path, waitMs: 0, busyError });
  } catch (error) {
    if (acquired || error === busyError) throw error;
    throw new PilotRefusal("pilot_lock_error", `Cannot acquire ${path}. ${(error as Error).message}`);
  }
}

function startupBudget(ctx: Context, expiresAt?: number) {
  return pilotOperation(ctx, expiresAt, new PilotDeadlineExpired());
}

type StartupProbe = { budget?: ReturnType<typeof startupBudget>; timeoutMs?: number; confirmRunning?: boolean };

async function running(ctx: Context, { budget, timeoutMs, confirmRunning }: StartupProbe): Promise<boolean> {
  const info = await sessionInfo(budget?.bounded ?? ctx, CONTROL, budget && timeoutMs);
  budget?.remaining();
  if ((confirmRunning || budget) && info.state === "unknown" && !info.liveAgent) {
    throw new ForgeError("Could not verify whether the Pilot session is running. Check its terminal.");
  }
  return !pilotSessionAbsent(info.state);
}

// Without a ticket the caller uses a positive observation to offer the ticket menu.
export function pilotRunning(ctx: Context, expiresAt?: number): Promise<boolean> {
  const budget = expiresAt === undefined ? undefined : startupBudget(ctx, expiresAt);
  return running(ctx, { budget, timeoutMs: 7_000, confirmRunning: true });
}

// La session du Pilote, lancée si elle ne tourne pas (jamais lancée, sortie,
// perdue après un redémarrage de l'hôte) ou si `fresh` le demande (un contexte
// vidé entre deux tickets, décision 9). `bypassPermissions` ne vaut qu'avec
// `fresh` : la nouvelle session tourne sans le vérificateur du mode auto, le geste
// de l'humain quand ce vérificateur ne répond plus ; un redémarrage suivant
// (forge team up, forge pilot) la remet en auto.
// `fresh` est un « clear » (T-31) : quand le Pilote travaille (ni au repos ni absent), rien n'est coupé et le
// résultat est `working`, tant que l'humain n'a pas dit oui (`cut`). Pas d'attente, pas de repos mesuré.
export async function ensurePilot(ctx: Context, opts: EnsureOptions = {}): Promise<"started" | "running" | "working"> {
  const outcome = await ensureSession(ctx, opts);
  // Une ligne gardée pendant un départ qui n'a pas abouti (session qui n'a pas démarré, session neuve qui n'a pas
  // répondu à temps) est tapée par le prochain appel qui trouve une session : acceptée une fois, tapée une fois.
  if (outcome === "running" && hasQueued() && !restarting()) await drainQueued(ctx, { tries: 1 });
  return outcome;
}

type EnsureOptions = { fresh?: boolean; cut?: boolean; bypassPermissions?: boolean; expiresAt?: number; confirmRunning?: boolean };
async function ensureSession(ctx: Context, opts: EnsureOptions): Promise<"started" | "running" | "working"> {
  if (opts.bypassPermissions && !opts.fresh) throw new ForgeError("--bypass-permissions only goes with --fresh: the mode is chosen when the session starts");
  const budget = opts.fresh || opts.expiresAt !== undefined
    ? startupBudget(ctx, opts.expiresAt)
    : undefined;
  const sessionCtx = budget?.bounded ?? ctx;
  budget?.remaining();
  if (!opts.fresh && await running(ctx, { budget, timeoutMs: 7_000, confirmRunning: opts.confirmRunning })) return "running";
  budget?.remaining();
  // La fenêtre de relance (le marqueur `restarting`) est ouverte sous le verrou et fermée ici, une fois les lignes
  // gardées tapées : voir `closeRestartWindow`.
  let opened = false;
  let outcome: "running" | "working" | "started" = "running";
  try {
    outcome = await withPilotLock(async () => {
      if (!opts.fresh && await running(ctx, { budget, confirmRunning: opts.confirmRunning })) return "running" as const;
      // Le regard est sous le verrou, juste avant de couper : un oui donné sur un regard plus ancien ne coupe pas
      // un tour que l'humain n'a pas vu ; l'humain n'est interrogé que si le Pilote travaille à cet instant.
      if (opts.fresh && !opts.cut) {
        const info = await sessionInfo(sessionCtx, CONTROL, 7_000);
        if (!pilotSessionAbsent(info.state) && info.state !== "idle" && info.state !== "done") return "working" as const;
      }
      // Pendant le départ, une ligne que forge veut taper au Pilote est gardée, puis tapée une fois à la session neuve.
      setRestarting(true);
      opened = true;
      await startFresh(sessionCtx, !!opts.bypassPermissions);
      return "started" as const;
    }, budget === undefined);
  } finally {
    // Les lignes gardées pendant un départ qui n'a pas fini (T-31) vont à la session qui vient de démarrer, une fois.
    if (opened) await closeRestartWindow(ctx, outcome === "started");
  }
  return outcome;
}

// Ce que forge garantit d'une ligne qu'il veut taper au Pilote autour d'un départ (T-62) : la fenêtre s'ouvre
// quand le départ commence (sous le verrou) et ne se ferme qu'après que la session neuve a reçu les lignes
// gardées, ou que `drainQueued` y a renoncé (douze regards) ; au plus RESTART_MAX_MS, le marqueur d'un hôte tombé
// en plein départ ne retenant rien au-delà. Toute ligne qui arrive dans la fenêtre est acceptée (`told`), gardée
// et tapée une fois ; celle qui arrive avant ou après va droit à la session, avec l'issue que l'appelant lit.
// Un dernier passage, la fenêtre fermée, prend ce qui a été gardé entre le dernier passage et la fermeture.
async function closeRestartWindow(ctx: Context, started: boolean): Promise<void> {
  try {
    if (started) await drainQueued(ctx);
  } finally {
    setRestarting(false);
  }
  if (started) await drainQueued(ctx, { tries: 1 });
}

// Le démarrage d'une session neuve, sous le verrou du Pilote.
async function startFresh(sessionCtx: Context, bypassPermissions: boolean): Promise<void> {
  let profile;
  try {
    profile = resolveProfile(readAgentSettings(), "pilot");
  } catch (e) {
    throw e instanceof ForgeError ? new PilotAgentSettings(e.message) : e;
  }
  try {
    requireAgentCredential(profile.agent);
  } catch (e) {
    throw e instanceof ForgeError ? new PilotAgentCredential(e.message) : e;
  }
  await startSession(sessionCtx, { name: CONTROL }, null, PILOT_INSTRUCTION, { cwd: "/workspace", permissionMode: bypassPermissions ? "bypassPermissions" : "auto", profile, keepMessages: true });
  noteFreshStart();
}

// La reprise de la session du Pilote quand ses consignes ont changé (T-31, T-62). Elle ne coupe jamais un
// tour, ni un échange avec l'humain (voir `inExchange`) : elle garde la session et le dit, la station lit
// `pilotStale` (le marqueur) et laisse le geste à l'humain (`forge pilot --fresh`). Les lignes que forge voulait
// lui taper pendant le départ sont gardées, puis tapées une fois à la session neuve.
// `changed` : cette convergence vient de changer les consignes. Elle attend alors la fin d'un tour en cours (un
// délai court et borné) et l'annonce. Sans `changed`, seul le marqueur d'une reprise gardée reste : un seul regard,
// pas d'attente, et rien n'est annoncé tant que le départ n'a pas lieu.
export const PILOT_UPDATE_WAIT_MS = 120_000;
export const PILOT_UPDATE_POLL_MS = 5_000;
// Un message de l'humain plus récent que cela fait de la session un échange en cours : une question posée, une
// décision pas encore écrite. Au-delà, la conversation est tenue pour finie.
export const EXCHANGE_IDLE_MS = 30 * 60_000;
export type UpdateOutcome = "started" | "restarted" | "kept" | "talking" | "gone" | "current";

// Faux quand rien ne prouve un échange. Vrai quand l'humain a écrit dans cette session depuis moins de
// EXCHANGE_IDLE_MS, et aussi quand la transcription ne se lit pas : un doute garde la session. Seul un instant
// traverse (le dernier message de l'humain), jamais un texte.
async function inExchange(ctx: Context, pid: number | undefined, nowMs: number): Promise<boolean> {
  if (!pid) return true;
  try {
    const reader = readFileSync(new URL("../../../../containers/control/src/pilot-transcript.ts", import.meta.url), "utf8");
    const script = reader + "\nconst t = readPilotTranscript(Number(process.argv[1]));\n" +
      "console.log(JSON.stringify({ current: t.current, human: t.messages.filter((m) => m.who === \"human\").map((m) => m.at).sort().pop() ?? null }));";
    const r = await execAsAgentArgv(ctx, CONTROL, ["node", "--input-type=module-typescript", "-e", script, String(pid)], { timeoutMs: 7_000 });
    if (r.code !== 0 || r.timedOut) return true;
    const seen = JSON.parse(r.stdout) as { current?: unknown; human?: unknown };
    // current:false = la session ne se relie pas au lanceur, ou a disparu pendant la lecture : la conversation
    // n'a pas pu être lue, donc un doute, et un doute garde la session.
    if (seen.current !== true) return true;
    if (seen.human === null) return false;
    const at = typeof seen.human === "string" ? Date.parse(seen.human) : NaN;
    return !Number.isFinite(at) || nowMs - at < EXCHANGE_IDLE_MS;
  } catch {
    return true;
  }
}

// Where the Pilot's session stands for a change that stops it (the passage of the control container behind the
// proxy): `absent` (nothing to cut), `rest` (idle, not told a moment ago, no exchange with the human), `talking`
// (at rest but the human wrote lately, or the conversation cannot be read), `working`. One look, no wait.
export async function pilotMoment(ctx: Context, now: () => number = Date.now): Promise<"absent" | "rest" | "working" | "talking"> {
  const info = await sessionInfo(ctx, CONTROL, 7_000);
  if (pilotSessionAbsent(info.state)) return "absent";
  if (!((info.state === "idle" || info.state === "done") && !toldRecently(now()))) return "working";
  return (await inExchange(ctx, info.pid, now())) ? "talking" : "rest";
}

export async function restartPilotForUpdate(
  ctx: Context, opts: { waitMs?: number; pollMs?: number; now?: () => number; changed?: boolean } = {},
): Promise<UpdateOutcome> {
  if ((await ensurePilot(ctx)) === "started") return "started";
  if (!pilotInstructionsStale()) return "current";
  const pollMs = opts.pollMs ?? PILOT_UPDATE_POLL_MS;
  const now = opts.now ?? Date.now;
  const changed = opts.changed ?? true;
  if (changed) ctx.out("The Pilot will restart: its instructions changed.");
  let talking = false;
  // Un nombre de regards, pas une horloge : chaque regard est un `hc get` borné, et le délai reste court.
  for (let looks = changed ? Math.max(1, Math.ceil((opts.waitMs ?? PILOT_UPDATE_WAIT_MS) / pollMs)) : 1; looks > 0; looks--) {
    const info = await sessionInfo(ctx, CONTROL, 7_000);
    // Absente ou illisible : rien à couper, mais rien à relancer ici non plus.
    if (pilotSessionAbsent(info.state)) return "gone";
    // L'état `idle` d'hc vient du programme (ses hooks), pas du Pilote, et se met à jour un instant après
    // une ligne tapée : une ligne toute récente ne laisse pas croire à un repos.
    const resting = (info.state === "idle" || info.state === "done") && !toldRecently(now());
    // Le repos ne dit pas que l'humain a fini : un Pilote qui attend une réponse est au repos.
    talking = resting && await inExchange(ctx, info.pid, now());
    if (resting && !talking) {
      if (!changed) ctx.out("The Pilot will restart: its instructions changed.");
      if (await restartAtRest(ctx, info)) {
        // Le mode choisi par l'humain ne se garde pas : une reprise automatique remet `auto`, et le dit.
        if (info.bypass) ctx.out("The Pilot was in bypass-permissions mode: the new session is in automatic mode. forge pilot --fresh --bypass-permissions starts it in the other again.");
        return "restarted";
      }
    }
    if (looks > 1) await (ctx.sleep ? ctx.sleep(pollMs) : new Promise<void>((r) => setTimeout(r, pollMs)));
  }
  return talking ? "talking" : "kept";
}

// La relance qui attend son tour (T-167) : appelée par le passage de l'orchestrateur quand aucune demande de dépôt n'attend et que
// la file des lignes est vide, jamais autrement. Elle ne relance que si la note est là, la session au repos (`idle` ou `done`,
// garde de 60 s passée) et l'humain n'y a pas écrit depuis EXCHANGE_IDLE_MS (un doute vaut « en échange »). Elle ne coupe jamais :
// `restartAtRest` regarde encore une fois sous le verrou. Les lignes arrivées entre-temps vont à la session neuve.
export async function restartPilotIfDue(ctx: Context, now: () => number = Date.now): Promise<"none" | "waiting" | "restarted"> {
  if (!pilotInstructionsStale()) return "none";
  const info = await sessionInfo(ctx, CONTROL, 7_000);
  if (pilotSessionAbsent(info.state) || !(info.state === "idle" || info.state === "done") || toldRecently(now())) return "waiting";
  if (await inExchange(ctx, info.pid, now())) return "waiting";
  return (await restartAtRest(ctx, info)) ? "restarted" : "waiting";
}

async function restartAtRest(ctx: Context, seen: Awaited<ReturnType<typeof sessionInfo>>): Promise<boolean> {
  let opened = false;
  let restarted = false;
  try {
    restarted = await withPilotLock(async () => {
      // Le marqueur d'abord : une ligne qui arrive à partir de là est gardée. Puis un dernier regard :
      // une ligne tapée avant lui a mis le Pilote au travail, et le départ n'a pas lieu.
      setRestarting(true);
      opened = true;
      const again = await sessionInfo(ctx, CONTROL, 7_000);
      if ((again.state !== "idle" && again.state !== "done") || again.pid !== seen.pid || again.address !== seen.address) return false;
      await startFresh(ctx, false);
      return true;
    }).catch((e) => {
      if (e instanceof PilotRefusal || e instanceof NoticeRefused) return false;
      throw e;
    });
  } finally {
    if (opened) await closeRestartWindow(ctx, restarted);
  }
  return restarted;
}

// Les lignes gardées pendant un départ : retirées du fichier avant d'être tapées (une fois), et
// remises seulement si la session ne les a pas reçues.
// Une session qui vient de démarrer n'accepte pas encore une ligne : quelques regards, puis la ligne reste
// gardée pour la session suivante.
export const DRAIN_TRIES = 12;
export const DRAIN_POLL_MS = 5_000;
async function drainQueued(ctx: Context, opts: { tries?: number; pollMs?: number } = {}): Promise<void> {
  for (const line of takeQueued()) {
    let result: SendResult | "changed" = "not told";
    for (let n = opts.tries ?? DRAIN_TRIES; n > 0 && (result === "not told" || result === "not running"); n--) {
      // Une erreur ne se retente pas : la ligne a pu être tapée, la retaper la doublerait.
      try { result = await sendNotice(ctx, line, undefined, undefined, true); } catch { result = "not told"; n = 0; }
      if ((result === "not told" || result === "not running") && n > 1) await (ctx.sleep ? ctx.sleep(opts.pollMs ?? DRAIN_POLL_MS) : new Promise<void>((r) => setTimeout(r, opts.pollMs ?? DRAIN_POLL_MS)));
    }
    if (result === "not told" || result === "not running" || result === "blocked") queueNotice(line);
  }
}

type SendResult = PilotDelivery | "blocked";

function receiverState(state: SessionState) {
  if (acceptsPilotInput(state)) return state;
  if (pilotSessionAbsent(state)) throw new NoticeRefused(undefined, "absent");
  if (state === "blocked") throw new NoticeRefused(undefined, "blocked");
  throw new NoticeRefused();
}

// Run the same bounded identity check as the transcript reader inside the control.
// On a starting retry, keep the original terminal, launcher and Claude conversation.
export function tellPilot(ctx: Context, notice: string): Promise<SendResult>;
export function tellPilot(ctx: Context, notice: string, conversation: string | undefined, expiresAt?: number): Promise<SendResult | "changed">;
export function tellPilot(ctx: Context, notice: string, conversation?: string, expiresAt?: number): Promise<SendResult | "changed"> {
  return sendNotice(ctx, notice, conversation, expiresAt, false);
}

// `direct` : la ligne va à la session sans passer par la fenêtre de relance (c'est `drainQueued` qui tape les
// lignes gardées : les garder encore les ferait tourner sans fin).
async function sendNotice(ctx: Context, notice: string, conversation: string | undefined, expiresAt: number | undefined, direct: boolean): Promise<SendResult | "changed"> {
  const budget = conversation !== undefined || expiresAt !== undefined ? pilotOperation(ctx, expiresAt) : undefined;
  const sessionCtx = budget?.bounded ?? ctx;
  const lookup = () => sessionInfo(sessionCtx, CONTROL, 7_000);
  let original: { address: string; pid: number; session: string } | undefined;
  async function destination(): Promise<NoticeTarget> {
    const before = await lookup();
    // A replacement may already be showing a dialog. Its UUID still identifies whose dialog it is.
    const checkBlocked = conversation !== undefined && before.state === "blocked";
    if (!checkBlocked) receiverState(before.state);
    const unavailable = new NoticeRefused(undefined, checkBlocked ? "blocked" : undefined);
    if (!before.pid || (!before.address && !checkBlocked)) throw unavailable;
    const reader = readFileSync(new URL("../../../../containers/control/src/pilot-transcript.ts", import.meta.url), "utf8");
    const script = reader + "\nconsole.log(JSON.stringify(sessionId(Number(process.argv[1])) ?? null));";
    const result = await execAsAgentArgv(sessionCtx, CONTROL, ["node", "--input-type=module-typescript", "-e", script, String(before.pid)], { timeoutMs: 7_000 });
    if (result.code !== 0 || result.timedOut) throw unavailable;
    let session: unknown;
    try { session = JSON.parse(result.stdout); } catch { throw unavailable; }
    if (!isConversationId(session)) throw unavailable;
    const id = session.toLowerCase();
    if (conversation !== undefined && id !== conversation.toLowerCase()) throw new NoticeRefused(undefined, "changed");
    if (checkBlocked || !before.address) throw unavailable;
    if (original && (original.pid !== before.pid || original.address !== before.address || original.session !== id)) throw new NoticeRefused();
    original = { pid: before.pid, address: before.address, session: id };
    const latest = await lookup();
    const state = receiverState(latest.state);
    if (latest.pid !== before.pid || latest.address !== before.address) throw new NoticeRefused();
    return { address: before.address, ifStatus: state === "done" ? undefined : state };
  }
  async function deliver(): Promise<SendResult | "changed"> {
    try {
      noteTold();
      await typeNotice(sessionCtx, CONTROL, notice, destination, budget?.remaining);
      return "told";
    } catch (error) {
      if (error instanceof PilotRefusal) throw error;
      if (!(error instanceof NoticeRefused)) return "unconfirmed";
      budget?.remaining(); // A lookup or a definitive hc refusal used the last of the budget.
      if (error.reason === "changed") return "changed";
      if (error.reason === "absent") return "not running";
      return error.reason === "blocked" ? "blocked" : "not told";
    }
  }
  budget?.remaining(); // A delayed SSH command must expire before taking the lock.
  // Pendant un départ, la ligne est acceptée et gardée pour la session neuve, qui la tape une fois : « told »,
  // pour que l'appelant ne la renvoie pas (elle serait tapée deux fois).
  if (!direct && conversation === undefined && restarting()) {
    queueNotice(notice);
    return "told";
  }
  return conversation === undefined ? deliver() : withPilotLock(deliver);
}
