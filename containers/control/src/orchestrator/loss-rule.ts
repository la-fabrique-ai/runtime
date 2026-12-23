// La règle unique d'une mission perdue (T-138), à un seul endroit : le compte est celui du ticket (lost.ts).
//
// Une mission perdue est relancée seule UNE fois ; à la deuxième panne de la même mission, le ticket passe « à vous »
// (`mission-lost-twice`, avec ce qui s'est passé les deux fois : le genre, l'exécuteur, l'heure). Les genres de
// panne et les chemins qui les écrivent (`recover`, `watchUnreturned`) ne portent aucun compte : ils écrivent une
// panne (`noteLost`) et lisent d'ici ce qu'ils doivent en faire. Une erreur passagère de l'agent (ses relances à
// 2, 5 et 10 minutes, `retryErrored`) n'écrit rien : seul son échec est une panne.
//
// La place d'une panne qui ne compte pas (celle d'un fournisseur, d'un autre ticket) est `countsAsLoss`, et elle
// seule : elle y est dite sans réécrire ce qui suit.
import { lostOf, type Lost, type LostMission } from "../../../../shared/src/ticket/lost.ts";
import type { Connector } from "../tickets/connector.ts";
import type { Problem } from "./problems.ts";
import { codeOf, local, message, say, type Picture, type TickReport } from "./tick.ts";

// Les relances seules d'une mission perdue : une. La panne suivante est celle qui passe le ticket « à vous ».
export const LOSSES_ALLOWED = 1;

// Une panne compte-t-elle contre sa mission ? Aujourd'hui toutes, sauf la panne d'un fournisseur, qui n'est pas
// traitée ici : un autre ticket dira ici « cette erreur est celle du fournisseur, elle ne compte pas ».
export const countsAsLoss = (_l: Lost): boolean => true;

export const countedLosses = (losses: Lost[], mission: LostMission): Lost[] =>
  losses.filter((l) => l.mission === mission && countsAsLoss(l));

// Les pannes comptées d'une mission avant celle qui vient d'arriver ; null quand le ticket ne se lit pas (rien ne
// se décide alors : la mission reste tenue, le tour suivant la retrouve).
export async function priorLosses(
  tickets: Connector, report: TickReport, ticket: string, mission: LostMission,
): Promise<number | null> {
  try {
    return countedLosses(lostOf((await tickets.listComments({ ticket })).comments), mission).length;
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `${ticket}: ${mission}: the losses of the mission could not be read: ${message(e)}`);
    return null;
  }
}

const keyOf = (ticket: string, mission: LostMission): string => (mission === "qa" ? `${ticket} qa` : mission);

function lostTwice(ticket: string, mission: LostMission, losses: Lost[]): Problem {
  const label = mission === "qa" ? `the QA of ${ticket}` : mission;
  const facts = losses.map((l) => `${l.kind} on ${l.executor} at ${l.at}`).join("; ");
  return {
    ticket, subtask: mission === "qa" ? null : mission, code: "mission-lost-twice", retryAt: null,
    text: `${ticket}: ${label} was lost twice (${facts}); forge no longer gives it out: open ${ticket} in forge and choose Retry what is stuck`,
  };
}

// Une mission perdue deux fois, encore à faire, est mise de côté jusqu'au geste de l'humain, que le tour redise ou
// non (un redémarrage de l'orchestrateur ne l'oublie pas : le ticket la porte). Ce qui est déjà mis de côté ne change pas.
export async function holdLostTwice(
  tickets: Connector, picture: Picture[], refusals: Map<string, number>, why: Map<string, Problem>, report: TickReport,
): Promise<void> {
  for (const p of picture) {
    let all: Lost[];
    try {
      all = lostOf((await tickets.listComments({ ticket: p.ticket.id })).comments);
    } catch (e) {
      if (!local(e)) throw e;
      say(report, codeOf(e), `${p.ticket.id}: the losses of its missions could not be read: ${message(e)}`);
      continue;
    }
    for (const mission of new Set(all.map((l) => l.mission))) {
      const counted = countedLosses(all, mission);
      if (counted.length <= LOSSES_ALLOWED) continue;
      const open = mission === "qa"
        ? p.ticket.status === "qa"
        : p.subtasks.some((s) => s.id === mission && (s.status === "ready" || s.status === "in-dev"));
      const key = keyOf(p.ticket.id, mission);
      if (!open || refusals.has(key)) continue;
      refusals.set(key, Number.POSITIVE_INFINITY);
      why.set(key, lostTwice(p.ticket.id, mission, counted));
    }
  }
}
