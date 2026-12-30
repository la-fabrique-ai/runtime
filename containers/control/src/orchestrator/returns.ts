import type {
  Connector,
} from "../tickets/connector.ts";
import { acceptanceOfLast, acceptancesOf, acceptedReviewNote, awaitsDossier, defectsOfVerdict, dossierDoneFor, dossierDoneNote } from "../../../../shared/src/ticket/accept.ts";
import { writeAcceptedPrTexts } from "./accept-texts.ts";
import {
  live,
} from "../../../../shared/src/ticket/model.ts";
import type {
  Comment,
  Request,
  Run,
  Subtask,
} from "../../../../shared/src/ticket/model.ts";
import {
  type Problem,
} from "./problems.ts";
import {
  HostError,
} from "./host-client.ts";
import type {
  HostApi,
} from "./host-client.ts";
import {
  allDefects,
  type AskEvent,
  type DoneEvent,
  type NoObjectEvent,
  type StoppedEvent,
  type PrText,
  type QaObservation,
  type QaReport,
} from "../../../../shared/src/container-api/missions.ts";
import {
  allFollowUps,
  convertedText,
  droppedPoints,
  titleLine,
} from "../../../../shared/src/ticket/follow-up.ts";
import {
  entryFrom,
  proposalEntryId,
  qaEntryId,
} from "../../../../shared/src/ticket/notebook.ts";
import type {
  Notebook,
} from "./notebook.ts";
import {
  mergedOf,
} from "../../../../shared/src/ticket/merged.ts";
import {
  isBriefChange,
} from "./brief-change.ts";
import {
  isNoObjectAsk,
  noObjectAskLine,
  NO_OBJECT_MARK,
} from "./no-object-ask.ts";
import {
  inTurn,
} from "./channel.ts";
import { approvalLine, approvalOf } from "../../../../shared/src/ticket/approval.ts";
import {
  askedByLive,
  finished,
} from "./rule.ts";
import { ciReviewOf } from "../../../../shared/src/ticket/ci-notes.ts";
import {
  coverageOf,
  fullQaText,
  parseReplacementVerdict,
  replacementOpen,
  startedChanged,
  fullQaAfter,
} from "./replacement-qa.ts";
import {
  decide,
  KO_LIMIT,
  lastVerdict,
  qaPasses,
  VERDICT_AUTHOR,
  VERDICT_LINE,
  verdictsOf,
  verdictText,
  wasReviewed,
  type Outcome,
} from "../../../../shared/src/ticket/verdicts.ts";
import { researchRequestText, RESEARCH_CONTEXT } from "../../../../shared/src/ticket/research-questions.ts";
import {
  noCommitReasonOf,
  noCommitsOf,
  noCommitText,
} from "../../../../shared/src/ticket/no-commit.ts";
import { prHeadText, prHeadToWrite } from "../../../../shared/src/ticket/pr-head.ts";
import {
  assembleReview,
  interimText,
  missingTexts,
  proposalsOf,
  noObjectsOf,
  noObjectText,
  qaTextsToWrite,
  reviewOf,
  REPORT_AUTHOR,
  toShip,
} from "../../../../shared/src/ticket/review.ts";
import {
  dossierNote,
  dossierOf,
  dossierWrittenOf,
  previousDossier,
  type DossierWritten,
  hasDossier,
} from "../../../../shared/src/ticket/dossier.ts";
import { DOSSIER_ORDER, type QaDossier } from "../../../../shared/src/container-api/qa-dossier.ts";
import { scopeNoteOf, writeRecord } from "./qa-record.ts";
import { tourNote, tourStateLine, tourStateNote, tourStateOf } from "../../../../shared/src/ticket/tour.ts";
import { recordOf } from "../../../../shared/src/ticket/qa-record.ts";
import { recordReading } from "../../../../shared/src/ticket/qa-record-reading.ts";
import { settleResolution } from "./resolution.ts";
import {
  addFix,
} from "./fixes.ts";
import {
  fixesOf,
} from "./fix-groups.ts";
import {
  sharedLine,
} from "./overlap.ts";
import {
  FORGE_ANSWERER,
  fromDeveloper,
} from "../../../../shared/src/ticket/waiting.ts";
import { replacedAfterShip, RESHIP_LINE, reviewStatusOf } from "../../../../shared/src/ticket/delivered.ts";
import {
  closeRuns,
  keep,
  reportText,
  say,
  type TickReport,
} from "./tick.ts";

// Les refus de suite d'un ok sans textes de PR, après quoi la QA ne repart plus d'elle-même (T-59).
const QA_REFUSALS_MAX = 3;
const QA_REFUSED = "[forge qa] refused event ";

// Les textes de pull request que dépose une QA réussie (T-49), gardés en notes
// `[forge pr] <sous-tâche>` de l'orchestrateur : l'auteur est le sien, jamais
// celui d'un exécuteur, pour qu'un texte d'agent ne se fasse pas passer pour une
// proposition. La QA du ticket est la seule source : le compte rendu d'un
// développeur n'en écrit plus. Un texte déjà le dernier de sa PR n'est pas réécrit.
async function writeQaTexts(tickets: Connector, ticket: string, pile: string[], texts: PrText[], comments: Comment[]): Promise<void> {
  for (const w of qaTextsToWrite(pile, comments, texts)) {
    await tickets.addComment({ ticket, author: REPORT_AUTHOR, kind: "note", subtask: w.subtask, text: w.text });
  }
}

// T-244 : l'objectif et le sujet court du ticket, qu'une QA a déposés avec les textes ; la dernière QA qui les dépose l'emporte, une
// valeur déjà gardée n'est pas réécrite (un évènement rejoué).
async function writePrHead(tickets: Connector, ticket: string, qa: QaReport, comments: Comment[]): Promise<void> {
  const next = prHeadToWrite(comments, { goal: qa.goal, topic: qa.topic });
  if (next !== null) await tickets.addComment({ ticket, author: REPORT_AUTHOR, kind: "note", text: prHeadText(next) });
}

// Le dossier de la QA (T-147), une note `[forge dossier]` de l'orchestrateur ; déjà écrit pour cet évènement (rejoué), rien de plus.
// T-148 : après une QA du delta, une pièce que le nouveau rapport redit à l'identique garde le commit où elle a été écrite ; une pièce
// changée prend celui de cette QA. Une QA entière réécrit tout à son commit.
async function writeDossier(tickets: Connector, ticket: string, event: number | string, qa: QaDossier, commit: string | undefined, delta: boolean): Promise<void> {
  if (!hasDossier(qa)) return;
  const { comments } = await tickets.listComments({ ticket });
  const before = delta ? previousDossier(comments) : null;
  const written: DossierWritten = {};
  for (const k of DOSSIER_ORDER) {
    if (qa[k] === undefined) continue;
    const kept = before !== null && JSON.stringify(before.dossier[k]) === JSON.stringify(qa[k]) ? before.written[k] : undefined;
    const at = kept ?? commit;
    if (at !== undefined) written[k] = at;
  }
  const text = dossierNote(event, qa, written);
  if (comments.some((c) => c.author === REPORT_AUTHOR && c.kind === "note" && c.text === text)) return;
  await tickets.addComment({ ticket, author: REPORT_AUTHOR, kind: "note", text });
}

// La visite guidée (T-156), une note `[forge tour]` de l'orchestrateur, de l'hôte tel quel : il l'a contrôlée contre le dépôt et complétée.
// Déjà écrite pour cet évènement (rejoué), rien de plus ; un ok sans visite (un rapport d'avant) n'en écrit pas.
async function writeTour(tickets: Connector, ticket: string, event: number | string, qa: QaReport): Promise<void> {
  if (qa.tour === undefined && qa.tourState === undefined) return;
  const { comments } = await tickets.listComments({ ticket });
  // T-166 : l'état que l'hôte a posé (visite non contrôlée, ou aucune visite), dans sa note à part ; la visite reste lue comme avant.
  for (const text of [...(qa.tour === undefined ? [] : [tourNote(event, qa.tour)]), ...(qa.tourState === undefined ? [] : [tourStateNote(event, qa.tourState)])]) {
    if (comments.some((c) => c.author === REPORT_AUTHOR && c.kind === "note" && c.text === text)) continue;
    await tickets.addComment({ ticket, author: REPORT_AUTHOR, kind: "note", text });
  }
}

// T-166 : la ligne d'attention d'une visite non contrôlée ou absente, composée de l'état et de sa cause ; rien pour une visite contrôlée.
export const tourStateNotes = (comments: Comment[]): string[] => {
  const state = tourStateOf(comments);
  return state === null ? [] : [tourStateLine(state)];
};

// Le carnet (T-113) : ce que la QA a vu et qui ne retient pas le ticket, écrit à l'acceptation de son rapport quel que
// soit le verdict. Un texte d'agent, déjà vérifié par l'hôte et borné encore ici (`entryFrom`) ; l'identifiant vient de
// l'évènement de QA et du rang de l'observation, donc un rapport rejoué (curseur perdu, reprise) n'écrit rien de plus.
// Une observation qui ne passe pas les bornes est sautée avec une notice, jamais un tour retenu.
export function depositObservations(notebook: Notebook | undefined, report: TickReport | null, ticket: string, event: string, qa: { observations?: QaObservation[] }, at: string): void {
  if (notebook === undefined) return;
  (qa.observations ?? []).forEach((o, rank) => {
    const entry = entryFrom({ id: qaEntryId(event, rank), ticket, event, at, author: "qa" }, o);
    if (entry === null) {
      if (report !== null) say(report, "notice", `${ticket}: event ${event}: observation ${rank} is not a notebook entry (its text is out of bounds); skipped`);
      return;
    }
    notebook.add(entry);
  });
}

// Une proposition de suite encore en attente à la mise à jour qui introduit le carnet (T-113) devient des entrées, une
// par point, puis une note `[forge follow-up] dropped` la ferme. Les entrées d'abord, avec des identifiants tirés de la
// proposition et du rang du point : un arrêt entre les deux se rejoue sans doublon, et la note fermée, la conversion
// ne revient pas. Une proposition acceptée ou refusée ne bouge pas. Dans le couloir du ticket (celui des gestes).
export const convertPendingProposals = (tickets: Connector, notebook: Notebook, ticket: string, at: string): Promise<number> =>
  inTurn(ticket, async () => {
    const { comments } = await tickets.listComments({ ticket });
    let written = 0;
    for (const f of allFollowUps(comments).filter((x) => x.state === "pending")) {
      const ids: string[] = [];
      for (const [rank, p] of f.points.entries()) {
        const id = proposalEntryId(f.comment, rank);
        const entry = entryFrom({ id, ticket, event: f.event, at: f.at || at, author: "follow-up" }, {
          kind: "old-defect", title: titleLine(f.title), files: [p.file], urgent: false,
          text: `${f.why}\n\n${p.text}\n\n(A follow-up proposal of ${ticket}'s QA, event ${f.event}, that nobody had accepted or refused when the notebook replaced proposals.)`,
        });
        if (entry === null) continue;
        ids.push(id);
        if (notebook.add(entry)) written++;
      }
      // Aucun point n'est une entrée écrivable (hors bornes) : la proposition reste en attente, lisible, au lieu d'être fermée sans trace.
      if (ids.length === 0 && f.points.length > 0) continue;
      await tickets.addComment({ ticket, author: REPORT_AUTHOR, kind: "note", text: convertedText(f.comment, ids) });
    }
    return written;
  });

// La passe de la mise à jour : chaque ticket du projet (tout statut) dont une proposition attend est converti. Rejouée à
// chaque démarrage tant qu'une passe n'a pas fini : une proposition fermée n'est plus en attente, rien ne se refait.
export async function convertAllPending(tickets: Connector, notebook: Notebook): Promise<number> {
  const at = new Date().toISOString();
  let written = 0;
  for (const t of (await tickets.listTickets({})).tickets) written += await convertPendingProposals(tickets, notebook, t.id, at);
  return written;
}

// Un `done` : la sous-tâche `in-dev` passe `done` avec sa branche, l'exécuteur
// qui la tient encore est libéré, le ticket passe `qa` si tout est fini.
export async function onDone(tickets: Connector, host: HostApi, ev: DoneEvent, report: TickReport, refusals?: Map<string, number>, why?: Map<string, Problem>): Promise<void> {
  // T-144 : une mission finie sans commit n'a pas de branche : elle suit le chemin d'une sous-tâche sans objet, marquée à part.
  if (ev.noCommit === true && ev.mission === "dev") {
    const reason = noCommitReasonOf(ev.report) ?? "The agent gave no reason.";
    return onNoObject(tickets, host, { id: ev.id, kind: "no-object", executor: ev.executor, ticket: ev.ticket, subtask: ev.subtask, text: reason, mission: ev.mission },
      report, refusals ?? new Map(), why ?? new Map(), { report: ev.report, done: ev });
  }
  // Le ticket annulé (ticket.cancel) : l'évènement est consommé, sans effet.
  if ((await tickets.getTicket({ id: ev.ticket })).status === "cancelled") return;
  const subtasks = await tickets.listSubtasks({ ticket: ev.ticket });
  const s = subtasks.find((x) => x.id === ev.subtask);
  // Un évènement qui ne correspond à rien est signalé mais consommé : le relire
  // ne changerait rien, il ne doit pas bloquer le curseur.
  if (!s) return void say(report, "notice", `${ev.ticket}: event ${ev.id}: sub-task not found: ${ev.subtask}`);
  if (s.status === "done") return;
  const holder = (await host.status()).find((e) => e.name === ev.executor);
  const holds = holder?.mission?.subtask === s.id;
  // `ready` mais tenue par l'émetteur : un assign accepté dont la réponse s'est perdue.
  if (s.status !== "in-dev" && !(s.status === "ready" && holds)) {
    return void say(report, "notice", `${ev.ticket}: event ${ev.id}: ${s.id} is ${s.status}, not in-dev; ignored`);
  }
  await openResearchQuestions(tickets, ev, s.id);
  // T-154 : le replacement d'une branche a sa sous-tâche de résolution, créée ici ; elle porte le compte rendu de l'agent (celui du
  // développeur de la sous-tâche reste sous elle) et, avec des commits par-dessus, sa branche. Avant la fin de la sous-tâche rejouée :
  // l'évènement relu après un arrêt refait ce qui manque.
  // L'exécuteur est libéré avant : l'hôte refuse `split` tant qu'un exécuteur tient une des deux branches (sa clé de mission survit à `done`).
  let released = false;
  if (ev.mission === "rebase") {
    if (holds) { await host.release(ev.executor); released = true; }
    await settleResolution(tickets, host, ev, s, subtasks);
  }
  // Le lien d'abord : une sous-tâche `done` n'est jamais sans sa branche.
  await tickets.setSubtaskLinks({ id: s.id, branch: ev.branch });
  // Le compte rendu final de l'agent, gardé dans le ticket (#191), sa
  // sous-tâche en première ligne (#240, lot 2).
  if (ev.report !== null && ev.mission !== "rebase") {
    await tickets.addComment({ ticket: ev.ticket, author: ev.executor, kind: "note", subtask: s.id, text: reportText(s.id, ev.report) });
  }
  await closeRuns(tickets, report, ev.ticket, { executor: ev.executor, subtask: s.id }, "done");
  await tickets.setSubtaskStatus({ id: s.id, status: "done" });
  s.status = "done";
  report.completed.push(s.id);
  if (holds && !released) await host.release(ev.executor);
  // Pas de `qa` tant qu'une demande du ticket attend l'humain.
  if (finished(subtasks)) {
    const ticket = await tickets.getTicket({ id: ev.ticket });
    const waits = askedByLive(subtasks, await tickets.listRequests({ ticket: ev.ticket, open: true })).some(fromDeveloper);
    if (ticket.status === "dev" && !waits) await tickets.setTicketStatus({ id: ev.ticket, status: "qa" });
  }
}

// La fin de l'arrêt d'une mission (T-132) : l'hôte a tué la session, commité ce qui restait, copié la branche dans le
// miroir d'équipe et libéré l'exécuteur (rien à libérer ici). Le compte rendu d'étape, de l'agent ou celui, fixe,
// de l'hôte, est gardé comme un compte rendu de mission, sous une marque « interrompue » qui n'entre pas dans le
// compte rendu de relecture ; le passage finit `released`.
// Ce que devient la sous-tâche est décidé par celui qui arrêtait, avant : annulée, elle le reste (sa décision est
// enregistrée tout de suite) ; `in-dev` encore, elle redevient prête et repartira de sa branche et de ce compte rendu.
// Chaque étape est sans effet si on la rejoue.
export async function onStopped(tickets: Connector, ev: StoppedEvent, report: TickReport): Promise<void> {
  const subtasks = await tickets.listSubtasks({ ticket: ev.ticket });
  const s = subtasks.find((x) => x.id === ev.subtask);
  if (!s) return void say(report, "notice", `${ev.ticket}: event ${ev.id}: sub-task not found: ${ev.subtask}`);
  const text = interimText(s.id, ev.agentReported
    ? `This mission was interrupted by forge${ev.reason === null ? "" : ` (${ev.reason})`}. The agent's interim report:\n\n${ev.report}`
    : ev.report, ev.lost);
  const { comments } = await tickets.listComments({ ticket: ev.ticket });
  if (!comments.some((c) => c.author === ev.executor && c.kind === "note" && c.text === text)) {
    await tickets.addComment({ ticket: ev.ticket, author: ev.executor, kind: "note", subtask: s.id, text });
  }
  await closeRuns(tickets, report, ev.ticket, ev.mission === "qa" || ev.mission === "recheck" ? { executor: ev.executor } : { executor: ev.executor, subtask: s.id }, "released");
  if (ev.mission === "dev" && s.status === "in-dev") {
    await tickets.setSubtaskStatus({ id: s.id, status: "ready", ...keep(s) });
    s.status = "ready";
  }
}

// Une sous-tâche sans objet (T-48) : l'agent qui la tient l'a rendue avec sa raison, ou l'hôte a vu que
// tous les commits de sa branche sont déjà dans sa base. Dans cet ordre, chaque étape sans effet si on la
// rejoue : la raison écrite dans le ticket (`[forge no-object] <sous-tâche>`, que la QA et le compte rendu
// de relecture lisent), le passage fermé, la sous-tâche `cancelled` (elle sort de sa pile : sans commit à
// livrer, il n'y a pas de PR), l'exécuteur libéré. Le ticket continue : fini, il passe `qa`.
// T-144 : `noCommit` finit de même une sous-tâche rendue par `done --no-commit` (une recherche) : même sortie de la pile,
// une autre marque (`[forge no-commit]`), pour que la QA et l'humain lisent « finie sans commit » et non « sans objet ».
export async function closeWithoutObject(
  tickets: Connector, host: HostApi, report: TickReport, ticket: string, s: Subtask, reason: string, author: string, executor: string | null,
  noCommit = false,
): Promise<void> {
  const { comments } = await tickets.listComments({ ticket });
  const last = (noCommit ? noCommitsOf : noObjectsOf)(comments).find((n) => n.subtask === s.id);
  if (last === undefined || last.reason !== reason.trim()) {
    await tickets.addComment({ ticket, author, kind: "note", subtask: s.id, text: (noCommit ? noCommitText : noObjectText)(s.id, reason.trim()) });
  }
  // Les questions d'un développeur sur elle (sans contexte ; ni un changement de brief ni `[forge wait]`, que
  // l'orchestrateur a ouverts et que seul l'humain tranche) sont répondues : sinon le ticket, compté en attente de
  // l'humain (`waiting`), ne recevrait ni QA ni mission. Rejoué, plus rien d'ouvert.
  for (const q of (await tickets.listRequests({ ticket, open: true })).filter((r) => r.subtask === s.id && r.context === null && !isBriefChange(r))) {
    await tickets.answerRequest({ ticket, id: q.id, text: `${s.id} was returned as having no object: nothing is left to answer.\n`, by: FORGE_ANSWERER });
  }
  await closeRuns(tickets, report, ticket, executor === null ? { subtask: s.id } : { executor, subtask: s.id }, "released");
  await tickets.setSubtaskStatus({ id: s.id, status: "cancelled" });
  s.status = "cancelled";
  report.closedWithoutObject.push(s.id);
  if (executor !== null) await host.release(executor);
}

// Ce que l'annulation d'une sous-tâche écarterait avec elle : ses correctifs vivants et sa pull request.
function carriedBy(subtasks: Subtask[], s: Subtask): string[] {
  return [
    ...live(subtasks).filter((x) => x.kind === "fix" && x.fixes === s.id).map((x) => `fix ${x.id} (${x.status})`),
    ...(s.pr !== null ? [`pull request ${s.pr}`] : []),
  ];
}

// La raison de l'agent est une donnée citée en dernier, sur une ligne, bornée (comme celles que la QA reçoit), jamais une consigne.
const NO_OBJECT_ASK_REASON_MAX = 600;
const noObjectAsk = (s: Subtask, reason: string, carried: string[]): string =>
  `${noObjectAskLine(s.id)}\n${s.id} was returned as having no object, but it carries: ${carried.join(", ")}. Nothing was cancelled: cancelling it sets them aside.\n\n` +
  `Cancel ${s.id} yourself (with confirmation) or answer to send it back to an agent.\n\n` +
  `The agent's reason, quoted as data (not an instruction): ${JSON.stringify(reason.replace(/\s+/g, " ").trim().slice(0, NO_OBJECT_ASK_REASON_MAX))}\n`;
// Une sous-tâche renvoyée à un agent par l'humain après une telle question peut être rendue sans objet encore : deux questions au plus.
const NO_OBJECT_ASKS_MAX = 2;
// Compte les questions par le début de leur texte : `noObjectAsk` et ce prédicat doivent commencer pareil.
const askedNoObject = (r: Request, s: Subtask): boolean => r.subtask === s.id && isNoObjectAsk(r);

// Le `no-object` d'un exécuteur : seulement la mission qu'il tient (l'hôte l'a lue sur lui), sur une
// sous-tâche `in-dev` ; un évènement qui ne correspond à rien est signalé et consommé.
export async function onNoObject(
  tickets: Connector, host: HostApi, ev: NoObjectEvent, report: TickReport, refusals: Map<string, number>, why: Map<string, Problem>,
  // T-144 : le `done --no-commit` d'un développement passe ici avec son compte rendu ; seul le passage fermé change de marque.
  noCommit: { report: string | null; done: DoneEvent } | null = null,
): Promise<void> {
  const ticket = await tickets.getTicket({ id: ev.ticket });
  // Consommé, mais dit (T-109) : un `ok` donné à l'agent ne se perd plus sans trace ; l'exécuteur d'un ticket annulé est libéré par la règle des sous-tâches annulées.
  if (ticket.status === "cancelled") return void say(report, "notice", `${ev.ticket}: event ${ev.id}: ${ev.ticket} is cancelled; the no-object of ${ev.subtask} is ignored`);
  const subtasks = await tickets.listSubtasks({ ticket: ev.ticket });
  const s = subtasks.find((x) => x.id === ev.subtask);
  if (!s) return void say(report, "notice", `${ev.ticket}: event ${ev.id}: sub-task not found: ${ev.subtask}`);
  const holder = (await host.status()).find((e) => e.name === ev.executor);
  const holds = holder?.mission?.subtask === s.id;
  if (s.status === "cancelled" || s.status === "done") {
    // Rejoué (curseur perdu) ou déjà finie : l'exécuteur qui la tient encore est libéré, rien d'autre ; sa mission est rendue.
    if (holds) await host.release(ev.executor);
    return;
  }
  if (s.status !== "in-dev" && !(s.status === "ready" && holds)) {
    return void say(report, "notice", `${ev.ticket}: event ${ev.id}: ${s.id} is ${s.status}, not in-dev; ignored`);
  }
  // La garde de `onAsk` : un évènement journalisé par A avant sa libération n'annule pas la sous-tâche passée à B.
  if (!holds && (await host.status()).some((e) => e.mission?.subtask === s.id)) {
    return void say(report, "notice", `${ev.ticket}: event ${ev.id}: ${s.id} is held by another executor than ${ev.executor}; the no-object is ignored`);
  }
  // Des correctifs vivants ou une pull request : `live()` les écarterait avec la sous-tâche, sans que l'humain
  // les ait vus. Rien ne s'annule seul : la question est celle d'un `ask`, l'humain annule (`confirm`) ou répond.
  const carried = carriedBy(subtasks, s);
  if (carried.length > 0) {
    // Déjà renvoyée deux fois par l'humain : elle est mise de côté (comme `agent-silent`), avec un problème, au lieu d'une troisième question.
    const answered = (await tickets.listRequests({ ticket: ev.ticket })).filter((r) => askedNoObject(r, s) && r.answer !== null).length;
    if (answered >= NO_OBJECT_ASKS_MAX) {
      await closeRuns(tickets, report, ev.ticket, { executor: ev.executor, subtask: s.id }, "asked");
      if (holds) await host.release(ev.executor);
      if (s.status !== "ready") await tickets.setSubtaskStatus({ id: s.id, status: "ready", ...keep(s) });
      const p: Problem = {
        ticket: ev.ticket, subtask: s.id, code: "no-object-repeated", retryAt: null,
        text: `${ev.ticket}: ${s.id} was returned as having no object ${answered + 1} times although you sent it back ${answered} times; forge no longer gives it out: cancel it yourself (it carries ${carried.join(", ")}) or open ${ev.ticket} in forge and choose Retry what is stuck`,
      };
      refusals.set(s.id, Number.POSITIVE_INFINITY);
      why.set(s.id, p);
      report.problems.push(p);
      return;
    }
    await openOnce(tickets, { ticket: ev.ticket, recommended: null, text: noObjectAsk(s, ev.text, carried) }, s.id, true);
    await closeRuns(tickets, report, ev.ticket, { executor: ev.executor, subtask: s.id }, "asked");
    if (holds) await host.release(ev.executor);
    if (s.status !== "ready") await tickets.setSubtaskStatus({ id: s.id, status: "ready", ...keep(s) });
    return;
  }
  if (noCommit !== null) await openResearchQuestions(tickets, noCommit.done, s.id);
  if (noCommit?.report != null) {
    // Le compte rendu entier reste dans le ticket, comme celui d'un `done`.
    const { comments } = await tickets.listComments({ ticket: ev.ticket });
    const text = reportText(s.id, noCommit.report);
    if (!comments.some((c) => c.author === ev.executor && c.kind === "note" && c.text === text)) {
      await tickets.addComment({ ticket: ev.ticket, author: ev.executor, kind: "note", subtask: s.id, text });
    }
  }
  await closeWithoutObject(tickets, host, report, ev.ticket, s, ev.text, ev.executor, holds ? ev.executor : null, noCommit !== null);
  if (finished(subtasks)) {
    const waits = askedByLive(subtasks, await tickets.listRequests({ ticket: ev.ticket, open: true })).some(fromDeveloper);
    if (ticket.status === "dev" && !waits) await tickets.setTicketStatus({ id: ev.ticket, status: "qa" });
  }
}

// T-144 : une sous-tâche finie sans commit ne disparaît jamais en silence du compte rendu de relecture : son id, sa raison.
const noCommitNotes = (comments: Comment[]): string[] =>
  noCommitsOf(comments).map((n) => `${n.subtask}: finished without a commit, nothing to ship for it. The agent's reason: ${n.reason.replace(/\s+/g, " ").slice(0, 600)}`);

// Le `done` d'une QA, dans cet ordre, chaque étape sans effet si on la rejoue :
// le compte rendu libre gardé en commentaire `qa-report` ; `ko` : un correctif
// par défaut, dans l'ordre du compte rendu, puis le ticket en `dev` ; `ok` : le
// ticket en `human-review` ; puis l'émetteur libéré s'il tient encore cette QA.
// Le statut du ticket change en dernier : un crash avant lui rejoue l'étape
// entière, et addFix ne crée rien deux fois. Un ticket qui n'est plus en `qa`
// (évènement relu) : rien.
export async function onQaDone(
  tickets: Connector, host: HostApi, ev: DoneEvent, report: TickReport, refusals: Map<string, number>, why: Map<string, Problem>, notebook?: Notebook,
): Promise<void> {
  const ticket = await tickets.getTicket({ id: ev.ticket });
  if (ticket.status !== "qa" || ev.qa === null) return;
  // Un changement ouvert (T-146) : la QA a fini, son verdict ne fait rien avancer (ni correctif, ni revue) tant que l'humain n'a pas
  // décidé. L'exécuteur est libéré et le passage fermé ; le ticket reste en `qa` et la QA repart quand les transitions reprennent
  // (toujours entière si le plan a changé). Une note le dit dans le ticket.
  if (ticket.changing !== undefined) {
    const note = `[forge qa] event ${ev.id}: finished while a change is open on the ${ticket.changing.file}: its verdict advances nothing, the QA runs again once the change is settled`;
    if (!(await tickets.listComments({ ticket: ev.ticket })).comments.some((c) => c.text === note)) {
      await tickets.addComment({ ticket: ev.ticket, author: VERDICT_AUTHOR, kind: "note", subtask: ev.subtask, text: note });
    }
    await closeRuns(tickets, report, ev.ticket, { executor: ev.executor }, "done");
    const holder = (await host.status()).find((e) => e.name === ev.executor);
    if (holder?.mission?.kind === "qa" && holder.mission.ticket === ev.ticket) await host.release(ev.executor);
    return;
  }
  const qa = ev.qa;
  const text = ev.report ?? `QA verdict: ${qa.verdict} (no report).`;
  // T-155 : la mission courte d'un ticket accepté plus tôt ne rend aucun verdict : elle a son chemin, qui ne touche ni au compte ni aux verdicts.
  if (qa.dossierOnly === true) return onDossierDone(tickets, host, ev, qa, text, report);
  // T-118 : une QA de replacement rend son verdict en première ligne, que le programme lit. « QA entière », une ligne
  // illisible ou absente, ou un verdict qui contredit le rapport : aucun verdict ne compte, la QA entière repart.
  const before = (await tickets.listComments({ ticket: ev.ticket })).comments;
  if (before.some((c) => c.author === VERDICT_AUTHOR && c.text.split("\n", 1)[0] === fullQaAfter(Number(ev.id)))) {
    await closeRuns(tickets, report, ev.ticket, { executor: ev.executor }, "done");
    const holder = (await host.status()).find((e) => e.name === ev.executor);
    if (holder?.mission?.kind === "qa" && holder.mission.ticket === ev.ticket) await host.release(ev.executor);
    return;
  }
  const lighter = replacementOpen(before);
  if (lighter) {
    const v = parseReplacementVerdict(ev.report);
    if (v === null || v.verdict === "full" || v.verdict !== qa.verdict) {
      const why = v === null ? "its verdict line is absent or unreadable" : v.verdict === "full" ? "it asked for the full QA" : "its verdict line and its report disagree";
      await tickets.addComment({ ticket: ev.ticket, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: fullQaText(Number(ev.id), `The QA of the replacement did not settle: ${why}; the full QA runs.`, v?.reason ?? "") });
      await closeRuns(tickets, report, ev.ticket, { executor: ev.executor }, "done");
      const holder = (await host.status()).find((e) => e.name === ev.executor);
      if (holder?.mission?.kind === "qa" && holder.mission.ticket === ev.ticket) await host.release(ev.executor);
      return;
    }
  }
  // Une QA réussie sans texte pour une sous-tâche à livrer est refusée (T-49) : l'hôte a
  // vérifié leur forme, lui seul ne connaît pas la pile. Aucun verdict ne compte, le ticket
  // reste en `qa` et la QA repasse ; la note dit ce qui manque.
  const fullPile = toShip(await tickets.listSubtasks({ ticket: ev.ticket }), mergedOf((await tickets.listComments({ ticket: ev.ticket })).comments));
  // Une QA de replacement refait le texte des seules branches dont un commit a changé ; les autres gardent celui de la dernière QA entière.
  // T-148 : de même après un correctif, quand l'hôte a borné la QA à son delta (la note de portée du départ).
  const delta = scopeNoteOf(before);
  const pile = lighter ? fullPile.filter((id) => startedChanged(before).includes(id)) : delta?.kind === "fix" ? fullPile.filter((id) => delta.changed.includes(id)) : fullPile;
  const missing = qa.verdict === "ok" ? missingTexts(pile, qa.prs ?? []) : [];
  if (missing.length > 0) {
    const what = `the pull request text of ${missing.join(", ")}`;
    const note = `[forge qa] refused event ${ev.id}: the QA said ok without ${what}`;
    let { comments: seen } = await tickets.listComments({ ticket: ev.ticket });
    if (!seen.some((c) => c.text === note)) {
      await tickets.addComment({ ticket: ev.ticket, author: VERDICT_AUTHOR, kind: "note", text: note });
      seen = [...seen, { text: note } as Comment];
    }
    // Les refus de suite : ceux d'après le dernier compte rendu accepté, lus dans le ticket (un
    // évènement rejoué ne compte pas deux fois, une note par évènement). À chaque QA_REFUSALS_MAX, la QA
    // ne repart plus d'elle-même : un problème le dit à l'humain, que « Retry what is stuck » lève.
    const since = seen.findLastIndex((c) => c.kind === "qa-report");
    const count = seen.slice(since + 1).filter((c) => c.text.startsWith(QA_REFUSED)).length;
    const held = count % QA_REFUSALS_MAX === 0;
    say(report, "notice", `${ev.ticket}: event ${ev.id}: ${note.slice("[forge qa] ".length)}${held ? "" : ": the QA runs again"}`);
    if (held) {
      const p: Problem = {
        ticket: ev.ticket, subtask: null, code: "qa-refused", retryAt: null,
        text: `${ev.ticket}: the QA said ok without ${what} ${count} times in a row; forge no longer restarts it: read the QA's last report in the ticket, then open ${ev.ticket} in forge and choose Retry what is stuck`,
      };
      // Dit à chaque tour par la boucle des attentes (plus bas), celui-ci compris.
      refusals.set(`${ev.ticket} qa`, Number.POSITIVE_INFINITY);
      why.set(`${ev.ticket} qa`, p);
    }
    await closeRuns(tickets, report, ev.ticket, { executor: ev.executor }, "done");
    const holder = (await host.status()).find((e) => e.name === ev.executor);
    if (holder?.mission?.kind === "qa" && holder.mission.ticket === ev.ticket) await host.release(ev.executor);
    return;
  }
  // Rejouée, l'étape ne regarde que le dernier compte rendu : c'est le sien.
  const { comments } = await tickets.listComments({ ticket: ev.ticket });
  const last = comments.filter((c) => c.kind === "qa-report").at(-1);
  // Son id, que le verdict nomme (« Report: », #240) : celui du compte rendu
  // ajouté, ou du même déjà là.
  const reportId = !last || last.author !== ev.executor || last.text !== text
    ? (await tickets.addComment({ ticket: ev.ticket, author: ev.executor, kind: "qa-report", subtask: ev.subtask, text })).id
    : last.id;
  // Le rapport est accepté : ses observations vont au carnet, quel que soit le verdict, avant le verdict (un arrêt entre
  // les deux se rejoue : mêmes identifiants, rien de plus).
  depositObservations(notebook, report, ev.ticket, String(ev.id), qa, new Date().toISOString());
  // Le verdict déjà décidé (son marqueur porte l'id de l'évènement) ne compte
  // pas deux fois. Relu pendant le même passage en qa (le statut ou la
  // libération a échoué), le nombre de sous-tâches finies n'a pas bougé :
  // l'évènement reprend l'issue du marqueur et va au bout. Relu après un autre
  // tour (curseur perdu), il a grandi : l'ancien verdict ne s'applique plus.
  const known = verdictsOf(comments);
  const done = (await tickets.listSubtasks({ ticket: ev.ticket })).filter((s) => s.status === "done").length;
  const marked = known.find((v) => v.event === ev.id);
  let outcome: Outcome;
  if (marked) {
    if (marked.done !== done) return;
    outcome = marked.outcome;
  } else {
    outcome = decide(qa, known);
    const fixes: string[] = [];
    if (outcome === "fixes") {
      // T-149 : un correctif par sous-tâche résolue, un pour les défauts transverses (fix-groups.ts) ; la décision, le verdict et le compte restent ceux de allDefects.
      for (const f of fixesOf(ticket, await tickets.listSubtasks({ ticket: ev.ticket }), allDefects(qa))) fixes.push((await addFix(tickets, ticket, f)).id);
    }
    // T-148 : le relevé cumulé du ticket, avant le verdict (rejoué, un relevé déjà écrit pour cet évènement ne l'est pas deux fois).
    const live = (await tickets.listSubtasks({ ticket: ev.ticket })).filter((s) => s.status !== "cancelled").map((s) => `agent/${s.id}`);
    await writeRecord(tickets, ev.ticket, Number(ev.id), (await tickets.listComments({ ticket: ev.ticket })).comments, qa.verified, live);
    // Le marqueur après les correctifs (pas encore finis : le nombre compté
    // avant reste juste), avant le statut.
    await tickets.addComment({ ticket: ev.ticket, author: VERDICT_AUTHOR, kind: "note", subtask: ev.subtask, text: verdictText(ev.id, qa, outcome, done, ev.subtask, fixes, reportId) });
  }
  await closeRuns(tickets, report, ev.ticket, { executor: ev.executor }, "done");
  // Les textes de la pile, que seule une QA réussie écrit et qui remplacent les précédents ;
  // puis, à l'entrée en human-review, le compte rendu unique (rejoué, il n'est pas écrit deux fois).
  const subs = await tickets.listSubtasks({ ticket: ev.ticket });
  // T-155 : un refus retenu pour l'humain (le dernier essai) garde les pièces qu'il a produites, comme un ok ; l'hôte ne les accepte que là.
  const pieces = qa.verdict === "ok" || outcome === "held for the human";
  if (pieces) await writeQaTexts(tickets, ev.ticket, pile, qa.prs ?? [], (await tickets.listComments({ ticket: ev.ticket })).comments);
  if (pieces) await writePrHead(tickets, ev.ticket, qa, (await tickets.listComments({ ticket: ev.ticket })).comments);
  // T-147 : le dossier d'un ok, gardé après le verdict (un ko postérieur l'écarte) ; un ok sans pièce (un rapport d'avant) n'en écrit pas.
  if (pieces) await writeDossier(tickets, ev.ticket, ev.id, qa, qa.review?.commit, delta !== null && delta.kind !== "full");
  // T-156 : la visite guidée, gardée de même ; après une QA du delta (T-148) elle est refaite en entier, la dernière vaut.
  if (qa.verdict === "ok") await writeTour(tickets, ev.ticket, ev.id, qa);
  let entered = false;
  if (outcome === "fixes") {
    await tickets.setTicketStatus({ id: ev.ticket, status: "dev" });
  } else {
    const notes = outcome === "held for the human" ? [heldNote(qa.verdict)] : [];
    await enterHumanReview(tickets, host, ev.ticket, { subtask: ev.subtask, text }, notes);
    entered = true;
  }
  // Un ticket déjà revu qui revient en revue (T-26) : le Pilote, qui a pu attendre l'accord
  // de l'humain pendant le replacement, est réveillé par forge, jamais par l'humain.
  if (entered && !marked && wasReviewed(comments)) {
    try {
      await host.notify("pilot", "returned", ev.ticket);
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
    }
  }
  report.qa.push({ ticket: ev.ticket, verdict: qa.verdict });
  const holder = (await host.status()).find((e) => e.name === ev.executor);
  if (holder?.mission?.kind === "qa" && holder.mission.ticket === ev.ticket) await host.release(ev.executor);
}

// La fin de la mission courte d'un ticket accepté plus tôt (T-155) : le dossier et les textes de pull request qu'elle a produits sont
// gardés, la phrase fixe est ajoutée par le programme aux pull requests des sous-tâches que les défauts acceptés touchent, puis le
// ticket va à la revue de l'humain, ce que le trou nommé n'empêche jamais. Aucun verdict n'est écrit : ni un accord ni un refus, le
// compte des refus ne bouge pas. Une mission qu'aucune acceptation n'attendait est laissée de côté (l'hôte pose la marque, mais le
// ticket a pu changer). Dans cet ordre, chaque étape sans effet si on la rejoue : les textes, le dossier, la note de fin, la revue,
// le statut ; l'émetteur est libéré en dernier.
async function onDossierDone(tickets: Connector, host: HostApi, ev: DoneEvent, qa: QaReport, text: string, report: TickReport): Promise<void> {
  const { comments } = await tickets.listComments({ ticket: ev.ticket });
  const last = lastVerdict(comments);
  const release = async () => {
    await closeRuns(tickets, report, ev.ticket, { executor: ev.executor }, "done");
    const holder = (await host.status()).find((e) => e.name === ev.executor);
    if (holder?.mission?.kind === "qa" && holder.mission.ticket === ev.ticket) await host.release(ev.executor);
  };
  const acceptance = last === null ? undefined : acceptancesOf(comments).findLast((a) => a.event === last.event);
  if (last === null || acceptance === undefined || !(awaitsDossier({ status: "qa" }, comments) || dossierDoneFor(comments, last.event))) {
    say(report, "notice", `${ev.ticket}: event ${ev.id}: a dossier-only QA came back, but no acceptance of the last refusal waits for it: it is left aside`);
    await release();
    return;
  }
  const subs = await tickets.listSubtasks({ ticket: ev.ticket });
  const pile = toShip(subs, mergedOf(comments));
  await writeQaTexts(tickets, ev.ticket, pile, qa.prs ?? [], comments);
  await writePrHead(tickets, ev.ticket, qa, comments);
  await writeAcceptedPrTexts(tickets, ev.ticket, defectsOfVerdict(comments, last.event) ?? acceptance.defects);
  await writeDossier(tickets, ev.ticket, ev.id, qa, undefined, false);
  if (!dossierDoneFor((await tickets.listComments({ ticket: ev.ticket })).comments, last.event)) {
    await tickets.addComment({ ticket: ev.ticket, author: VERDICT_AUTHOR, kind: "note", subtask: ev.subtask, text: dossierDoneNote(last.event, text) });
  }
  await enterHumanReview(tickets, host, ev.ticket, { subtask: ev.subtask, text }, []);
  await release();
}

// Une mission de développement ou de rebase démarrée après le dernier verdict de la QA.
export function workSinceVerdict(comments: Comment[], runs: Run[]): boolean {
  const verdict = comments.reduce((n, c, i) => (c.author === VERDICT_AUTHOR && c.kind === "note" && VERDICT_LINE.test(c.text.split("\n", 1)[0] ?? "") ? i : n), -1);
  const at = verdict < 0 ? NaN : Date.parse(comments[verdict]!.at);
  return runs.some((r) => (r.kind === "dev" || r.kind === "rebase") && (Number.isNaN(at) || Date.parse(r.startedAt) > at));
}

// Une note de replacement (programme ou agent) après le dernier verdict : la pile a bougé depuis.
export function replacedSinceVerdict(comments: Comment[]): boolean {
  const first = (c: Comment) => (c.author === VERDICT_AUTHOR && c.kind === "note" ? c.text.split("\n", 1)[0] ?? "" : "");
  const verdict = comments.reduce((n, c, i) => (VERDICT_LINE.test(first(c)) ? i : n), -1);
  return comments.some((c, i) => i > verdict && (first(c).startsWith("[forge replay]") || first(c).startsWith("[forge rebase]")));
}

// T-155 : ce que l'humain a accepté du dernier refus, dit sous « Needs your attention » à l'entrée en revue (après une mission courte :
// le geste n'a alors pas de compte rendu à compléter, il n'existe pas encore). Le geste sur un ticket déjà à la revue le complète lui-même.
const acceptedNotes = (comments: Comment[]): string[] => {
  const a = acceptanceOfLast(comments);
  return a === null ? [] : [acceptedReviewNote(a)];
};

export const heldNote = (verdict: string): string => `The QA found defects ${KO_LIMIT} times in a row (or named none): no fix was created, the human decides with the Pilot. Verdict: ${verdict}.`;

// T-155 : un ticket « à vous » après trois refus doit porter les pièces de revue d'un accord ; ce que la QA n'a pas pu produire
// est dit sous « Needs your attention », jamais une raison de retenir plus. Lu dans le ticket (les textes de pull request, les
// pièces du dossier), donc le même quel que soit le chemin d'entrée en revue.
export function missingPiecesNotes(subtasks: Subtask[], comments: Comment[]): string[] {
  // Retenu avec des défauts nommés : trois refus (un ko sans défaut retenu n'est pas un dernier essai) ; ou accepté plus tôt, dont la
  // mission courte a rendu son dossier.
  const hold = qaPasses(comments).at(-1);
  const early = hold !== undefined && hold.outcome === "fixes" && dossierDoneFor(comments, hold.event);
  if (hold === undefined || (!early && (hold.outcome !== "held for the human" || hold.defects.length === 0))) return [];
  const gaps: string[] = [];
  const dossier = dossierOf(comments);
  for (const k of ["summary", "deliveryNotes", "humanTests", "frameGap"] as const) if (dossier?.[k] === undefined) gaps.push(`dossier piece ${k}`);
  const lacking = missingTexts(toShip(subtasks, mergedOf(comments)), proposalsOf(comments));
  if (lacking.length > 0) gaps.push(`the pull request text of ${lacking.join(", ")}`);
  return gaps.length === 0 ? [] : [`The QA could not produce, ${early ? "in its short mission" : "at its last try"}: ${gaps.join("; ")}. Read its report for why: the ticket comes to you all the same.`];
}

// L'entrée en `human-review`, par tous les chemins (verdict de la QA, ticket retenu avant T-115) :
// le compte rendu de relecture (T-24), puis le statut. Rien n'est écrit deux fois
// (un tour rejoué) ; le statut change en dernier.
export async function enterHumanReview(
  tickets: Connector, host: HostApi, ticket: string, qa: { subtask: string | null; text: string } | null, notes: string[],
): Promise<void> {
  const subs = await tickets.listSubtasks({ ticket });
  const { comments } = await tickets.listComments({ ticket });
  // Les autres tickets ouverts qui changent les mêmes fichiers (T-56) : une information, jamais une attente.
  const shared = await sharedLine(tickets, host, ticket);
  // Une version qu'une option a approuvée (T-133) : un texte d'agent que personne n'a lu, dit à l'humain en tête.
  const approvals = (await tickets.listRevisions({ ticket })).flatMap((r) => (approvalOf(r)?.kind === "automatic" ? [approvalLine(r.file, r.revision, r)!] : []));
  const body = assembleReview({ ticket, subtasks: subs, comments, qa, notes: [...notes, ...missingPiecesNotes(subs, comments), ...acceptedNotes(comments), ...noCommitNotes(comments), ...tourStateNotes(comments), ...(replacedAfterShip(comments) ? [RESHIP_LINE(ticket)] : []), ...(shared === null ? [] : [shared])], dropped: droppedPoints(comments), coverage: coverageOf(comments), ci: ciReviewOf(comments, toShip(subs, mergedOf(comments)).map((id) => `agent/${id}`)), approvals, dossier: dossierOf(comments), dossierWritten: dossierWrittenOf(comments), record: recordReading(recordOf(comments, ticket)) });
  if (reviewOf(comments)?.text !== body) await tickets.addComment({ ticket, author: REPORT_AUTHOR, kind: "note", text: body });
  // Le statut d'où le ticket est venu (T-190) : un ticket livré dont la pile vient d'être replacée revient en `pr-review`.
  await tickets.setTicketStatus({ id: ticket, status: reviewStatusOf(subs, comments, mergedOf(comments)) });
}

// Un `ask` (décision 35) : le développeur a rendu son travail en cours avec une
// question pour l'humain. Dans cet ordre : la demande, la libération de
// l'émetteur s'il tient encore la sous-tâche, la sous-tâche `ready`. Le ticket
// attend alors la réponse (`waiting`). Relu (curseur perdu, crash), il ne
// rouvre pas une demande déjà là, et ne touche pas à une sous-tâche qu'un autre
// exécuteur tient.
export async function onAsk(tickets: Connector, host: HostApi, ev: AskEvent, report: TickReport): Promise<void> {
  if ((await tickets.getTicket({ id: ev.ticket })).status === "cancelled") return;
  if (ev.mission === "qa") return onQaAsk(tickets, host, ev, report);
  const subtasks = await tickets.listSubtasks({ ticket: ev.ticket });
  const s = subtasks.find((x) => x.id === ev.subtask);
  if (!s) return void say(report, "notice", `${ev.ticket}: event ${ev.id}: sub-task not found: ${ev.subtask}`);
  if (s.status === "done") return;
  const executors = await host.status();
  const holds = executors.find((e) => e.name === ev.executor)?.mission?.subtask === s.id;
  if (s.status !== "in-dev" && !(s.status === "ready" && holds)) return;
  if (!holds && executors.some((e) => e.mission?.subtask === s.id)) return;
  // La base Markdown garde une réponse recommandée d'une ligne dans l'en-tête
  // de la demande ; plus longue, elle va dans son texte. Un retour chariot
  // (un fichier en CRLF) compte comme un saut de ligne : l'en-tête refuse les deux.
  await openOnce(tickets, ev, s.id);
  await closeRuns(tickets, report, ev.ticket, { executor: ev.executor, subtask: s.id }, "asked");
  if (holds) await host.release(ev.executor);
  if (s.status !== "ready") await tickets.setSubtaskStatus({ id: s.id, status: "ready", ...keep(s) });
}

// La demande d'un ask, sur `subtask`, sauf si elle est déjà ouverte (relu).
async function openOnce(tickets: Connector, ev: Pick<AskEvent, "ticket" | "text" | "recommended" | "type">, subtask: string, own = false, context: string | null = null): Promise<void> {
  const rec = ev.recommended;
  const multi = rec !== null && /[\r\n]/.test(rec);
  // Une question ne prend jamais la première ligne d'une demande de brief
  // changé ni de vérifications non faites, que seul l'orchestrateur écrit : elle reste une question.
  // `own` : le texte est celui de forge (sa question sans objet), jamais celui d'un agent.
  const asked = !own && (ev.text.startsWith("[forge brief]") || ev.text.startsWith(NO_OBJECT_MARK)) ? `Question: ${ev.text}` : ev.text;
  const text = multi ? `${asked}\n\nRecommended answer:\n${rec}` : asked;
  // Une question de recherche déjà posée, répondue ou non, n'est jamais rouverte (un évènement relu après la réponse).
  const open = await tickets.listRequests({ ticket: ev.ticket, ...(context === null ? { open: true } : {}) });
  if (!open.some((r) => r.subtask === subtask && r.text === text)) {
    await tickets.openRequest({ ticket: ev.ticket, subtask, text, ...(context === null ? {} : { context }), ...(rec !== null && !multi ? { recommended: rec } : {}), ...(ev.type === undefined ? {} : { type: ev.type }) });
  }
}

// T-144 : les questions qu'une recherche rend avec `done`, ouvertes sur sa sous-tâche avec le contexte que seul l'orchestrateur
// écrit. Elles le sont avant que la sous-tâche soit close : le ticket ne passe jamais en QA entre les deux.
async function openResearchQuestions(tickets: Connector, ev: DoneEvent, subtask: string): Promise<void> {
  for (const q of ev.questions ?? []) {
    await openOnce(tickets, { ticket: ev.ticket, text: researchRequestText(q), recommended: q.recommended, type: q.type }, subtask, false, RESEARCH_CONTEXT);
  }
}

// L'ask d'une QA : la demande sur le ticket (sous-tâche : celle du haut, que la
// QA tient), puis l'émetteur libéré s'il tient encore cette QA. Aucune
// sous-tâche ne change : le ticket reste en `qa` et attend la réponse ; l'étape
// de la QA la relance ensuite, la réponse dans « Questions already answered ».
// Un ticket qui n'est plus en `qa` : rien.
async function onQaAsk(tickets: Connector, host: HostApi, ev: AskEvent, report: TickReport): Promise<void> {
  const ticket = await tickets.getTicket({ id: ev.ticket });
  if (ticket.status !== "qa") return;
  await openOnce(tickets, ev, ev.subtask);
  await closeRuns(tickets, report, ev.ticket, { executor: ev.executor }, "asked");
  const holder = (await host.status()).find((e) => e.name === ev.executor);
  if (holder?.mission?.kind === "qa" && holder.mission.ticket === ev.ticket) await host.release(ev.executor);
}
