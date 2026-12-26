import type {
  Connector,
} from "../tickets/connector.ts";
import { ciQaSection } from "./ci-mission.ts";
import { isNotReadyRefusal } from "../../../../shared/src/container-api/rebuild.ts";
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
import { resolutionOf, resolutionsOf } from "../../../../shared/src/ticket/resolution.ts";
import { noCommitsOf } from "../../../../shared/src/ticket/no-commit.ts";
import { acceptancesOf, awaitsDossier, defectsOfVerdict, stoppedOf } from "../../../../shared/src/ticket/accept.ts";
import { lastVerdict } from "../../../../shared/src/ticket/verdicts.ts";
import {
  noObjectsOf,
  toShip,
} from "../../../../shared/src/ticket/review.ts";
import {
  pendingReviews,
} from "../../../../shared/src/ticket/deposit.ts";
import {
  stackedOn,
} from "./waits.ts";
import {
  findingOf,
  reachedText,
  unreachedAt,
  unreachedText,
  verifiedPoint,
  verifiedText,
} from "./advance.ts";
import {
  answeredByForge,
  fromDeveloper,
} from "../../../../shared/src/ticket/waiting.ts";
import {
  replaceFrom,
  sendReread,
} from "./stacks.ts";
import {
  backToQaText,
} from "./reread.ts";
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
export async function watchStacks(tickets: Connector, host: HostApi, report: TickReport, touched: Set<string>, held: Set<string>, settled: Set<string>, t: number): Promise<void> {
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
        if (!(q.stack[0]?.fromTicket === true && !(await waitedPassedQa(tickets, q.ticket)))) await judgeAdvance(tickets, host, q, states[0], report, { touched, held, settled, t });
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
// - des fichiers en commun (cas 2, T-154) : le ticket repasse en QA, la pile est replacée par le programme, puis la
//   sous-tâche du haut va à un agent, par la même mission que pour un conflit de lignes (`sendReread`). La mission
//   `recheck` n'existe plus ;
// - une base réécrite, un hôte qui ne sait pas répondre : le chemin d'avant, rien de plus.
// Le conflit de texte (cas 3) n'arrive jamais ici : `staleIndex` l'a déjà envoyé au replacement.
// Le code du ticket n'a pas changé ici.
type Judging = { touched: Set<string>; held: Set<string>; settled: Set<string>; t: number };

async function judgeAdvance(
  tickets: Connector, host: HostApi, q: QaCandidate, first: { behind: boolean; current: boolean; builtOn: string | null } | undefined, report: TickReport, j: Judging,
): Promise<void> {
  if (first === undefined || !first.behind || !first.current || first.builtOn === null) return;
  const base = q.stack[0]!;
  const builtOn = first.builtOn;
  try {
    const { comments } = await tickets.listComments({ ticket: q.ticket.id });
    const since = verifiedPoint(comments, base.base, builtOn);
    const a = await host.arrived(base.repository, base.base, `agent/${q.top.id}`, since);
    // Une réponse de l'hôte, même sans avance, termine le silence noté : une erreur plus tard repart de zéro.
    if (unreachedAt(comments, base.base, builtOn) !== null) {
      await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: reachedText(q.ticket.id, base.base) });
    }
    if (!a.advanced || a.tip === since) return;
    if (a.sharedCount > 0) {
      // La note d'abord (elle porte ce que la mission relira), le statut ensuite, puis le replacement : un tour rejoué
      // retrouve la note et ne la double pas ; `sendReread` envoie l'agent quand la pile est replacée.
      j.touched.add(q.ticket.id);
      const text = backToQaText(q.ticket.id, { since, tip: a.tip, base: base.base });
      if (comments.at(-1)?.text !== text) await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: q.top.id, text });
      await tickets.setTicketStatus({ id: q.ticket.id, status: "qa" });
      q.ticket.status = "qa";
      if ((await replaceFrom(tickets, host, q, 0, report, j.held, j.settled)) === "all") await sendReread(tickets, q, report);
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
// silence qui dure plus de UNREACHED_MAX_MS repasse le ticket par le replacement, le chemin d'aujourd'hui.
export const UNREACHED_MAX_MS = 20 * 60_000;
async function unreached(tickets: Connector, host: HostApi, q: QaCandidate, builtOn: string, report: TickReport, j: Judging): Promise<void> {
  const base = q.stack[0]!;
  try {
    const comments = (await tickets.listComments({ ticket: q.ticket.id })).comments;
    const since = unreachedAt(comments, base.base, builtOn);
    if (since === null) {
      await tickets.addComment({ ticket: q.ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: unreachedText(q.ticket.id, base.base, verifiedPoint(comments, base.base, builtOn), builtOn) });
      return;
    }
    if (j.t - since <= UNREACHED_MAX_MS) return;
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

// T-154, migration : une mission `recheck` tenue à la mise à jour (le genre n'est plus écrit, mais l'hôte peut encore en tenir une)
// est libérée, sans verdict ni note. Elle ne portait aucun commit : rien ne se perd. Ses notes `[forge recheck] started` / `running`
// restent dans le ticket, lues comme sans effet ; le ticket, toujours en revue avec une base qui a touché ses fichiers, repart par la
// mission unique au même tour (`watchStacks` passe après). Un exécuteur en pause garde sa mission : l'humain la reprend ou la libère.
export async function releaseRechecks(tickets: Connector, host: HostApi, executors: ExecutorStatus[], report: TickReport, held: Set<string>): Promise<void> {
  for (const ex of executors) {
    const m = ex.mission;
    if (!m || m.kind !== "recheck" || ex.session === "paused") continue;
    try {
      await releaseRun(tickets, host, report, ex.name, m.ticket);
      ex.mission = null;
      held.delete(m.subtask);
      say(report, "notice", `${m.ticket}: the recheck mission no longer exists: ${ex.name} released, the stack goes to the replacement mission if the base touched its files`);
    } catch (e) {
      if (e instanceof HostError) { say(report, "host-error", `${m.ticket}: recheck on ${ex.name}: ${e.message}`); continue; }
      if (!local(e)) throw e;
      say(report, codeOf(e), `${m.ticket}: recheck on ${ex.name}: ${message(e)}`);
    }
  }
}

export const heldOf = (q: QaCandidate): HeldMission => ({
  kind: "qa", ticket: q.ticket.id, subtask: q.top.id, repository: q.top.repository, branch: `agent/${q.top.id}`, base: q.base,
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
    // T-154 : celui de chaque sous-tâche de résolution aussi, annulée comprise (un replacement sans commit par-dessus), après les autres.
    const allSubtasks = await tickets.listSubtasks({ ticket: q.ticket.id });
    const resolutions = resolutionsOf(allSubtasks);
    const files = missionFiles(
      await tickets.readMission({ ticket: q.ticket.id }),
      reportsFile(q.ticket.id, comments, allSubtasks, [...q.subtasks, ...q.fixes, ...resolutions].map((x) => x.id)),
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
      resolutions: resolutions.map((r) => ({ subtask: r.id, replaced: resolutionOf(r)!.replaced, branch: r.status === "cancelled" ? null : `agent/${r.id}` })),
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
      // T-154 : la pull request d'une sous-tâche de résolution qui porte des commits est neuve : son texte est à écrire.
      const lines = ships.filter((id) => changed.has(id) || (scope.resolutions ?? []).some((r) => r.subtask === id && r.branch !== null));
      mission = { ...heldOf(q), instruction: replacementQaInstruction(q, { handed: handed(scope), files, briefs, finding, ships: lines, ci, resolutions: scope.resolutions ?? [] }), files, briefs, ships: lines };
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
    else if (e instanceof HostError && isNotReadyRefusal(e.code)) failed.notReady.add(to); // T-184 : l'exécuteur n'est pas prêt, la QA va au suivant, sans problème
    else say(report, refusalCode(e), `${q.ticket.id}: assign its QA to ${to}: ${describe(e)}`);
    return false;
  }
  failed.succeeded(to);
  await openRunOf(tickets, report, q.ticket.id, mission.subtask, to, "qa");
  return true;
}
