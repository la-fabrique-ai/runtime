// Ce qu'on fait d'un évènement de consolidation (T-128) : un `done` dont le résultat tient est écrit au carnet ; tout le reste
// (`no-object` : « je n'ai pas pu », un résultat que l'orchestrateur refuse à son tour, un `done` sans résultat) ne change RIEN :
// les observations restent en attente. Dans tous les cas l'exécuteur est libéré : la mission n'a pas de ticket, et aucune
// branche n'est rendue. Le résultat est un texte d'agent : gardé et montré, jamais obéi. Aucun texte de l'agent (raison, titre, message
// de refus) n'entre dans `problems`, que le Pilote lit : les lignes sont fixes.
import type { DoneEvent, AskEvent, NoObjectEvent } from "../../../../shared/src/container-api/missions.ts";
import { ConsolidationRefusal } from "../../../../shared/src/ticket/subjects.ts";
import { applyConsolidation, checkedResult } from "./consolidation.ts";
import type { HostApi } from "./host-client.ts";
import type { Notebook } from "./notebook.ts";
import { noteFailure, noteSuccess, type ConsolidationControl } from "./consolidation-start.ts";
import { say, type TickReport } from "./tick.ts";

// Un évènement rejoué (la libération a échoué, le tour suivant le relit) ne compte rien de plus : l'écriture est faite avant, on la
// reconnaît à l'évènement qu'elle a posé sur ses sujets ou ses mises de côté (un résultat déjà écrit n'est pas refusé, le carnet a
// changé), et le compte (échec ou succès) vient après la libération, jamais avant : un évènement qui lève ne compte donc rien.
export async function onConsolidated(host: HostApi, ev: DoneEvent | AskEvent | NoObjectEvent, report: TickReport, notebook: Notebook | undefined, control?: ConsolidationControl): Promise<void> {
  const release = (): Promise<unknown> => host.release(ev.executor);
  if (ev.kind !== "done") {
    say(report, "notice", `notebook consolidation: event ${ev.id}: the agent could not consolidate: the notebook is unchanged`);
    await release();
    noteFailure(control);
    return;
  }
  if (notebook === undefined || ev.consolidation === undefined || ev.consolidation === null) {
    say(report, "notice", `notebook consolidation: event ${ev.id}: no result to write: the notebook is unchanged`);
    await release();
    noteFailure(control);
    return;
  }
  const event = String(ev.id);
  let written = notebook.subjects().some((s) => s.event === event) || notebook.asides().some((a) => a.event === event);
  if (written) {
    say(report, "notice", `notebook consolidation: event ${ev.id}: the result is already written (the event was replayed)`);
  } else {
    try {
      const result = checkedResult(notebook, ev.consolidation);
      applyConsolidation(notebook, result, { event, now: new Date().toISOString() });
      written = true;
      say(report, "notice", `notebook consolidation: event ${ev.id}: ${result.subjects.length} subjects, ${result.setAside.length} observations set aside`);
    } catch (e) {
      if (!(e instanceof ConsolidationRefusal)) throw e;
      // Le carnet ne change pas : les observations restent en attente.
      say(report, "notice", `notebook consolidation: event ${ev.id}: the result is refused, the notebook is unchanged`);
    }
  }
  await release();
  if (written) noteSuccess(control);
  else noteFailure(control);
}
