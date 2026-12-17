// Les verbes du Pilote (le protocole d'un écran, §4), déplacés de `forge pilot` :
// chacun rend ses données ou lève une RpcError. `expiresAt` est sur l'horloge de
// l'hôte (son uptime), comme ensurePilot et tellPilot la prennent.
import { existsSync, readFileSync } from "node:fs";
import { ForgeError, type Context } from "../../../shared/src/system/context.ts";
import { SessionStartUnconfirmed, sessionInfo } from "../services/sessions/hc-session.ts";
import { execAsAgentArgv, instanceStatus } from "../services/incus/incus.ts";
import { ensurePilot, PilotAgentCredential, PilotAgentSettings, PilotDeadlineExpired, pilotRunning, PilotRefusal, tellPilot } from "../services/sessions/pilot.ts";
import { acceptsPilotInput, pilotSessionAbsent, type SessionState } from "../../../shared/src/workstation-api/pilot-conversation.ts";
import { hostUptimeMs } from "../services/sessions/pilot-deadline.ts";
import { checkPilotMessage } from "../../../shared/src/workstation-api/pilot-checks.ts";
import { isBriefName } from "../../../shared/src/workstation-api/briefs-archive.ts";
import type { PilotSendRefusal } from "../../../shared/src/workstation-api/pilot-diagnostics.ts";
import { pilotConversation } from "../../../shared/src/workstation-api/pilot-reading.ts";
import { isConversationId } from "../../../shared/src/workstation-api/pilot-conversation.ts";
import { printableText } from "../../../shared/src/safe-text/printable.ts";
import type { ProjectConfig } from "../../../shared/src/config/project-config.ts";
import { CONTROL, refreshOriginMirror, repoOriginMirror } from "../services/project/project.ts";
import { mirrorRefreshedAt } from "../services/git/mirror-age.ts";
import { pushedNote } from "../services/project/pushed.ts";
import { cloneDir } from "../../../shared/src/config/project-config.ts";
import { RpcError, type ErrorCode, type Warning } from "../../../shared/src/workstation-api/envelope.ts";
import type { Params, Result } from "../../../shared/src/workstation-api/verbs.ts";
import { refusalCode } from "./control.ts";

// Le code d'un refus du Pilote : son nom, `_` écrit `-`.
const refusal = (code: PilotSendRefusal): ErrorCode => code.replaceAll("_", "-") as ErrorCode;
const fromRefusal = (e: PilotRefusal) => new RpcError(refusal(e.code), e.detail);

// Les clones du Pilote restent sinon au commit de leur création : chacun, en
// aiuser, va chercher son origine (le miroir que l'on vient de rafraîchir) et
// se place, détaché, sur origin/HEAD. Le Pilote ne commite pas dans ces clones.
// Un échec est un avertissement : le Pilote lit alors un code plus ancien.
const CLONE_MS = 60_000;
export async function refreshPilotClones(
  ctx: Context, repos: string[], warn: (w: Warning) => void = (w) => ctx.err(`WARNING: ${w.message}`),
): Promise<void> {
  for (const repo of repos) {
    const dir = cloneDir(repo);
    for (const args of [["fetch", "origin"], ["checkout", "--detach", "origin/HEAD"]]) {
      const r = await execAsAgentArgv(ctx, CONTROL, ["git", "-C", dir, ...args], { timeoutMs: CLONE_MS });
      if (r.timedOut || r.code !== 0) {
        const why = r.timedOut ? `timed out after ${CLONE_MS / 1000} s` : r.stderr.trim().split("\n")[0] || `exit code ${r.code}`;
        warn({ code: "pilot-clone-stale", message: `the Pilot's clone ${dir} was not brought up to date (git ${args[0]}: ${why}): it reads older code.` });
        break;
      }
    }
  }
}

// Seule l'ouverture d'un ticket rafraîchit les miroirs : l'hôte lit ceux qui ont une clé de déploiement (ou,
// transmis, l'agent SSH de l'humain pour les autres) ; un dépôt qu'il ne peut pas rafraîchir est un
// avertissement `pilot-mirror-stale` avec la date de son dernier rafraîchissement, un refus seulement sans aucun miroir.
const TICKET_MS = 15_000;
async function refreshForTicket(ctx: Context, id: string, project: ProjectConfig, warn: (w: Warning) => void): Promise<void> {
  const r = await execAsAgentArgv(ctx, CONTROL, ["forge-team", "ticket", id, "--json"], { timeoutMs: TICKET_MS });
  if (r.timedOut || r.code !== 0) {
    const why = r.timedOut ? `no answer from the control container in ${TICKET_MS / 1000} s` : r.stderr.trim().split("\n")[0] || `exit code ${r.code}`;
    // forge-team écrit sa ligne de refus sur stdout avec --json ; un plus ancien, sa phrase seule.
    let code: ErrorCode = r.code === 1 ? "refused" : "control-unreachable";
    if (r.code === 1) {
      try {
        const reply = JSON.parse(r.stdout.split("\n")[0] ?? "") as Record<string, unknown>;
        if (reply.ok === false) code = refusalCode(reply);
      } catch {
        // La phrase seule.
      }
    }
    throw new RpcError(code, `ticket ${id}: ${printableText(why)}`);
  }
  // Décision 84 : un ticket préparé sur un écran, jusqu'à son lancement, ne s'ouvre
  // pas dans le terminal. Un contrôle d'avant le lot 4 ne dit aucune préparation.
  let phase: unknown = null;
  try {
    phase = (JSON.parse(r.stdout) as { preparation?: { phase?: unknown } | null }).preparation?.phase ?? null;
  } catch {
    throw new RpcError("control-unreachable", `ticket ${id}: the control container answered something that is not JSON`);
  }
  if (phase !== null && phase !== "launched") {
    throw new RpcError("refused", `${id} is prepared on a screen (phase ${typeof phase === "string" ? phase : "unknown"}): the ticket goes on there; ` +
      "the Pilot's terminal stays open in Herdr App to talk it over");
  }
  for (const repo of Object.keys(project.repositories)) {
    const mirror = repoOriginMirror(repo);
    // Niveau 2 : la machine de l'humain pousse ce miroir avant l'ouverture ; l'hôte n'en lit rien. Sans
    // miroir, rien à lire : refus. Un miroir qui existe (même vide, noté par `receive init`, ou resté sur
    // sa dernière poussée) s'ouvre en retard, avec la date de sa dernière poussée reçue.
    const pushed = pushedNote(project, repo);
    if (pushed !== null) {
      if (!existsSync(mirror)) {
        throw new RpcError("refused", `${repo} has no mirror yet: nothing of it was pushed by your machine. Run forge sync from your machine.`);
      }
      if (pushed.pushedAt === null) {
        warn({ code: "pilot-mirror-stale", message: `${repo} is not up to date: nothing pushed by your machine yet; last refreshed never` });
      }
      continue;
    }
    try {
      await refreshOriginMirror(ctx, project, repo, warn);
    } catch (e) {
      if (!(e instanceof ForgeError)) throw e;
      // Aucun miroir : rien à lire, le Pilote ne s'ouvre pas. Un miroir en retard : il s'ouvre, et le dit.
      if (!existsSync(mirror)) throw new RpcError("refused", e.message);
      const why = printableText(e.message.split("\n")[0] ?? "");
      warn({ code: "pilot-mirror-stale", message: `${repo} is not up to date: ${why}; last refreshed ${mirrorRefreshedAt(mirror) ?? "never"}` });
    }
  }
}

// La session du Pilote, sondée ou lancée : un délai écoulé est `timeout`, un outil sans
// login ou des réglages illisibles leur code, une session que l'on ne peut pas vérifier
// `control-unreachable`.
async function probe<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof RpcError || e instanceof SessionStartUnconfirmed || !(e instanceof ForgeError)) throw e;
    // Ce que l'humain répare : le login de l'outil (le message garde la commande), les réglages.
    if (e instanceof PilotAgentCredential) throw new RpcError("pilot-agent-credential", e.message);
    if (e instanceof PilotAgentSettings) throw new RpcError("agent-settings", e.message);
    throw new RpcError(e instanceof PilotDeadlineExpired ? "timeout" : "control-unreachable", e.message);
  }
}

export type PilotOpening = { id?: string; brief?: string; fresh?: boolean; atRest?: boolean; bypassPermissions?: boolean };

// Le cœur de forge pilot : la session du Pilote sur un ticket, sur un brief, ou sur
// rien. `running` : une session tournait déjà et rien d'autre n'était demandé.
// Les avertissements des miroirs et des clones vont à `warn`, chacun sous son code.
export async function openPilot(
  ctx: Context, p: ProjectConfig, o: PilotOpening, expiresAt: number | undefined, warn: (w: Warning) => void,
): Promise<{ running: true } | { running: false; session: "started" | "running" | "waiting"; cut?: SessionState }> {
  if (o.brief !== undefined && !isBriefName(o.brief)) throw new RpcError("usage", `${o.brief} is not a brief, such as product/first-brief.md`);
  if (expiresAt !== undefined && hostUptimeMs() >= expiresAt) throw new RpcError("timeout", new PilotDeadlineExpired().message);
  const onlyStart = !o.id && !o.brief && !o.fresh;
  if (onlyStart && await probe(() => pilotRunning(ctx, expiresAt))) return { running: true };
  if (o.id) await refreshForTicket(ctx, o.id, p, warn);
  await refreshPilotClones(ctx, Object.keys(p.repositories), warn);
  // Le geste en doute : l'ouverture d'un ticket, ou le démarrage (avec ou sans brief).
  const unconfirmed: ErrorCode = o.id ? "pilot-open-unconfirmed" : "pilot-start-unconfirmed";
  let session: "started" | "running" | "waiting";
  let cut: SessionState | undefined;
  try {
    session = await probe(() => ensurePilot(ctx, { fresh: o.fresh, atRest: o.atRest, bypassPermissions: o.bypassPermissions, expiresAt, confirmRunning: onlyStart, cut: (state) => { cut = state; } }));
  } catch (error) {
    if (!(error instanceof SessionStartUnconfirmed)) throw error;
    const retry = o.id ? "opening the ticket again" : "trying again";
    throw new RpcError(unconfirmed, `The Pilot session may have been replaced. Check its terminal before ${retry}. ${error.message}`);
  }
  if (onlyStart && session === "running") return { running: true };
  if (session === "waiting") return { running: false, session };
  const notice = o.id ? `[forge] ticket ${o.id}: the human opens it with you`
    : o.brief ? `[forge] brief ${o.brief}: the human wrote what they want to build; read it and start with them` : undefined;
  if (notice !== undefined) {
    let delivery;
    try {
      delivery = await tellPilot(ctx, notice, undefined, expiresAt);
    } catch (error) {
      if (!(error instanceof PilotRefusal)) throw error;
      delivery = "not told" as const;
    }
    if (delivery !== "told") {
      if (session === "running" && delivery !== "unconfirmed") {
        const code: ErrorCode = delivery === "not running" ? "pilot-session-absent" : delivery === "blocked" ? "pilot-session-blocked" : "pilot-session-unavailable";
        throw new RpcError(code, `could not confirm the Pilot session to receive the ${o.id ? "ticket" : "brief"}`);
      }
      throw new RpcError(unconfirmed, o.id ? "Ticket opening unconfirmed. Check the Pilot terminal before opening the ticket again."
        : "Brief delivery unconfirmed. Check the Pilot terminal before sending it again.");
    }
  }
  return { running: false, session, ...(cut !== undefined ? { cut } : {}) };
}

export async function pilotStart(ctx: Context, p: ProjectConfig, params: Params<"pilot.start">, expiresAt: number): Promise<Result<"pilot.start">> {
  const warnings: Warning[] = [];
  if (params.atRest && (!params.fresh || params.brief !== undefined)) throw new RpcError("usage", "atRest goes with fresh, and with no brief: it asks for the new session at the Pilot's next pause");
  const r = await openPilot(ctx, p, { brief: params.brief, fresh: params.fresh, atRest: params.atRest }, expiresAt, (w) => warnings.push(w));
  const waiting = !r.running && r.session === "waiting";
  return { running: r.running, ...(waiting ? { waiting: true } : {}), ...(warnings.length > 0 ? { warnings } : {}) };
}

export async function pilotOpen(ctx: Context, p: ProjectConfig, params: Params<"pilot.open">, expiresAt: number): Promise<Result<"pilot.open">> {
  const warnings: Warning[] = [];
  await openPilot(ctx, p, { id: params.id, fresh: params.fresh }, expiresAt, (w) => warnings.push(w));
  return warnings.length > 0 ? { warnings } : {};
}

// Un message de l'humain, tapé dans la session du Pilote ; `conversation` : seulement
// si la conversation est encore celle-là.
export async function pilotSend(ctx: Context, params: Params<"pilot.send">, expiresAt: number | undefined): Promise<Result<"pilot.send">> {
  let delivery;
  try {
    if (params.conversation !== undefined && !isConversationId(params.conversation)) throw new PilotRefusal("pilot_conversation_invalid");
    checkPilotMessage(params.text);
    delivery = await tellPilot(ctx, params.text, params.conversation, expiresAt);
  } catch (e) {
    if (e instanceof PilotRefusal) throw fromRefusal(e);
    throw e;
  }
  if (delivery === "told") return {};
  if (delivery === "unconfirmed") throw new RpcError("pilot-send-unconfirmed", "Message delivery unconfirmed. Check the Pilot conversation.");
  const code = { changed: "pilot_conversation_changed", "not running": "pilot_session_absent", blocked: "pilot_session_blocked", "not told": "pilot_session_unavailable" } as const;
  throw fromRefusal(new PilotRefusal(code[delivery]));
}

export const pilotMessages = async (ctx: Context): Promise<Result<"pilot.messages">> => shown(await readPilotMessages(ctx));

// La conversation du Pilote, lue en aiuser dans le contrôle, telle que la ligne
// `version: 1` d'aujourd'hui. Une session absente, ou remplacée pendant la lecture,
// rend une conversation vide.
const READ_MS = 7_000;
export async function readPilotMessages(ctx: Context): Promise<Record<string, unknown>> {
  if (await instanceStatus(ctx, CONTROL) !== "Running") throw new RpcError("control-unreachable", `${CONTROL} is not running: forge team up`);
  const lookup = () => sessionInfo(ctx, CONTROL, READ_MS);
  const empty = (session: SessionState) => ({ version: 1, session, accepts: false, truncated: false, messages: [] });
  const unreadable = (session: SessionState) => {
    if (session === "blocked") return empty(session);
    throw new RpcError("pilot-session-unverified", `${CONTROL} could not read the Pilot session`);
  };
  const initial = await lookup();
  if (pilotSessionAbsent(initial.state)) return empty(initial.state);
  if (initial.state === "unknown" || initial.pid === undefined) return unreadable(initial.state);

  const reader = readFileSync(new URL("../../../containers/control/src/pilot-transcript.ts", import.meta.url), "utf8");
  const script = reader + "\nconsole.log(JSON.stringify(readPilotTranscript(Number(process.argv[1]))));";
  const result = await execAsAgentArgv(ctx, CONTROL, ["node", "--input-type=module-typescript", "-e", script, String(initial.pid)], { timeoutMs: READ_MS });
  const latest = await lookup();
  if (pilotSessionAbsent(latest.state)) return empty(latest.state);
  if (latest.state === "unknown" || latest.pid === undefined || result.code !== 0 || result.timedOut) return unreadable(latest.state);
  if (latest.pid !== initial.pid || latest.address !== initial.address) return empty(latest.state);
  let transcript;
  try { transcript = JSON.parse(result.stdout); } catch { return unreadable(latest.state); }
  if (transcript?.current !== true || !isConversationId(transcript.conversation)) return unreadable(latest.state);
  const accepts = acceptsPilotInput(latest.state) && latest.address !== undefined;
  // Whoever shows this reading projects the reader's actions again (`pilotConversation`): only kinds and plain relative paths go on.
  return ({ version: 1, session: latest.state, conversation: transcript.conversation, accepts, truncated: transcript.truncated, messages: transcript.messages, actions: transcript.actions });
}

// La conversation telle que la machine de dev l'affiche (pilotConversation), sans
// `version`, que l'enveloppe porte ; illisible, la session n'est pas vérifiée.
function shown(value: unknown): Result<"pilot.messages"> {
  const reply = pilotConversation(value);
  if (!reply) throw new RpcError("pilot-session-unverified", `${CONTROL} answered an unreadable Pilot conversation`);
  const { version: _v, ...data } = reply;
  return data as Result<"pilot.messages">;
}
