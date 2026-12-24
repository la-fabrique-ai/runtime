import type {
  Connector,
} from "../tickets/connector.ts";
import { ciQaSection } from "./ci-mission.ts";
import {
  ConnectorError,
} from "../../../../shared/src/ticket/model.ts";
import type {
  Comment,
  Subtask,
} from "../../../../shared/src/ticket/model.ts";
import {
  isPrepareFailure,
  isReadRefusal,
} from "../../../../shared/src/ticket/prepare-messages.ts";
import {
  HostError,
  HostTimeout,
} from "./host-client.ts";
import type {
  HostApi,
} from "./host-client.ts";
import {
  type DoneEvent,
  type ExecutorStatus,
  type HeldMission,
  type MissionSpec,
  type StackState,
} from "../../../../shared/src/container-api/missions.ts";
import type {
  Notebook,
} from "./notebook.ts";
import {
  readLinks,
} from "../../../../shared/src/ticket/brief-links.ts";
import {
  MERGED_LINE,
  mergedOf,
} from "../../../../shared/src/ticket/merged.ts";
import {
  askedByLive,
  stacksToWatch,
} from "./rule.ts";
import type {
  QaCandidate,
} from "./rule.ts";
import {
  dossierInstruction,
  missionFiles,
  qaInstruction,
  recheckInstruction,
  replacementQaInstruction,
} from "./instruction.ts";
import { fixScopeOf, stackNoteText } from "./fix-qa-scope.ts";
import { scopeNoteText, writeScopeNote } from "./qa-record.ts";
import {
  reportsFile,
} from "./reports-file.ts";
import {
  changedSubtasks,
  fullQaText,
  handed,
  replacementOpen,
  scopeOf,
  startedText as replacementStartedText,
} from "./replacement-qa.ts";
import {
  KO_LIMIT,
  koStreak,
  VERDICT_AUTHOR,
  VERDICT_LINE,
  verdictsOf,
} from "../../../../shared/src/ticket/verdicts.ts";
import { noCommitsOf } from "../../../../shared/src/ticket/no-commit.ts";
import { acceptancesOf, awaitsDossier, defectsOfVerdict, stoppedOf } from "../../../../shared/src/ticket/accept.ts";
import { lastVerdict } from "../../../../shared/src/ticket/verdicts.ts";
import {
  noObjectsOf,
  reviewOf,
  REPORT_AUTHOR,
  toShip,
  withAttention,
} from "../../../../shared/src/ticket/review.ts";
import {
  pendingReviews,
} from "../../../../shared/src/ticket/deposit.ts";
import {
  stackedOn,
} from "./waits.ts";
import {
  examOf,
  findingOf,
  nothingText,
  parseVerdict,
  RECHECK_RESULT,
  RECHECK_RUNNING,
  RECHECK_STARTED,
  reachedText,
  replaceText,
  unreachedAt,
  unreachedText,
  resultText,
  startedText,
  verifiedPoint,
  verifiedText,
  type Exam,
  type Result,
} from "./advance.ts";
import {
  answeredByForge,
  fromDeveloper,
} from "../../../../shared/src/ticket/waiting.ts";
import {
  replaceFrom,
} from "./stacks.ts";
import {
  codeOf,
  createPending,
  describe,
  Failed,
  local,
  message,
  openRunOf,
  refusalCode,
  releaseRun,
  say,
  staleIndex,
  type TickReport,
  unansweredBy,
  waitedPassedQa,
} from "./tick.ts";

// Le délai après la dernière fusion notée d'un ticket en `pr-review`, avant de replacer le reste de sa pile (T-126).
export const MERGE_SETTLE_MS = 5 * 60_000;

// L'heure de la dernière note `[forge pr] merged:` du ticket (ms), ou -Infinity.
export function lastMergeNote(comments: Comment[]): number {
  let last = Number.NEGATIVE_INFINITY;
  for (const c of comments) {
    if (c.author !== "orchestrator" || c.kind !== "note" || !MERGED_LINE.test(c.text.split("\n", 1)[0] ?? "")) continue;
    const at = Date.parse(c.at);
    if (Number.isFinite(at) && at > last) last = at;
  }
  return last;
}

// Les tickets après leur QA, lus à part (la photographie ne tient que `dev` et
// `qa`). Un ticket qui attend une réponse n'est pas renvoyé ; une erreur de
// l'hôte est un problème, et rien ne change.
export async function watchStacks(tickets: Connector, host: HostApi, report: TickReport, touched: Set<string>, held: Set<string>, settled: Set<string>, examHeld: Set<string>, exams: DueExam[], t: number): Promise<void> {
  let listed;
  try {
    listed = await tickets.listTickets({ status: ["human-review", "pr-review"] });
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `stacks after QA: ${message(e)}`);
    return;
  }
  for (const ticket of listed.tickets) {
    // Ni replacement (par le programme ou par un agent), ni examen, ni correctif créé pour un ticket en pause (T-145) :
    // sa pile ne bouge pas avant la reprise. La fusion de ses pull requests reste notée (`closeMergedTickets`).
    // Un changement ouvert (T-146) retient de même : rien de ce qui est fait sur l'ancien texte ne repart avant que l'humain ait décidé.
    if (ticket.parked !== undefined || ticket.changing !== undefined) continue;
    let subtasks: Subtask[];
    let merged: Set<string>;
    let lastMerge = Number.NEGATIVE_INFINITY;
    try {
      // Les correctifs d'une revue déposée pendant un replacement ou une QA (T-26) :
      // le ticket est en revue, premier moment sûr ; créés une seule fois (la
      // revue est marquée créée), le ticket repasse `dev`.
      const comments = (await tickets.listComments({ ticket: ticket.id })).comments;
      const waiting = pendingReviews(comments);
      if (waiting.length > 0) {
        await createPending(tickets, host, ticket, waiting);
        touched.add(ticket.id);
        continue;
      }
      subtasks = await tickets.listSubtasks({ ticket: ticket.id });
      if (askedByLive(subtasks, await tickets.listRequests({ ticket: ticket.id, open: true })).some(fromDeveloper)) continue;
      merged = mergedOf(comments);
      lastMerge = lastMergeNote(comments);
    } catch (e) {
      if (!local(e)) throw e;
      say(report, codeOf(e), `${ticket.id}: ${message(e)}`);
      continue;
    }
    const watched = stacksToWatch([{ ticket, subtasks, merged, from: await stackedOn(tickets, ticket, true) }]);
    say(report, "ticket-invalid", ...watched.problems.filter((p) => !p.includes("QA comes with part 4")));
    for (const q of watched.candidates) {
      let states;
      try {
        states = await host.stack(q.stack);
      } catch (e) {
        if (!(e instanceof HostError)) throw e;
        say(report, "host-error", `${q.ticket.id}: stack: ${e.message}`);
        continue;
      }
      const stale = staleIndex(states, q.stack[0]?.fromTicket === true && !(await waitedPassedQa(tickets, q.ticket)));
      if (stale < 0) {
        // Un ticket tenu sur la branche d'un ticket qui n'a pas repassé sa QA n'est pas dit vérifié.
        if (!(q.stack[0]?.fromTicket === true && !(await waitedPassedQa(tickets, q.ticket)))) await judgeAdvance(tickets, host, q, states[0], report, { touched, held, settled, examHeld, exams, t });
        continue;
      }
      // Entre deux fusions d'une même pile (T-126) : en `pr-review`, la pile dont le bas vient d'être fusionné ne
      // repart ni en QA ni au replacement avant un court délai après la dernière fusion notée. L'hôte et son miroir
      // d'origine apprennent les fusions l'une après l'autre ; une pile jugée en conflit avec la base dans cet
      // intervalle l'est sur un état qui bouge. Le tour suivant la relit (un conflit qui reste est replacé alors).
      if (q.ticket.status === "pr-review" && t - lastMerge < MERGE_SETTLE_MS) continue;
      touched.add(q.ticket.id);
      // La QA repasse toujours : le ticket retourne en `qa` AVANT le replacement, pour
      // qu'un arrêt au milieu ne laisse pas une pile à jour dans `human-review`, sans QA.
      // Interrompu, le tour suivant retrouve le ticket en `qa` et la pile à finir de replacer ;
      // si une branche va à un agent, `sendBack` le remet en `dev`.
      // La note d'abord, le statut ensuite : un statut posé sans note (un écrit qui échoue
      // entre les deux) laisserait le passage en revue d'un ticket retenu (T-115) croire la pile inchangée.
      try {
        const line = `[forge replay] ${q.ticket.id} goes back to QA: ${q.stack[stale]!.branch} is not on the tip of ${q.stack[stale]!.base}, the stack is replaced first.`;
        const { comments } = await tickets.listComments({ ticket: q.ticket.id });
        if (comments.at(-1)?.text.split("\n", 1)[0] !== line) {
          await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: q.subtasks[stale]!.id, text: `${line}\n` });
        }
        await tickets.setTicketStatus({ id: q.ticket.id, status: "qa" });
        q.ticket.status = "qa";
      } catch (e) {
        if (!local(e)) throw e;
        say(report, codeOf(e), `${q.ticket.id}: to qa: ${message(e)}`);
        continue;
      }
      await replaceFrom(tickets, host, q, stale, report, held, settled);
    }
  }
}

// Un ticket relu dont la base a seulement avancé et qui n'entre pas en conflit (T-56). L'hôte dit, en lecture
// seule, ce qui est arrivé depuis le point vérifié et si la pile en change un fichier :
// - aucun fichier en commun (cas 1) : rien ne se passe (ni mission, ni replacement, ni QA, le statut reste,
//   le ticket est affiché en retard) ; le point vérifié avance, par une note : une avance de plus ne regarde que
//   ce qui est arrivé depuis ;
// - des fichiers en commun (cas 2) : un examen court, en lecture seule, confié à un exécuteur (`recheck`), un
//   seul à la fois par ticket ; son verdict est lu au tour où il arrive (`onRecheckDone`) et appliqué ici :
//   « rien à faire » avance le point vérifié et laisse la raison à l'humain, « à replacer » (ou un verdict
//   absent, illisible) repasse le ticket en QA après le replacement, la QA recevant ce que l'agent a relevé ;
// - une base réécrite, un hôte qui ne sait pas répondre : le chemin d'avant, rien de plus.
// Le conflit de texte (cas 3) n'arrive jamais ici : `staleIndex` l'a déjà envoyé au replacement.
// Le code du ticket n'a pas changé ici.
export type DueExam = { q: QaCandidate; exam: Pick<Exam, "since" | "tip">; builtOn: string };
type Judging = { touched: Set<string>; held: Set<string>; settled: Set<string>; examHeld: Set<string>; exams: DueExam[]; t: number };

async function judgeAdvance(
  tickets: Connector, host: HostApi, q: QaCandidate, first: { behind: boolean; current: boolean; builtOn: string | null } | undefined, report: TickReport, j: Judging,
): Promise<void> {
  if (first === undefined || !first.behind || !first.current || first.builtOn === null) return;
  const base = q.stack[0]!;
  const builtOn = first.builtOn;
  try {
    const { comments } = await tickets.listComments({ ticket: q.ticket.id });
    const exam = examOf(comments, base.base, builtOn);
    if (exam !== null) {
      // L'examen en cours n'est pas doublé ; rendu, son verdict s'applique.
      if (exam.result === null) {
        if (j.examHeld.has(q.ticket.id)) return;
        // T-71 : un examen qu'aucun exécuteur n'a pris dans RECHECK_MAX_MS (ou perdu) ne laisse pas le ticket en
        // revue sans jugement : le repli est le chemin d'aujourd'hui, comme un examen sans verdict.
        if (j.t - exam.at > RECHECK_MAX_MS) {
          await noteResult(tickets, q.ticket.id, "orchestrator", "none", "");
          const fresh = (await tickets.listComments({ ticket: q.ticket.id })).comments;
          return await applyExam(tickets, host, q, { ...exam, result: "none", reason: "" }, builtOn, fresh, report, j);
        }
        j.exams.push({ q, exam, builtOn });
        return;
      }
      return await applyExam(tickets, host, q, exam, builtOn, comments, report, j);
    }
    const since = verifiedPoint(comments, base.base, builtOn);
    const a = await host.arrived(base.repository, base.base, `agent/${q.top.id}`, since);
    // Une réponse de l'hôte, même sans avance, termine le silence noté : une erreur plus tard repart de zéro.
    if (unreachedAt(comments, base.base, builtOn) !== null) {
      await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: reachedText(q.ticket.id, base.base) });
    }
    if (!a.advanced || a.tip === since) return;
    if (a.sharedCount > 0) {
      // Le début de l'examen est écrit avant la mission : un tour rejoué le retrouve, sans en lancer un second.
      await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: startedText(q.ticket.id, base.base, since, a.tip, builtOn) });
      j.exams.push({ q, exam: { since, tip: a.tip }, builtOn });
      return;
    }
    await tickets.addComment({
      ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null,
      text: verifiedText(q.ticket.id, base.base, a.tip, builtOn, a),
    });
  } catch (e) {
    if (e instanceof HostError) {
      say(report, "host-error", `${q.ticket.id}: arrived: ${e.message}`);
      return await unreached(tickets, host, q, builtOn, report, j);
    }
    if (!local(e)) throw e;
    say(report, codeOf(e), `${q.ticket.id}: verified point: ${message(e)}`);
  }
}

// T-71 : l'hôte ne sait pas dire ce qui est arrivé. Le premier silence est noté (le point de départ du délai) ; un
// silence qui dure plus de RECHECK_MAX_MS repasse le ticket par le replacement, le chemin d'aujourd'hui.
async function unreached(tickets: Connector, host: HostApi, q: QaCandidate, builtOn: string, report: TickReport, j: Judging): Promise<void> {
  const base = q.stack[0]!;
  try {
    const comments = (await tickets.listComments({ ticket: q.ticket.id })).comments;
    const since = unreachedAt(comments, base.base, builtOn);
    if (since === null) {
      await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: unreachedText(q.ticket.id, base.base, verifiedPoint(comments, base.base, builtOn), builtOn) });
      return;
    }
    if (j.t - since <= RECHECK_MAX_MS) return;
    j.touched.add(q.ticket.id);
    const line = `[forge replay] ${q.ticket.id} goes back to QA: the host could not say what arrived on ${base.base} for too long, the stack is replaced first.\n`;
    await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: q.top.id, text: line });
    await tickets.setTicketStatus({ id: q.ticket.id, status: "qa" });
    q.ticket.status = "qa";
    await replaceFrom(tickets, host, q, 0, report, j.held, j.settled);
  } catch (e) {
    if (e instanceof HostError) return say(report, "host-error", `${q.ticket.id}: replace after arrived: ${e.message}`);
    if (!local(e)) throw e;
    say(report, codeOf(e), `${q.ticket.id}: arrived stays silent: ${message(e)}`);
  }
}

// Le verdict d'un examen rendu, appliqué à la pile qu'il a regardée. Il ne peut que laisser le ticket où il
// est (rien à faire) ou le renvoyer en QA après le replacement : jamais avancer un ticket ni fermer une demande.
async function applyExam(
  tickets: Connector, host: HostApi, q: QaCandidate, exam: Exam, builtOn: string, comments: Comment[], report: TickReport, j: Judging,
): Promise<void> {
  const base = q.stack[0]!;
  if (exam.result === "nothing") {
    const text = nothingText(q.ticket.id, base.base, exam.tip, builtOn, exam.reason);
    // Le compte rendu de relecture d'abord (le même texte s'il y est déjà), la note ensuite : une note écrite
    // clôt l'examen, et la raison ne se perdrait plus.
    const review = reviewOf(comments);
    if (review !== null) {
      const body = withAttention(review.text, text.split("\n").filter((l) => !l.startsWith("Point: ")).join("\n"));
      if (body !== review.text) await tickets.addComment({ ticket: q.ticket.id, author: REPORT_AUTHOR, kind: "note", text: body });
    }
    await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text });
    return;
  }
  // « À replacer », ou aucun verdict lisible : le chemin d'aujourd'hui. La note d'abord, le statut ensuite.
  j.touched.add(q.ticket.id);
  const line = replaceText(q.ticket.id, base.base, exam.tip, exam.result === "none", exam.reason);
  if (comments.at(-1)?.text !== line) await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: q.top.id, text: line });
  await tickets.setTicketStatus({ id: q.ticket.id, status: "qa" });
  q.ticket.status = "qa";
  await replaceFrom(tickets, host, q, 0, report, j.held, j.settled);
}

// Le résultat d'un examen, écrit une fois : après la dernière note `started` sans résultat. Un évènement
// rejoué, ou un examen déjà clos, n'écrit rien. Rend vrai si le résultat vient d'être écrit.
export async function noteResult(tickets: Connector, ticket: string, executor: string, result: Result, reason: string): Promise<boolean> {
  const { comments } = await tickets.listComments({ ticket });
  const verdict = comments.reduce((n, c, i) => (c.author === VERDICT_AUTHOR && c.kind === "note" && VERDICT_LINE.test(c.text.split("\n", 1)[0] ?? "") ? i : n), -1);
  const firstOf = (c: Comment) => (c.author === VERDICT_AUTHOR && c.kind === "note" ? c.text.split("\n", 1)[0] : "");
  let s = -1;
  for (let i = comments.length - 1; i > verdict; i--) if (firstOf(comments[i]!) === RECHECK_STARTED) { s = i; break; }
  if (s < 0 || comments.slice(s + 1).some((c) => firstOf(c) === RECHECK_RESULT)) return false;
  await tickets.addComment({ ticket, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: resultText(result, executor, reason) });
  return true;
}

// Un examen rendu (`done` d'une mission `recheck`) : son verdict est lu, borné, et noté ; sans verdict lisible, c'est
// « à replacer ». L'exécuteur est libéré. Rien d'autre : le ticket n'est touché qu'au tour de `watchStacks`.
export async function onRecheckDone(tickets: Connector, host: HostApi, ev: DoneEvent, report: TickReport): Promise<void> {
  const v = parseVerdict(ev.report);
  await noteResult(tickets, ev.ticket, ev.executor, v === null ? "none" : v.verdict, v === null ? "" : v.reason);
  const holder = (await host.status()).find((e) => e.name === ev.executor);
  if (holder?.mission?.kind === "recheck" && holder.mission.ticket === ev.ticket) await releaseRun(tickets, host, report, ev.executor, ev.ticket);
}

// Un examen n'est tenu que tant que son ticket attend dans une revue, et pas au-delà de RECHECK_MAX_MS : un
// ticket qui en est sorti (correctifs, annulation), ou un agent qui ne rend rien, libère l'exécuteur ; sans
// verdict, « à replacer ».
export const RECHECK_MAX_MS = 20 * 60_000;
export async function settleRechecks(tickets: Connector, host: HostApi, executors: ExecutorStatus[], report: TickReport, t: number, held: Set<string>): Promise<void> {
  for (const ex of executors) {
    const m = ex.mission;
    if (!m || m.kind !== "recheck") continue;
    try {
      const read = await tickets.getTicket({ id: m.ticket });
      const status = read.status;
      if (status !== "human-review" && status !== "pr-review") {
        await releaseRun(tickets, host, report, ex.name, m.ticket);
        ex.mission = null;
        held.delete(m.subtask);
        continue;
      }
      // Un ticket en pause (T-145) : son examen n'expire pas en « à replacer », rien n'en découle avant la reprise.
      if (read.parked !== undefined) continue;
      // Un exécuteur en pause (l'humain l'a mis de côté) ne rend rien parce qu'il ne tourne pas : ce n'est pas un
      // examen en retard, donc pas de « à replacer » par expiration. Le ticket attend sa reprise ; l'humain
      // peut aussi demander le replacement (`forge ticket <id> replace`).
      if (ex.session === "paused") {
        say(report, "notice", `${m.ticket}: its recheck waits: ${ex.name} is paused; resume it, or ask for the replacement (forge ticket ${m.ticket} replace)`);
        continue;
      }
      // Le délai court depuis le lancement (la note `running`), pas depuis l'échéance : un examen en file n'est pas en retard.
      const started = (await tickets.listComments({ ticket: m.ticket })).comments.filter((c) => c.author === VERDICT_AUTHOR && c.kind === "note" && [RECHECK_STARTED, RECHECK_RUNNING].includes(c.text.split("\n", 1)[0]!)).at(-1);
      if (started !== undefined && t - Date.parse(started.at) > RECHECK_MAX_MS) {
        await noteResult(tickets, m.ticket, ex.name, "none", "");
        await releaseRun(tickets, host, report, ex.name, m.ticket);
        ex.mission = null;
        // Libérée avant `watchStacks` : le replacement de ce tour ne la trouve plus tenue.
        held.delete(m.subtask);
      }
    } catch (e) {
      if (e instanceof HostError) { say(report, "host-error", `${m.ticket}: recheck on ${ex.name}: ${e.message}`); continue; }
      if (!local(e)) throw e;
      say(report, codeOf(e), `${m.ticket}: recheck on ${ex.name}: ${message(e)}`);
    }
  }
}

export const heldOf = (q: QaCandidate, kind: "qa" | "recheck" = "qa"): HeldMission => ({
  kind, ticket: q.ticket.id, subtask: q.top.id, repository: q.top.repository, branch: `agent/${q.top.id}`, base: q.base,
});

// Assigne la QA d'un ticket : aucun statut ne change dans la base. Un refus
// de l'hôte devient un problème. Renvoie vrai si assignée.
// Les fichiers de brief d'un ticket encore dans le dossier des briefs, par ses
// liens. Des liens illisibles sont un problème du ticket, pas une panne du tour.
export function briefsOf(store: string | null, ticket: string): string[] {
  if (store === null) return [];
  try {
    return readLinks(store, ticket).filter((l) => l.hash !== null).map((l) => l.path);
  } catch (e) {
    throw new ConnectorError(`${ticket}: brief links: ${message(e)}`);
  }
}

// T-148 : la pile telle que l'hôte la lit au départ d'une QA (la base de chaque branche et sa pointe), gardée dans une note : c'est
// contre elle que l'hôte compare après un correctif. Une lecture qui échoue n'écrit rien (la QA d'après est entière) ; une pile
// déjà notée, depuis le dernier verdict, n'est pas notée deux fois.
async function noteStackAtStart(tickets: Connector, q: QaCandidate, comments: Comment[], stack: { subtask: string; branch: string }[], states: StackState[] | null): Promise<void> {
  if (states === null) return;
  try {
    const text = stackNoteText(stack, states);
    if (text === null) return;
    const verdict = comments.findLastIndex((c) => c.author === VERDICT_AUTHOR && c.kind === "note" && VERDICT_LINE.test(c.text.split("\n", 1)[0] ?? ""));
    if (comments.slice(verdict + 1).some((c) => c.author === VERDICT_AUTHOR && c.kind === "note" && c.text === text)) return;
    await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text });
  } catch (e) {
    if (!(e instanceof HostError) && !local(e)) throw e;
  }
}

export async function launchQa(
  tickets: Connector, host: HostApi, to: string, q: QaCandidate, report: TickReport, store: string | null, failed: Failed, notebook?: Notebook,
): Promise<boolean> {
  let mission: MissionSpec;
  try {
    const comments = (await tickets.listComments({ ticket: q.ticket.id })).comments;
    // Le dernier compte rendu de chaque sous-tâche de la pile, correctifs compris (T-141).
    const files = missionFiles(
      await tickets.readMission({ ticket: q.ticket.id }),
      reportsFile(q.ticket.id, comments, await tickets.listSubtasks({ ticket: q.ticket.id }), [...q.subtasks, ...q.fixes].map((x) => x.id)),
    );
    const briefs = briefsOf(store, q.ticket.id);
    // Les questions du Pilote sont dans le fichier `answers` : seules celles des développeurs ici.
    // Sauf la réponse de forge à la question d'une sous-tâche annulée (sans objet) : pas une décision de l'humain ;
    // celle de l'humain (un changement de brief, par exemple) reste visible de la QA.
    const subtasks = await tickets.listSubtasks({ ticket: q.ticket.id });
    const cancelled = new Set(subtasks.filter((x) => x.status === "cancelled").map((x) => x.id));
    const answered = (await tickets.listRequests({ ticket: q.ticket.id })).filter((r) => r.answer !== null && fromDeveloper(r) && !(cancelled.has(r.subtask!) && answeredByForge(r)));
    // Les sous-tâches rendues sans objet, avec leur raison : la QA vérifie que le code tient ce qu'elles demandaient.
    const noObject = noObjectsOf(comments);
    const noCommit = noCommitsOf(comments);
    const ships = toShip(subtasks, mergedOf(comments));
    // T-155 : un ticket que l'humain a accepté plus tôt attend son dossier : la mission courte, sans verdict ni relecture de replacement.
    const accepted = awaitsDossier(q.ticket, comments) ? acceptancesOf(comments).findLast((a) => a.event === lastVerdict(comments)!.event) : undefined;
    // Ce que l'examen d'un ticket relu a relevé (T-56), cité : la QA le reçoit comme donnée.
    const finding = findingOf(comments);
    // T-118 : après un replacement d'un ticket dont la QA était réussie, la QA est à la mesure de ce qui a bougé ; à tout doute, entière.
    const scope = accepted !== undefined ? { kind: "full" as const, why: "" } : await scopeOf({
      comments, runs: await tickets.listRuns({ ticket: q.ticket.id }),
      stack: q.stack.map((b, i) => ({ subtask: q.subtasks[i]!.id, branch: b.branch })),
      compare: (branch, before) => host.compare(q.stack.find((b) => b.branch === branch)!, before),
    });
    // T-148 : après un correctif, la portée est le delta que l'hôte établit contre la pile que la QA d'avant a testée ; au doute, entière.
    const stack = q.stack.map((b, i) => ({ subtask: q.subtasks[i]!.id, branch: b.branch }));
    // La lecture de la pile sert deux fois : la base de chaque branche (le delta dit si la base a bougé) et la note du départ.
    let states: StackState[] | null = null;
    try { states = await host.stack(q.stack); } catch (e) { if (!(e instanceof HostError) && !local(e)) throw e; }
    const fix = accepted !== undefined ? { kind: "full" as const, why: "" } : await fixScopeOf({
      comments, runs: await tickets.listRuns({ ticket: q.ticket.id }), subtasks, stack, ...(states === null ? {} : { builtOn: states.map((s) => s.builtOn) }),
      compare: (branch, before) => host.compare(q.stack.find((b) => b.branch === branch)!, before),
    });
    // T-142 : ce que l'hôte a établi de la commande de CI, lu dans les notes du ticket.
    const ci = await ciQaSection(host, q, comments);
    // T-155 : le troisième refus de suite retient le ticket ; la QA qui a déjà deux refus derrière elle le sait (compte lu dans le ticket).
    const lastTry = koStreak(verdictsOf(comments)) >= KO_LIMIT - 1;
    await noteStackAtStart(tickets, q, comments, stack, states);
    if (accepted !== undefined) {
      const event = accepted.event;
      mission = {
        ...heldOf(q),
        instruction: dossierInstruction(q, { files, briefs, ships, stopped: stoppedOf(comments, event), accepted: { by: accepted.by, defects: defectsOfVerdict(comments, event) ?? accepted.defects } }),
        files, briefs, ships, dossierOnly: true as const,
      };
    } else if (fix.kind === "fix") {
      // T-148.2 : la portée dite dans le ticket (le relevé en lit les fichiers), et, comme après un replacement, le texte de pull request
      // des seules branches dont un commit a changé ; les autres gardent celui de la QA d'avant.
      const changed = fix.branches.filter((b) => b.comparison.changed.length > 0).map((b) => b.subtask);
      await writeScopeNote(tickets, q.ticket.id, comments, scopeNoteText(fix, changed));
      const lines = ships.filter((id) => changed.includes(id));
      mission = { ...heldOf(q), instruction: qaInstruction(q, { answered, files, briefs, noObject, noCommit, notebook: notebook?.list(q.ticket.id) ?? [], finding, ci, lastTry, delta: { since: fix.since, handed: handed(fix) } }), files, briefs, ships: lines, ...(lastTry ? { lastTry: true as const } : {}) };
    } else if (scope.kind === "replacement") {
      await writeScopeNote(tickets, q.ticket.id, comments, scopeNoteText({ kind: "replacement", changed: [] }, changedSubtasks(scope)));
      const changed = new Set(changedSubtasks(scope));
      const started = replacementOpen(comments) ? null : replacementStartedText(q.ticket.id, scope);
      if (started !== null) await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: started });
      const lines = ships.filter((id) => changed.has(id));
      mission = { ...heldOf(q), instruction: replacementQaInstruction(q, { handed: handed(scope), files, briefs, finding, ships: lines, ci }), files, briefs, ships: lines };
    } else {
      // Une QA de replacement partie plus tôt dont la liste ne peut plus s'établir : sa note ne doit pas faire lire à la QA entière un verdict qu'elle n'écrit pas.
      if (replacementOpen(comments)) await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: fullQaText(0, `The QA of the replacement cannot be told any more: ${scope.why}; the full QA runs.`, "") });
      await writeScopeNote(tickets, q.ticket.id, comments, scopeNoteText({ kind: "full" }, []));
      mission = { ...heldOf(q), instruction: qaInstruction(q, { answered, files, briefs, noObject, noCommit, notebook: notebook?.list(q.ticket.id) ?? [], finding, ci, lastTry, ...(fix.kind === "full" && { fullWhy: fix.why }) }), files, briefs, ships, ...(lastTry ? { lastTry: true as const } : {}) };
    }
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `${q.ticket.id}: qa: mission files: ${message(e)}`);
    return false;
  }
  let cleared: string[] = [];
  try {
    cleared = (await host.assign(to, mission))?.cleared ?? [];
  } catch (e) {
    if (e instanceof HostTimeout) failed.add(unansweredBy(to));
    if (e instanceof HostError && isReadRefusal(e.message)) failed.readRefusal(to); // voir l'assign d'une sous-tâche
    else if (e instanceof HostError && isPrepareFailure(e.message)) failed.fault(to, e.message);
    else say(report, refusalCode(e), `${q.ticket.id}: assign its QA to ${to}: ${describe(e)}`);
    return false;
  }
  failed.succeeded(to);
  await openRunOf(tickets, report, q.ticket.id, mission.subtask, to, "qa");
  return true;
}

// Assigne l'examen d'un ticket relu : lecture seule, aucune fiche de branche, rien de copié dans le miroir.
// Aucun passage (run) n'est ouvert : un examen ne prouve aucune vérification. Un refus de l'hôte devient un problème.
export async function launchRecheck(tickets: Connector, host: HostApi, to: string, e: DueExam, report: TickReport, failed: Failed): Promise<boolean> {
  const { q } = e;
  let mission: MissionSpec;
  try {
    const files = missionFiles(await tickets.readMission({ ticket: q.ticket.id }));
    mission = { ...heldOf(q, "recheck"), instruction: recheckInstruction(q, { base: q.stack[0]!.base, since: e.exam.since, tip: e.exam.tip, files }), files, briefs: [] };
  } catch (err) {
    if (!local(err)) throw err;
    say(report, codeOf(err), `${q.ticket.id}: recheck: mission files: ${message(err)}`);
    return false;
  }
  try {
    await host.assign(to, mission);
  } catch (err) {
    if (err instanceof HostTimeout) failed.add(unansweredBy(to));
    if (err instanceof HostError && isPrepareFailure(err.message)) failed.fault(to, err.message);
    else say(report, refusalCode(err), `${q.ticket.id}: assign its recheck to ${to}: ${describe(err)}`);
    return false;
  }
  failed.succeeded(to);
  // Le lancement, pour le délai de l'examen ; une note qui ne s'écrit pas retarde seulement le délai.
  try {
    await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: `${RECHECK_RUNNING}\nBy: ${to}\n` });
  } catch (err) {
    if (!local(err)) throw err;
    say(report, codeOf(err), `${q.ticket.id}: recheck: running note: ${message(err)}`);
  }
  return true;
}
