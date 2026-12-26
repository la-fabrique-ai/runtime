// Le compte des pannes d'une mission, gardé sur le ticket (T-138) : voir shared/src/ticket/lost.ts.
// Ici l'écriture : une panne (un code, un exécuteur, une heure) et la remise à zéro du geste de l'humain.
import { ConnectorError } from "../../../../shared/src/ticket/model.ts";
import { LOST_AUTHOR, LOST_RESET, lostOf, lostText, type Lost, type LostKind } from "../../../../shared/src/ticket/lost.ts";
import type { Connector } from "../tickets/connector.ts";
import { say, type TickReport } from "./tick.ts";
import { countsForExecutor } from "./executor-lost.ts";

// Une mission perdue : une note du ticket, que la base garde. Une base qui refuse l'écriture ne garde pas la
// panne : elle se dit (`base-error`) et ne compte pas, la mission peut alors être relancée à chaque panne tant que la base refuse.
export async function noteLost(
  tickets: Connector, report: TickReport, ticket: string, mission: string, kind: LostKind, executor: string, at: number = Date.now(),
): Promise<void> {
  let noted = false;
  try {
    await tickets.addComment({
      ticket, author: LOST_AUTHOR, kind: "note", ...(mission !== "qa" && { subtask: mission }),
      text: lostText({ mission, kind, executor, at: new Date(at).toISOString() }),
    });
    noted = true;
  } catch (e) {
    if (!(e instanceof ConnectorError)) throw e;
    say(report, "base-error", `${ticket}: ${mission}: the loss of a mission could not be recorded: ${e.message}`);
  }
  // T-183 : la perte est aussi celle de l'exécuteur, comptée au règlement du tour (executor-lost.ts) : seuls `error` et `session-lost` comptent.
  if (countsForExecutor(kind)) report.executorLosses.push({ executor, ticket, mission, kind, at, noted, aside: false });
}

// Ce que le ticket garde des pannes de ses missions depuis la dernière remise à zéro.
export async function readLost(tickets: Connector, ticket: string): Promise<Lost[]> {
  return lostOf((await tickets.listComments({ ticket })).comments);
}

// « Retry what is stuck » : remet le compte à zéro ; rien n'est écrit quand il l'est déjà. Rend le nombre de
// pannes oubliées.
export async function resetLost(tickets: Connector, ticket: string): Promise<number> {
  const n = (await readLost(tickets, ticket)).length;
  if (n === 0) return 0;
  await tickets.addComment({ ticket, author: LOST_AUTHOR, kind: "note", text: LOST_RESET });
  return n;
}
