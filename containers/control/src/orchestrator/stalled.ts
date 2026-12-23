// Une session figée (T-138) : `working` sans finir depuis STALLED_SESSION_MS (sessions.ts). C'est une mission perdue
// comme les autres (loss-rule.ts) : arrêtée par l'opération d'arrêt de T-132 (corrigée par T-135), qui garde ce
// qui est commité et libère l'exécuteur, puis redonnée une fois ; la deuxième fois le ticket est « à vous »
// (`holdLostTwice`). Seul l'état structuré de la session compte : rien n'est lu de son écran ni de sa transcription.
import { HostError } from "./host-client.ts";
import type { HostApi } from "./host-client.ts";
import type { ExecutorStatus } from "../../../../shared/src/container-api/missions.ts";
import type { Connector } from "../tickets/connector.ts";
import { noteLost } from "./lost.ts";
import { LOSSES_ALLOWED, priorLosses } from "./loss-rule.ts";
import { STALLED_SESSION_MS } from "./sessions.ts";
import { closeRuns, codeOf, local, message, releaseRun, say, type Picture, type TickReport } from "./tick.ts";

export async function stopStalled(
  tickets: Connector, host: HostApi, executors: ExecutorStatus[], picture: Picture[], waiting: Set<string>,
  working: Map<string, number>, t: number, report: TickReport,
): Promise<void> {
  for (const ex of executors) {
    const m = ex.mission;
    // Un examen et une consolidation ont leurs propres délais ; un ticket qui attend l'humain garde sa mission tenue.
    if (!m || ex.session !== "working" || m.kind === "recheck" || m.kind === "consolidate" || waiting.has(m.ticket)) continue;
    const key = `${ex.name} ${m.subtask}`;
    const from = working.get(key);
    if (from === undefined || t - from < STALLED_SESSION_MS) continue;
    const qa = m.kind === "qa";
    const mission = qa ? "qa" : m.subtask;
    const where = `${m.ticket}: ${qa ? "the QA" : m.subtask} on ${ex.name}`;
    const prior = await priorLosses(tickets, report, m.ticket, mission);
    if (prior === null) continue;
    const entry = picture.find((p) => p.ticket.id === m.ticket);
    // Plus à faire (sous-tâche finie ou annulée, ticket sorti de la QA) : les autres chemins du tour la libèrent.
    if (qa ? entry?.ticket.status !== "qa" : entry?.subtasks.find((x) => x.id === m.subtask)?.status !== "in-dev") continue;
    try {
      // L'arrêt rend la main tout de suite : l'hôte laisse 60 s à l'agent, copie ses commits et libère. Un hôte d'avant le verbe
      // a retiré la mission d'un coup (`released`) : le passage se ferme ici.
      const { released } = await host.stop(ex.name);
      if (released) {
        await closeRuns(tickets, report, m.ticket, { executor: ex.name }, "released");
        ex.mission = null;
      } else {
        // L'exécuteur garde sa mission le temps de l'arrêt (l'hôte la dit `paused`) : rien ne la lui reprend ni ne la redonne avant `stopped`.
        ex.session = "paused";
      }
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
      // L'arrêt ne peut pas garder le travail : l'exécuteur est libéré quand même, le travail sera refait depuis
      // le dernier commit enregistré. Si la libération échoue aussi, rien n'est noté : le tour suivant recommence.
      say(report, codeOf(e), `${where}: the stop failed (${message(e)}); releasing the executor anyway`);
      try {
        await releaseRun(tickets, host, report, ex.name, m.ticket);
      } catch (e2) {
        if (!(e2 instanceof HostError)) throw e2;
        say(report, codeOf(e2), `${where}: not released either: ${message(e2)}`);
        continue;
      }
      ex.mission = null;
    }
    // Un seul arrêt par épisode : l'horloge repart, la mission arrêtée ne se compte pas à chaque tour pendant que l'hôte finit.
    working.set(key, t);
    const since = new Date(from).toISOString();
    const first = prior < LOSSES_ALLOWED;
    try {
      await noteLost(tickets, report, m.ticket, mission, "stalled", ex.name, t);
    } catch (e) {
      if (!local(e)) throw e;
    }
    report.problems.push({
      ticket: m.ticket, subtask: qa ? null : m.subtask, code: "session-stalled", retryAt: null,
      text: `${where}: the agent's session had been working without finishing since ${since} (over ${STALLED_SESSION_MS / 60_000} minutes): ` +
        `forge stopped it, ${first ? `and the ${qa ? "QA" : "sub-task"} is given again once` : `the ${qa ? "QA" : "sub-task"} is set aside until the human retries it`}`,
    });
  }
}

