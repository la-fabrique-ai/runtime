// Les gestes d'un écran (le protocole, §4), déplacés de `forge team gesture` : une
// requête au canal réservé ; pour `prepare`, les clones du Pilote mis à jour depuis les
// miroirs, sans atteindre l'origine (décision 94) ; quand la réponse dit `wake`, la
// session du Pilote lancée si elle est morte (ses clones d'abord), puis un passage immédiat de la règle de l'orchestrateur
// (T-161.2) : la ligne fixe, le ticket seul (décision 90), n'est tapée que si la session est au repos.
import type { Context } from "../../../shared/src/system/context.ts";
import { printableText } from "../../../shared/src/safe-text/printable.ts";
import type { ProjectConfig } from "../../../shared/src/config/project-config.ts";
import { RpcError, type Warning } from "../../../shared/src/workstation-api/envelope.ts";
import type { Result } from "../../../shared/src/workstation-api/verbs.ts";
import { isTicketId } from "../../../shared/src/ticket/model.ts";
import { humanCall } from "./control.ts";
import { refreshPilotClones } from "./pilot.ts";
import { pauseLine, scheduleWake, type Spawner, type WakeKind, wakePilot, within } from "./pilot-wake.ts";

// Les gestes d'un écran sur un ticket, tels que le canal réservé les nomme. `new`,
// `cancel` et `retry` : créer un ticket, l'annuler, réessayer (décisions 97 et 98).
export const GESTURE_OPS = ["prepare", "note", "answer", "tell", "spec-request", "request-change", "withdraw-change", "decide-brief", "resume-cancelled", "approve", "launch", "option", "new", "cancel", "cancel-subtask", "priority", "retry", "replace", "comment-ticket", "pause-ticket", "resume-ticket", "chain-ticket", "pass-ticket", "merge-ticket", "depends-add", "depends-remove"] as const;
export type GestureOp = (typeof GESTURE_OPS)[number];


// La ligne fixe d'une pause ou d'une reprise, la session du Pilote qui ne tourne pas, le réveil : `pilot-wake.ts`.
export { PILOT_DOWN, pausedLine, resumedLine } from "./pilot-wake.ts";

// `deadline` (Date.now()) : celle du serveur ; ce qui suit le
// geste appliqué (les clones de `prepare`, le réveil) tient avant elle, à 5 s près
// comme les verbes du Pilote, ou devient un avertissement.
export async function gesture<R = Result<"ticket.note">>(
  ctx: Context, p: ProjectConfig, op: GestureOp, fields: Record<string, unknown>, by: string | null,
  opts: { deadline?: number; timeoutMs?: number; spawner?: Spawner } = {},
): Promise<R> {
  // `answerFirst` (T-248.1, capacité `ticket.answer-first`) est une demande du poste, pas un champ du canal : il n'y va jamais.
  const { answerFirst, ...rest } = fields;
  const req: Record<string, unknown> = { op, ...rest, ...(by === null ? {} : { by }) };
  // `new` n'a pas encore d'id : son dépôt, rempli quand le projet n'en déclare qu'un.
  if (op === "new" && req.repository === undefined) {
    const repos = Object.keys(p.repositories);
    if (repos.length !== 1) throw new RpcError("usage", `the project has several repositories: say which one with the repository parameter (${repos.join(", ")})`);
    req.repository = repos[0]!;
  }
  // Le canal attend un numéro de demande en texte.
  if (typeof req.request === "number") req.request = String(req.request);
  const reply = opts.timeoutMs === undefined ? await humanCall(ctx, req) : await humanCall(ctx, req, opts.timeoutMs);
  // La réponse de `new` porte l'id du ticket créé.
  // `new` et `resume-cancelled` créent un ticket : son id est dans la réponse.
  const id = op === "new" || op === "resume-cancelled" ? reply.ticket : fields.id;
  if (!isTicketId(id)) throw new RpcError("control-unreachable", "the reserved channel answered something unreadable");
  const warnings: Warning[] = [];
  const after = opts.deadline === undefined ? ctx : within(ctx, opts.deadline - 5_000);
  // Un clone du Pilote resté en arrière : un avertissement, jamais une ligne sur stderr.
  const warn = (w: Warning) => warnings.push(w);
  if (op === "prepare") await refreshPilotClones(after, Object.keys(p.repositories), warn);
  let pilot: "told" | "started" | "not told" | "pending" | null = null;
  // La pause et la reprise (T-151) : l'orchestrateur répond `wake: false`, et la ligne fixe n'est tapée que quand le geste a posé
  // quelque chose (`already: false`), seulement si la session du Pilote tourne, jamais de lancement. Un échec de la ligne ne défait
  // rien et n'est pas un avertissement `pilot-not-told` : la console relance le Pilote sur celui-ci, et la pause ne le lance jamais.
  const lineKind: "paused" | "resumed" | null = (op === "pause-ticket" || op === "resume-ticket") && reply.already === false ? (op === "pause-ticket" ? "paused" : "resumed") : null;
  // Le réveil : le geste est appliqué, un réveil qui échoue est un avertissement, jamais un échec du geste (le renvoyer répond `already`
  // et réveille de nouveau). Une session absente est lancée, puis l'orchestrateur applique la règle de son tour (T-161.2) : la ligne n'est
  // tapée que si la session est au repos, pour un seul ticket, la tête de la file.
  const wakeKind: WakeKind | null = reply.wake === true ? (op === "prepare" ? "wake-cloned" : "wake") : null;
  if (answerFirst === true && (lineKind !== null || wakeKind !== null)) {
    // La réponse part avant le réveil (T-248.1) : il continue dans un enfant détaché, borné (pilot-wake.ts).
    const kind = (lineKind ?? wakeKind)!;
    const scheduled = scheduleWake(id, kind, { again: reply.already !== true, spawner: opts.spawner });
    pilot = scheduled;
    if (scheduled === "not told" && lineKind === null) {
      warnings.push({
        code: "pilot-not-told",
        message: `${id}: the gesture is applied, but the Pilot was not woken now (too many wakes at once); its queue and reminders will tell it, or relaunch the Pilot`,
      });
    }
  } else if (lineKind !== null) {
    pilot = await pauseLine(after, lineKind, id);
  } else if (wakeKind !== null) {
    try {
      pilot = await wakePilot(after, p, { cloned: op === "prepare" }, warn);
    } catch (e) {
      warnings.push({
        code: "pilot-not-told",
        message: `${id}: the gesture is applied, but the Pilot was not told: ${printableText(e instanceof Error ? e.message : String(e))}; send the gesture again to tell it`,
      });
      pilot = "not told";
    }
  }
  return { ...reply, ticket: id, pilot, ...(warnings.length > 0 ? { warnings } : {}) } as unknown as R;
}
