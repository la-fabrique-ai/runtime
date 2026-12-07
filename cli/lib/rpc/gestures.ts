// Les gestes d'un écran (le protocole, §4), déplacés de `forge team gesture` : une
// requête au canal réservé ; pour `prepare`, les clones du Pilote mis à jour depuis les
// miroirs, sans atteindre l'origine (décision 94) ; quand la réponse dit `wake`, la
// session du Pilote lancée si elle est morte (ses clones d'abord), puis la ligne fixe
// qui le réveille, le ticket seul (décision 90).
import type { Context } from "../context.ts";
import { sessionState, typeNotice, type SessionState } from "../hc-session.ts";
import { ensurePilot } from "../pilot.ts";
import { printableText } from "../printable.ts";
import { CONTROL } from "../project.ts";
import type { ProjectConfig } from "../project-config.ts";
import { RpcError, type Warning } from "../protocol/envelope.ts";
import type { Result } from "../protocol/verbs.ts";
import { isTicketId } from "../tickets/model.ts";
import { humanCall } from "./control.ts";
import { refreshPilotClones } from "./pilot.ts";

// Les gestes d'un écran sur un ticket, tels que le canal réservé les nomme. `new`,
// `cancel` et `retry` : créer un ticket, l'annuler, réessayer (décisions 97 et 98).
export const GESTURE_OPS = ["prepare", "note", "answer", "tell", "spec-request", "request-change", "approve", "new", "cancel", "retry"] as const;
export type GestureOp = (typeof GESTURE_OPS)[number];

export const wakeLine = (id: string) => `[forge] ${id}: the human acted; read it with forge-team inbox ${id}`;

// La session du Pilote qui ne tourne pas : rien n'y est tapé, elle n'est pas lancée.
const PILOT_DOWN: readonly SessionState[] = ["none", "exited", "lost"];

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

// `tell: false` : la réponse n'est pas suivie du réveil du Pilote (`forge team answer`,
// qui ne l'a jamais fait). `deadline` (Date.now()) : celle du serveur ; ce qui suit le
// geste appliqué (les clones de `prepare`, le réveil) tient avant elle, à 5 s près
// comme les verbes du Pilote, ou devient un avertissement.
export async function gesture(
  ctx: Context, p: ProjectConfig, op: GestureOp, fields: Record<string, unknown>, by: string | null,
  opts: { tell?: boolean; deadline?: number } = {},
): Promise<Result<"ticket.note">> {
  const req: Record<string, unknown> = { op, ...fields, ...(by === null ? {} : { by }) };
  // `new` n'a pas encore d'id : son dépôt, rempli quand le projet n'en déclare qu'un.
  if (op === "new" && req.repository === undefined) {
    const repos = Object.keys(p.repositories);
    if (repos.length !== 1) throw new RpcError("usage", `the project has several repositories: say which one with the repository parameter (${repos.join(", ")})`);
    req.repository = repos[0]!;
  }
  // Le canal attend un numéro de demande en texte.
  if (typeof req.request === "number") req.request = String(req.request);
  const reply = await humanCall(ctx, req);
  // La réponse de `new` porte l'id du ticket créé.
  const id = op === "new" ? reply.ticket : fields.id;
  if (!isTicketId(id)) throw new RpcError("control-unreachable", "the reserved channel answered something unreadable");
  const warnings: Warning[] = [];
  const after = opts.deadline === undefined ? ctx : within(ctx, opts.deadline - 5_000);
  // Un clone du Pilote resté en arrière : un avertissement, jamais une ligne sur stderr.
  const warn = (w: Warning) => warnings.push(w);
  if (op === "prepare") await refreshPilotClones(after, Object.keys(p.repositories), warn);
  let pilot: "told" | "started" | "not told" | null = null;
  if (reply.wake === true && opts.tell !== false) {
    // Le geste est appliqué : un réveil qui échoue est un avertissement, jamais
    // un échec du geste (le renvoyer répond `already` et réveille de nouveau).
    try {
      let started = false;
      if (PILOT_DOWN.includes(await sessionState(after, CONTROL))) {
        if (op !== "prepare") await refreshPilotClones(after, Object.keys(p.repositories), warn);
        await ensurePilot(after);
        started = true;
      }
      await typeNotice(after, CONTROL, wakeLine(id));
      pilot = started ? "started" : "told";
    } catch (e) {
      warnings.push({
        code: "pilot-not-told",
        message: `${id}: the gesture is applied, but the Pilot was not told: ${printableText(e instanceof Error ? e.message : String(e))}; send the gesture again to tell it`,
      });
      pilot = "not told";
    }
  }
  return { ...reply, ticket: id, pilot, ...(warnings.length > 0 ? { warnings } : {}) } as Result<"ticket.note">;
}
