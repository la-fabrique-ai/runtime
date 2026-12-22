// La session d'un exécuteur tourne dans le core hc de son container
// (DX 5, §5.8) : forge les pilote par `incus exec` avec un argv, jamais par un
// shell. Le texte d'une consigne arrive comme fichier, jamais dans un argv.
import type { Context, ExecResult } from "../../../../shared/src/system/context.ts";
import { ForgeError, inTime, mustSucceed } from "../../../../shared/src/system/context.ts";
import { configSet, execAsAgentArgv, incus, INSTANCE_CALL_MS, INSTANCE_OUTPUT_MAX, writeAsAgent } from "../incus/incus.ts";
import { missionTmpDir } from "./mission-tmp.ts";
import { profileArgs } from "../project/agents.ts";
import { CONTROL } from "../project/project.ts";
import type { AgentProfile } from "../../../../shared/src/config/agent.ts";

// Le profil de la session qui tourne (outil, modèle, effort), en JSON.
export const AGENT_PROFILE_KEY = "user.forge.agent";
import { egressAfterStart, egressBeforeStart } from "../egress/strict.ts";
import { acceptsPilotInput, type SessionState } from "../../../../shared/src/workstation-api/pilot-conversation.ts";
export type { SessionState } from "../../../../shared/src/workstation-api/pilot-conversation.ts";

// Le nom du terminal hc de l'agent, le même dans chaque container.
export const SESSION = "agent";
export const INSTRUCTION_PATH = "/home/aiuser/.forge/instruction.md";
// Les étiquettes par lesquelles Herdr App range un terminal (guide de l'app,
// `~/.config/herdr-app/AGENTS.md`, « The model »).
const HERDR_SPACE_LABEL = "herdr.space";
const HERDR_TAB_LABEL = "herdr.tab";

// Où hc cherche son core : le dossier d'exécution de l'utilisateur, que
// systemd crée au démarrage (lingering). Les deux chemins qui mènent à hc, le
// nôtre (hcArgv) et celui de Herdr App (`forge hc-exec`), donnent les mêmes
// variables : sans elles, hc se replie sur `~/.local/state` et démarre un second
// core, que l'autre chemin ne voit pas.
export const HC_RUNTIME_DIR = "/run/user/1001";
export const HC_ENV: Record<string, string> = {
  XDG_RUNTIME_DIR: HC_RUNTIME_DIR,
  DBUS_SESSION_BUS_ADDRESS: `unix:path=${HC_RUNTIME_DIR}/bus`,
};

// `hc` en tant qu'aiuser, dans /workspace, avec ce qu'il faut pour joindre son
// core (le bus de session de l'utilisateur) sans passer par un shell de login.
export function hcArgv(container: string, args: string[], clientTimeoutMs?: number): string[] {
  return incus("exec", container,
    "--user", "1001", "--group", "1001", "--cwd", "/workspace",
    "--env", "HOME=/home/aiuser",
    ...Object.entries(HC_ENV).flatMap(([k, v]) => ["--env", `${k}=${v}`]),
    "--", ...(clientTimeoutMs === undefined ? [] : ["timeout", "--signal=KILL", `${clientTimeoutMs / 1000}s`]), "hc", ...args);
}

// `lost` : un terminal `agent` vivant dont le programme n'est pas forge-agent
// (hc en garde un et le relance en shell après un redémarrage de la VM) : ce
// n'est pas une session, rien n'y est livré. `blocked` : l'agent attend une
// réponse à son écran (l'écran de confiance de Claude Code, une question) ;
// il vit, mais n'avance plus sans l'humain.

// Une session vivante est un terminal `agent` dont le programme est forge-agent
// et qui a un statut d'agent.
export const isLive = acceptsPilotInput;

// Seul not_found de `hc get agent` établit l’absence de terminal. Un
// terminal dont le programme est sorti reste listé par hc (`"state":"finished"`,
// sans statut) : c'est une session morte, `exited`, pas un état inconnu.
// `timeoutMs` : un `hc get` qui ne répond pas à temps vaut `unknown`, jamais
// `none` (l'API de projet, dont le statut ne doit pas se figer).
export async function sessionState(ctx: Context, container: string, opts: { timeoutMs?: number } = {}): Promise<SessionState> {
  return (await sessionInfo(ctx, container, opts.timeoutMs)).state;
}

// Borné (#347) : sans `timeoutMs`, INSTANCE_CALL_MS. Un délai dépassé revient
// dans le résultat (`timedOut`), que l'appelant tranche comme avant. Une réponse
// trop grande revient dans le résultat quand l'appelant a donné sa borne (une
// sonde lit alors « unknown » pour cet exécuteur seul), et est un refus sinon.
// `untimed` : seule exception, un avis tapé au Pilote sans budget (le contrôle,
// jamais un exécuteur), qui attend la fin du brouillon de l'humain ou du tour en
// cours ; sa sortie reste bornée.
const execMaybeTimed = async (ctx: Context, argv: string[], timeoutMs: number | undefined, untimed = false): Promise<ExecResult> => {
  const time = untimed && timeoutMs === undefined ? {} : { timeoutMs: timeoutMs ?? INSTANCE_CALL_MS };
  const r = await ctx.exec(argv, { ...time, maxOutputBytes: INSTANCE_OUTPUT_MAX });
  if (r.tooLarge && timeoutMs === undefined) throw new ForgeError(`hc ${argv[argv.indexOf("hc") + 1] ?? ""} in ${argv[argv.indexOf("exec") + 1]} answered more than its bound: stopped`);
  return r;
};

export async function sessionInfo(
  ctx: Context, container: string, timeoutMs?: number,
): Promise<{ state: SessionState; exitCode: unknown; liveAgent?: boolean; pid?: number; address?: string; timedOut?: boolean; errored?: boolean; bypass?: boolean }> {
  const r = await execMaybeTimed(ctx, hcArgv(container, ["get", SESSION]), timeoutMs);
  if (r.timedOut) return { state: "unknown", exitCode: null, timedOut: true };
  if (r.code !== 0) {
    if (r.code === 3) {
      try {
        if (JSON.parse(r.stderr.trim() || r.stdout).error?.kind === "not_found") return { state: "none", exitCode: null };
      } catch { /* An unrecognised error is not proof of absence. */ }
    }
    return { state: "unknown", exitCode: null };
  }
  try {
    const t = JSON.parse(r.stdout) as { state?: unknown; exit_code?: unknown; argv?: unknown; address?: unknown; pid?: number; status?: { state?: unknown } | null };
    if (t.state === "finished") return { state: "exited", exitCode: t.exit_code };
    if (t.state !== "live") return { state: "unknown", exitCode: null };
    // Sans programme lisible, rien ne prouve que c'est forge-agent.
    const program = Array.isArray(t.argv) && typeof t.argv[0] === "string" ? t.argv[0].split("/").pop() : undefined;
    if (program !== "forge-agent") return { state: "lost", exitCode: null };
    const state = t.status?.state;
    const known = acceptsPilotInput(state) || state === "blocked";
    const pid = typeof t.pid === "number" && Number.isSafeInteger(t.pid) && t.pid > 0 ? t.pid : undefined;
    const address = typeof t.address === "string" && /^t[0-9a-z]{1,16}$/.test(t.address) ? t.address : undefined;
    // `error` : hc donne l'état de l'agent (statut structuré, jamais un texte de l'écran). Sur le fil du
    // Pilote il reste `unknown` (SESSION_STATES ne change pas) ; seul le statut des exécuteurs le dit (T-78).
    return { state: known ? state : "unknown", exitCode: null, liveAgent: true, pid, address, ...(state === "error" && { errored: true }),
      // Le mode de la session, lu dans ses arguments : jamais pour décider, seulement pour dire ce qu'une reprise change.
      ...(Array.isArray(t.argv) && (t.argv as unknown[]).some((a, i, all) => a === "--permission-mode" && all[i + 1] === "bypassPermissions") && { bypass: true }) };
  } catch {
    return { state: "unknown", exitCode: null };
  }
}

// Un agent qui meurt au démarrage (une option refusée, un token absent) se dit
// tout de suite, plutôt qu'un « Assigned » trompeur : quelques regards pendant
// environ 3 s. Un statut (OSC 7501) montre que l'agent a démarré ; sans statut
// ni sortie au bout du délai, rien ne prouve un échec.
const STARTUP_LOOKS = 6;
const STARTUP_STEP_MS = 500;

async function requireStarted(ctx: Context, container: string, timeoutMs?: number): Promise<void> {
  const sleep = ctx.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let i = 0; i < STARTUP_LOOKS; i++) {
    await sleep(STARTUP_STEP_MS);
    const s = await sessionInfo(ctx, container, timeoutMs);
    if (s.timedOut) throw new ForgeError(`hc get in ${container} timed out after ${(timeoutMs ?? 0) / 1000} s`);
    if (s.state === "exited") {
      const code = typeof s.exitCode === "number" ? String(s.exitCode) : "unknown";
      throw new ForgeError(`${container}'s agent stopped as soon as it started (exit code ${code}). ` +
        "Read its screen in the forge space of its Herdr App machine, or with hc read <machine>/agent from your machine.");
    }
    // `blocked` : l'agent a démarré et attend à son écran ; l'orchestrateur et
    // `forge team status` le signalent.
    if (isLive(s.state) || s.state === "blocked") return;
  }
}

// Le mode de permission d'une session : `auto` pour le Pilote, qui parle à
// l'humain ; `bypassPermissions` pour un exécuteur, que son container isole.
export type PermissionMode = "auto" | "bypassPermissions";

// A start that failed after its first operation on the terminal may already
// have replaced the session. Egress precondition failures precede that point.
export class SessionStartUnconfirmed extends ForgeError {}

// Une session neuve : l'ancienne (s'il y en a une) est tuée et retirée, la
// consigne est poussée comme fichier, puis `hc run` lance forge-agent, qui la
// lit et la donne à claude comme premier message. `task` est le nom de la
// branche, ou null pour une tâche sans branche ; le marqueur `--forge-task` suit
// la forme `<container>-<tâche>` que `forge list` et `forge stop` lisent.
// `cwd` : le dossier où l'agent travaille, le clone d'un dépôt
// (/workspace/<nom>) pour un exécuteur, /workspace par défaut.
// `timeoutMs` : chaque appel hc ou incus qui suit l'egress a ce délai (l'API,
// dans sa file) ; dépassé, c'est un refus qui nomme l'étape.
// `permissionMode` : le mode de la session, `auto` par défaut.
export async function startSession(
  ctx: Context, m: { name: string }, task: string | null, instruction: string,
  opts: { cwd?: string; timeoutMs?: number; permissionMode?: PermissionMode; profile?: AgentProfile; sessionId?: string; resumeId?: string; keepMessages?: boolean } = {},
): Promise<void> {
  if (opts.sessionId !== undefined && opts.resumeId !== undefined) throw new ForgeError("a session either starts with its id or resumes one, not both");
  const t = opts.timeoutMs;
  const hc = (step: string, args: string[]) => inTime(`${step} in ${m.name}`, t ?? INSTANCE_CALL_MS, execMaybeTimed(ctx, hcArgv(m.name, args), t));
  const mode = await egressBeforeStart(ctx, m.name);
  await egressAfterStart(ctx, m.name, mode);
  try {
    // Leur échec est sans importance : il n'y avait peut-être pas de session.
    await hc("hc kill", ["kill", SESSION]);
    await hc("hc rm", ["rm", SESSION]);
    // Les messages en attente du Pilote sont gardés (T-31) : la session neuve les lit, une fois. Un exécuteur
    // neuf repart de zéro.
    if (!opts.keepMessages) await clearMessages(ctx, m.name, { timeoutMs: t });
    // En aiuser, le texte sur stdin : root n'écrit pas dans le home de l'agent.
    await mustSucceed("write the instruction", inTime(`write the instruction in ${m.name}`, t,
      writeAsAgent(ctx, m.name, INSTRUCTION_PATH, instruction, { timeoutMs: t })));
    const marker = `${m.name}-${task ?? "session"}`;
    await mustSucceed("hc run", hc("hc run", [
      "run", "--bg", "--name", SESSION, "--cwd", opts.cwd ?? "/workspace",
      // Herdr App ne montre que les terminaux étiquetés par un espace et un
      // onglet ; des ids qu'il ne connaît pas deviennent un espace et un onglet
      // neufs. Les mêmes ids à chaque tâche : la session suivante retombe au
      // même endroit.
      "--label", `${HERDR_SPACE_LABEL}=forge`, "--label", `${HERDR_TAB_LABEL}=agent`,
      // L'ordre que forge-agent lit : --forge-task, puis --instruction-file, puis
      // l'outil choisi (--forge-agent…), puis les arguments de claude.
      "forge-agent", "--forge-task", marker, "--instruction-file", INSTRUCTION_PATH,
      // Un exécuteur (une tâche) a son dossier temporaire (T-77) ; le Pilote garde le /tmp.
      // Le marqueur d'exécuteur : forge-agent lui seul pose la variable qui coupe les questions de Claude Code (T-77.4).
      ...(task !== null ? ["--forge-executor", "--forge-tmpdir", missionTmpDir(task)] : []),
      ...(opts.profile ? profileArgs(opts.profile, { mission: task !== null }) : []), "--permission-mode", opts.permissionMode ?? "auto",
      // Claude Code seulement : la conversation a l'id que l'hôte a choisi, d'où sa transcription connue (agent-usage.ts).
      ...(opts.sessionId ? ["--session-id", opts.sessionId] : []),
      // Claude Code seulement : la conversation d'avant une pause (container-api/pause.ts), reprise par son id.
      ...(opts.resumeId ? ["--resume", opts.resumeId] : []),
    ]));
    await requireStarted(ctx, m.name, t);
    // Ce qui tourne, pour forge team status et la console : jamais lu pour décider.
    if (opts.profile) await configSet(ctx, m.name, AGENT_PROFILE_KEY, JSON.stringify(opts.profile), { timeoutMs: t }).catch(() => {});
  } catch (error) {
    throw new SessionStartUnconfirmed((error as Error).message);
  }
}

export const MESSAGES_DIR = "/home/aiuser/.forge/messages";
// hc refuse un envoi tant que la sortie du terminal n'a pas fini de bouger :
// une dizaine de regards d'une seconde, puis un refus clair.
export const PILOT_OPERATION_MS = 120_000;
const SEND_ATTEMPTS = 10;
const SEND_WAIT_MS = 1000;

// Les messages ne valent que pour la session qui les a reçus : `assign` et
// `release` vident le dossier. Un échec est sans importance (il peut ne pas
// exister) : il ne doit pas arrêter une assignation.
export async function clearMessages(ctx: Context, container: string, opts: { timeoutMs?: number } = {}): Promise<void> {
  await inTime(`clearing the messages of ${container}`, opts.timeoutMs,
    execAsAgentArgv(ctx, container, ["find", MESSAGES_DIR, "-mindepth", "1", "-delete"], opts));
}

// Vrai d'un exécuteur jamais assigné comme d'un exécuteur libéré (`release`
// arrête sa session).
export const NO_SESSION = "has no live session: an executor has one from the moment it is given a mission until it is released";

// Arrête la session sans retirer le terminal : l'humain peut relire la session
// terminée dans Herdr App, et le prochain `assign` la remplace (startSession).
// `timeoutMs` : dépassé, un refus qui nomme l'étape (l'appelant décide s'il le
// tient pour un simple avertissement).
export async function stopSession(ctx: Context, container: string, opts: { timeoutMs?: number } = {}): Promise<boolean> {
  const r = await inTime(`hc kill in ${container}`, opts.timeoutMs ?? INSTANCE_CALL_MS, execMaybeTimed(ctx, hcArgv(container, ["kill", SESSION]), opts.timeoutMs));
  return r.code === 0;
}

// Interrompt le tour en cours de la session (`hc interrupt` : la touche d'arrêt, esc pour un programme qui
// dit son statut, sinon ctrl+c ; il n'escalade jamais et ne tue rien). `hc` regarde `watchSeconds` s ce qui
// change, puis dit : `stopped` (le programme a cessé de travailler), `exited`, `still_working` (rien n'a
// changé à temps) ou `unknown` (il ne dit pas son statut). Null : hc n'a rien pu dire (pas de terminal vivant,
// réponse illisible, délai dépassé) ; l'appelant ne tape alors rien et passe à l'étape suivante.
export type InterruptOutcome = "stopped" | "exited" | "still_working" | "unknown";
const INTERRUPT_OUTCOMES: readonly string[] = ["stopped", "exited", "still_working", "unknown"];
export const INTERRUPT_WATCH_S = 5;

export async function interruptSession(ctx: Context, container: string, opts: { timeoutMs?: number } = {}): Promise<InterruptOutcome | null> {
  const timeoutMs = opts.timeoutMs ?? (INTERRUPT_WATCH_S + 10) * 1000;
  const r = await execMaybeTimed(ctx, hcArgv(container, ["interrupt", "--json", "--timeout", String(INTERRUPT_WATCH_S), SESSION], timeoutMs), timeoutMs);
  if (r.timedOut || r.code !== 0) return null;
  try {
    const outcome = (JSON.parse(r.stdout) as { outcome?: unknown }).outcome;
    return typeof outcome === "string" && INTERRUPT_OUTCOMES.includes(outcome) ? (outcome as InterruptOutcome) : null;
  } catch {
    return null;
  }
}

// Tape une ligne que forge a écrite dans la session `agent` du container : un
// seul élément d'argv, jamais un shell. Rend le numéro de tour de hc.
export interface NoticeTarget { address: string; ifStatus?: "idle" | "working" }
export class NoticeRefused extends ForgeError {
  readonly reason: "absent" | "blocked" | "changed" | undefined;
  constructor(message?: string, reason?: "absent" | "blocked" | "changed") {
    super(message);
    this.reason = reason;
  }
}

export async function typeNotice(ctx: Context, container: string, notice: string,
  destination: () => Promise<NoticeTarget> = async () => ({ address: SESSION }),
  remainingMs?: () => number): Promise<number> {
  const sleep = ctx.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 1; ; attempt++) {
    const { address, ifStatus } = await destination();
    const args = ["send", "--json", ...(ifStatus ? ["--if", ifStatus] : []), ...(notice.startsWith("-") ? ["--"] : []), address, notice];
    const timeoutMs = remainingMs?.();
    // Bound both the host Incus process and the hc client running inside the control.
    const r = await execMaybeTimed(ctx, hcArgv(container, args, timeoutMs), timeoutMs, container === CONTROL);
    if (r.timedOut || (timeoutMs !== undefined && (r.code === 124 || r.code === 137))) {
      throw new ForgeError(`delivery to ${container} timed out before acknowledgment`);
    }
    if (r.code === 0) return sentTurn(container, r.stdout);
    const why = hcError(r);
    if (why.includes("has finished")) throw new NoticeRefused(`${container} ${NO_SESSION}`, "absent");
    if (why.includes("is still starting") && attempt < SEND_ATTEMPTS) {
      await sleep(SEND_WAIT_MS);
      continue;
    }
    const message = `delivery to ${container} failed: ${why || `exit code ${r.code}`}`;
    if (r.code === 3 || r.code === 11) throw new NoticeRefused(message, "absent");
    if (r.code === 9) throw new NoticeRefused(message, "blocked");
    if (r.code === 10 || why.includes("is still starting")) throw new NoticeRefused(message);
    throw new ForgeError(message);
  }
}

// Ce que hc écrit vient de l'instance : sa longueur dans un refus est celle de l'hôte.
const ERROR_LINE_MAX = 500;
const firstLine = (s: string) => (s.trim().split("\n")[0] ?? "").slice(0, ERROR_LINE_MAX);

// Avec --json, hc écrit son erreur sur stdout, en JSON
// (`{"error":{"kind":"finished","message":"t2 has finished"}}`, code 11) ; sans,
// c'est une ligne sur stderr. Le message se lit des deux façons.
function hcError(r: ExecResult): string {
  try {
    const message = (JSON.parse(r.stdout) as { error?: { message?: unknown } }).error?.message;
    if (typeof message === "string") return firstLine(message);
  } catch {
    // Pas du JSON : la ligne de stderr.
  }
  return firstLine(r.stderr);
}

// La réponse de `hc send --json` (`hc schema`, SendResult) : le numéro de tour.
function sentTurn(container: string, stdout: string): number {
  try {
    const turn = (JSON.parse(stdout) as { turn?: unknown }).turn;
    if (typeof turn === "number") return turn;
  } catch {
    // Traité comme une réponse illisible, plus bas.
  }
  throw new ForgeError(`delivery to ${container} failed: hc send answered something forge cannot read`);
}
