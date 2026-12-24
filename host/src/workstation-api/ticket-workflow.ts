// Les gestes d'un écran (le protocole, §4), déplacés de `forge team gesture` : une
// requête au canal réservé ; pour `prepare`, les clones du Pilote mis à jour depuis les
// miroirs, sans atteindre l'origine (décision 94) ; quand la réponse dit `wake`, la
// session du Pilote lancée si elle est morte (ses clones d'abord), puis un passage immédiat de la règle de l'orchestrateur
// (T-161.2) : la ligne fixe, le ticket seul (décision 90), n'est tapée que si la session est au repos.
import type { Context } from "../../../shared/src/system/context.ts";
import { lineTicket } from "../services/sessions/pilot-lines.ts";
import { queuePilotLine } from "../services/sessions/pilot-notice.ts";
import { sessionState, type SessionState } from "../services/sessions/hc-session.ts";
import { ensurePilot } from "../services/sessions/pilot.ts";
import { printableText } from "../../../shared/src/safe-text/printable.ts";
import { CONTROL } from "../services/project/project.ts";
import type { ProjectConfig } from "../../../shared/src/config/project-config.ts";
import { RpcError, type Warning } from "../../../shared/src/workstation-api/envelope.ts";
import type { Result } from "../../../shared/src/workstation-api/verbs.ts";
import { isTicketId } from "../../../shared/src/ticket/model.ts";
import { humanCall } from "./control.ts";
import { refreshPilotClones } from "./pilot.ts";

// Les gestes d'un écran sur un ticket, tels que le canal réservé les nomme. `new`,
// `cancel` et `retry` : créer un ticket, l'annuler, réessayer (décisions 97 et 98).
export const GESTURE_OPS = ["prepare", "note", "answer", "tell", "spec-request", "request-change", "withdraw-change", "decide-brief", "resume-cancelled", "approve", "launch", "option", "new", "cancel", "cancel-subtask", "priority", "retry", "replace", "comment-ticket", "pause-ticket", "resume-ticket", "chain-ticket", "pass-ticket", "merge-ticket", "depends-add", "depends-remove"] as const;
export type GestureOp = (typeof GESTURE_OPS)[number];


// Ce que le Pilote apprend de la pause d'un ticket et de sa reprise (T-145) : une ligne fixe, tapée dans sa session si elle tourne.
// Le ticket seul y entre, jamais un texte d'agent ni de l'humain. Rien n'est lancé pour la dire : un Pilote arrêté la lit
// dans sa boîte de réception (`forge-team inbox`, `parked`).
export const pausedLine = (id: string) =>
  `[forge] ${lineTicket(id)}: the human paused this ticket; what you file is kept, nothing follows from it before the ticket resumes (forge-team inbox ${id})`;
export const resumedLine = (id: string) => `[forge] ${lineTicket(id)}: the human resumed this ticket (forge-team inbox ${id})`;

// La session du Pilote qui ne tourne pas : rien n'y est tapé, elle n'est pas lancée.
export const PILOT_DOWN: readonly SessionState[] = ["none", "exited", "lost"];

// Le temps qui reste avant `end` (Date.now()) borne chaque commande et chaque attente ;
// passé `end`, une commande répond tout de suite comme expirée.
function within(ctx: Context, end: number): Context {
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

// `deadline` (Date.now()) : celle du serveur ; ce qui suit le
// geste appliqué (les clones de `prepare`, le réveil) tient avant elle, à 5 s près
// comme les verbes du Pilote, ou devient un avertissement.
export async function gesture<R = Result<"ticket.note">>(
  ctx: Context, p: ProjectConfig, op: GestureOp, fields: Record<string, unknown>, by: string | null,
  opts: { deadline?: number; timeoutMs?: number } = {},
): Promise<R> {
  const req: Record<string, unknown> = { op, ...fields, ...(by === null ? {} : { by }) };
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
  let pilot: "told" | "started" | "not told" | null = null;
  // La pause et la reprise (T-151) : l'orchestrateur répond `wake: false`, et la ligne fixe vient de la logique de
  // `pauseTicketCommand` : seulement quand le geste a posé quelque chose (`already: false`), seulement si la session du Pilote
  // tourne, jamais de lancement. Un échec de la ligne ne défait rien et n'est pas un avertissement `pilot-not-told` : la
  // console relance le Pilote sur celui-ci, et la pause ne le lance jamais.
  if ((op === "pause-ticket" || op === "resume-ticket") && reply.already === false) {
    try {
      if (!PILOT_DOWN.includes(await sessionState(after, CONTROL))) {
        pilot = queuePilotLine(op === "pause-ticket" ? pausedLine(id) : resumedLine(id)) === "told" ? "told" : "not told";
      }
    } catch {
      pilot = "not told";
    }
  }
  if (reply.wake === true) {
    // Le geste est appliqué : un réveil qui échoue est un avertissement, jamais un échec du geste (le renvoyer répond `already`
    // et réveille de nouveau). Il ne tape plus rien lui-même (T-161.2) : une session absente est lancée ici, comme avant, puis
    // l'orchestrateur applique la même règle que son tour : la ligne n'est tapée que si la session est au repos, pour un seul
    // ticket, la tête de la file. Session au repos et file vide, elle part aussi vite qu'avant ; sinon elle attend son tour,
    // sans que le geste attende.
    try {
      let started = false;
      if (PILOT_DOWN.includes(await sessionState(after, CONTROL))) {
        if (op !== "prepare") await refreshPilotClones(after, Object.keys(p.repositories), warn);
        await ensurePilot(after);
        started = true;
      }
      const pass = await humanCall(after, { op: "pilot-pass" });
      pilot = started ? "started" : pass.told === true ? "told" : null;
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
