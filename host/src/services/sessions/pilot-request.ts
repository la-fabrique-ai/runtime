// La ligne de demande du Pilote (T-161.2) : l'orchestrateur nomme un ticket, l'hôte décide si la session est au repos et tape
// UN texte fixe, le ticket seul. Jamais dans un tour en cours : « au repos » est `idle` ou `done` que hc lit de l'outil du Pilote,
// avec la garde de 60 s après la ligne précédente (l'état ne se met à jour qu'un instant après une ligne tapée) ; `working`,
// `blocked`, une session illisible ne sont pas au repos ; une session absente est d'abord lancée. Une seule demande à la fois.
import type { Context } from "../../../../shared/src/system/context.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { pilotSessionAbsent } from "../../../../shared/src/workstation-api/pilot-conversation.ts";
import { pilotInstructionsStale } from "./pilot-stale.ts";
import { sessionInfo } from "./hc-session.ts";
import { CONTROL } from "../project/project.ts";
import { markRequestTold } from "../briefs/requests.ts";
import { dropNotice, noteTold, peekNotice, restartStuckWatch, toldRecently, watchSession, type WatchKind } from "./pilot-queue.ts";

// Le texte fixe de la ligne de demande : l'identifiant d'un ticket validé, rien d'autre n'y entre.
export const requestLine = (id: string): string => {
  if (!isTicketId(id)) throw new Error("the Pilot's request line carries a ticket id only");
  return `[forge] ${id}: the human acted; read it with forge-team inbox ${id}`;
};

export type PilotAskedReply = {
  told: boolean; started: boolean; settling: boolean;
  state: "rest" | "working" | "blocked" | "unknown" | "absent" | "failed";
  restMs: number | null; stuckMs: number | null;
};
// `drain` : aucune demande de dépôt n'attend (la file des tickets est vide) ; l'hôte peut alors taper UN avis de sa file des lignes
// (T-161.3), à la même condition que la demande : session au repos, garde de 60 s passée.
export type PilotRequest = { ticket: string | null; type: boolean; minRestMs: number; resetStuck: boolean; drain?: boolean };
export type PilotRequestDeps = {
  now: () => number;
  // Lance la session du Pilote absente (ses clones d'abord) ; lève si elle ne démarre pas.
  start: () => Promise<void>;
  // Tape la ligne : « told », ou « blocked » ; tout autre résultat : rien n'est confirmé.
  tell: (line: string) => Promise<string>;
  // T-167 : la relance du Pilote dont la note attend son tour ; appelée seulement par un passage sans demande ni avis en attente.
  restart?: () => Promise<unknown>;
};

let chain: Promise<unknown> = Promise.resolve();
// Une demande à la fois dans l'hôte : le tour de l'orchestrateur et le geste de l'humain ne tapent pas deux lignes ensemble.
export function pilotRequest(ctx: Context, req: PilotRequest, deps: PilotRequestDeps): Promise<PilotAskedReply> {
  const run = chain.then(() => request(ctx, req, deps), () => request(ctx, req, deps));
  chain = run.catch(() => undefined);
  return run;
}

async function request(ctx: Context, req: PilotRequest, deps: PilotRequestDeps): Promise<PilotAskedReply> {
  const now = deps.now();
  const notice = req.drain === true && req.ticket === null ? peekNotice() : null;
  // Rien à taper, rien à regarder : un passage sans avis en attente ne lit pas la session.
  if (req.drain === true && req.ticket === null && notice === null && !req.resetStuck) {
    // Le seul endroit où l'hôte relance un Pilote dont la note attend : après toutes les demandes et la file des lignes. Au mieux.
    if (deps.restart !== undefined && pilotInstructionsStale()) await deps.restart().catch(() => undefined);
    return { told: false, started: false, settling: false, state: "unknown", restMs: null, stuckMs: null };
  }
  if (req.resetStuck) restartStuckWatch(now);
  let raw: string;
  try {
    raw = (await sessionInfo(ctx, CONTROL, 7_000)).state;
  } catch {
    raw = "unknown";
  }
  const settling = toldRecently(now);
  const state: PilotAskedReply["state"] = raw === "idle" || raw === "done" ? "rest" : raw === "working" ? "working" : raw === "blocked" ? "blocked"
    : pilotSessionAbsent(raw as never) ? "absent" : "unknown";
  // Un repos ne se compte qu'après la garde : juste après une ligne, l'état lu est celui d'avant.
  // Le délai d'une session bloquée ne court que pour des tickets qui attendent : un regard sans ticket (la file est vide, un
  // regard de vidange) ne le nourrit pas et l'efface, pour qu'un ticket approuvé plus tard ne trouve pas un délai déjà écoulé.
  const queued = req.ticket !== null || req.resetStuck;
  const kind: WatchKind | null = state === "rest" && !settling ? "rest" : (state === "blocked" || state === "unknown" || state === "absent") && queued ? "stuck" : null;
  const kept = watchSession(kind, now);
  const restMs = state === "rest" ? kept : null;
  // Une session absente que la demande ne lance pas (la ligne d'un ticket épuisé n'est plus tapée) ou qui ne démarre pas compte
  // comme une session bloquée : la file ne l'attend pas sans limite.
  const stuckMs = state === "blocked" || state === "unknown" || state === "absent" ? kept : null;
  const reply = (over: Partial<PilotAskedReply>): PilotAskedReply => ({ told: false, started: false, settling: false, state, restMs, stuckMs, ...over });
  if (notice !== null) {
    // Un avis de forge : seulement au repos, après la garde, jamais pour lancer une session absente ; il n'est retiré de la file
    // que tapé (ou, la frappe non confirmée, jamais retapée).
    if (state !== "rest") return reply({});
    if (settling) return reply({ settling: true });
    const r = await deps.tell(notice).catch(() => "not told");
    if (r === "told" || r === "unconfirmed") {
      // T-214 : si cette ligne est la demande d'un brief, son enregistrement le sait avant que la ligne ne quitte la file.
      markRequestTold(notice, now);
      dropNotice(notice);
      watchSession(null, now);
    }
    return reply({ told: r === "told", ...(r === "blocked" && { state: "blocked" as const }) });
  }
  if (!req.type || req.ticket === null) return reply({ settling: state === "rest" && settling });
  const line = requestLine(req.ticket);
  if (state === "absent") {
    // Un lancement n'est tenté qu'une fois par garde de 60 s : un échec (login absent, réglages) ne se rejoue pas à chaque tour.
    if (settling) return reply({ settling: true });
    try {
      await deps.start();
    } catch {
      noteTold(now);
      return reply({ state: "failed" });
    }
    const r = await deps.tell(line).catch(() => "not told");
    watchSession(null, now);
    return reply({ told: r === "told", started: true });
  }
  if (state !== "rest") return reply({});
  if (settling) return reply({ settling: true });
  if ((restMs ?? 0) < req.minRestMs) return reply({});
  const r = await deps.tell(line).catch(() => "not told");
  if (r === "told") watchSession(null, now);
  return reply({ told: r === "told", ...(r === "blocked" && { state: "blocked" as const }) });
}
