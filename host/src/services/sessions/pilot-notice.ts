// The receipt the host gives a workstation for a notice typed in the Pilot's terminal; the workstation
// reads it with noticeProblem (pilot-diagnostics.ts).
import type { PilotDelivery } from "../../../../shared/src/workstation-api/pilot-diagnostics.ts";
import type { Context } from "../../../../shared/src/system/context.ts";
import { pilotSessionAbsent } from "../../../../shared/src/workstation-api/pilot-conversation.ts";
import { CONTROL } from "../project/project.ts";
import { sessionState } from "./hc-session.ts";
import { queueLine } from "./pilot-queue.ts";

export function noticeReceipt(result: PilotDelivery | "blocked", final = true) {
  const pilotDelivery = result === "blocked" ? "not told" : result;
  return { pilot: pilotDelivery === "told" && final ? "told" : "not running", pilotDelivery };
}

// Une ligne de forge au Pilote (T-161.3) : jamais tapée ici, jamais dans un tour en cours. Elle entre dans la file des lignes
// (`pilot-queue.ts`, une seule) et l'hôte la tape quand la session est au repos et qu'aucune demande de dépôt n'attend
// (`pilot-request.ts`). Le reçu est `told` : acceptée, tapée une fois (comme une ligne gardée pendant un départ) ; `not told`
// seulement quand la file la refuse (trop longue).
export function queuePilotLine(line: string): PilotDelivery {
  return queueLine(line) === "refused" ? "not told" : "told";
}

// Pour une ligne sur ce qui vient d'arriver (un ticket revenu, des commentaires, un brief) : une session du Pilote absente, sortie
// ou perdue ne reçoit rien, rien n'est gardé pour elle (un Pilote qui revient lit sa boîte de réception) et le reçu dit « not
// running », comme avant. Une session qu'on ne sait pas lire reçoit la ligne dans la file : elle n'est tapée qu'au repos.
export async function queueLiveLine(ctx: Context, line: string): Promise<PilotDelivery> {
  let state: string | null = null;
  try { state = await sessionState(ctx, CONTROL); } catch { /* illisible : la ligne attend dans la file */ }
  if (state !== null && pilotSessionAbsent(state as never)) return "not running";
  return queuePilotLine(line);
}
