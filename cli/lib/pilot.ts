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
import { withMissionLock } from "./api/mission-lock.ts";
import { apiDataDir } from "./paths.ts";
import { ForgeError, type Context } from "./context.ts";
import { readAgentSettings, resolveProfile } from "./agent-settings.ts";
import { requireAgentCredential } from "./commands/provision.ts";
import { NoticeRefused, PILOT_OPERATION_MS, sessionInfo, startSession, typeNotice, type NoticeTarget } from "./hc-session.ts";
import { execAsAgentArgv } from "./incus.ts";
import { acceptsPilotInput, pilotSessionAbsent, type SessionState } from "./pilot-conversation.ts";
import { hostUptimeMs } from "./pilot-deadline.ts";
import { PILOT_SEND_REFUSALS, type PilotSendRefusal } from "./pilot-diagnostics.ts";
import type { PilotDelivery } from "./pilot-diagnostics.ts";
import { isConversationId } from "./pilot-conversation.ts";
import { CONTROL } from "./project.ts";

export const PILOT_INSTRUCTION = "[forge] You are the Pilot of this project. Read /workspace/notes.md if it exists; if it says nothing of this human and there is no ticket, this is your first meeting (your prompt says how to start it); then wait for the human.";

export class PilotRefusal extends ForgeError {
  // Le code et la phrase, séparés pour le protocole d'un écran (cli/lib/rpc/pilot.ts).
  readonly code: PilotSendRefusal;
  readonly detail: string;
  constructor(code: PilotSendRefusal, message: string = PILOT_SEND_REFUSALS[code]) {
    super(`${code}: ${message}`);
    this.code = code;
    this.detail = message;
  }
}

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
export async function ensurePilot(ctx: Context, opts: { fresh?: boolean; bypassPermissions?: boolean; expiresAt?: number; confirmRunning?: boolean } = {}): Promise<"started" | "running"> {
  if (opts.bypassPermissions && !opts.fresh) throw new ForgeError("--bypass-permissions only goes with --fresh: the mode is chosen when the session starts");
  const budget = opts.fresh || opts.expiresAt !== undefined
    ? startupBudget(ctx, opts.expiresAt)
    : undefined;
  const sessionCtx = budget?.bounded ?? ctx;
  budget?.remaining();
  if (!opts.fresh && await running(ctx, { budget, timeoutMs: 7_000, confirmRunning: opts.confirmRunning })) return "running";
  budget?.remaining();
  return withPilotLock(async () => {
    if (!opts.fresh && await running(ctx, { budget, confirmRunning: opts.confirmRunning })) return "running";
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
    await startSession(sessionCtx, { name: CONTROL }, null, PILOT_INSTRUCTION, { cwd: "/workspace", permissionMode: opts.bypassPermissions ? "bypassPermissions" : "auto", profile });
    return "started";
  }, budget === undefined);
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
export async function tellPilot(ctx: Context, notice: string, conversation?: string, expiresAt?: number): Promise<SendResult | "changed"> {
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
    const reader = readFileSync(new URL("./pilot-transcript.ts", import.meta.url), "utf8");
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
  return conversation === undefined ? deliver() : withPilotLock(deliver);
}
