import type {
  Connector,
} from "../tickets/connector.ts";
import { wasRedone } from "./plan-apply.ts";
import { isResearchQuestion } from "../../../../shared/src/ticket/research-questions.ts";
import { ciSettingOf } from "./ci-mission.ts";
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
import { isExitCheckFailure } from "../../../../shared/src/container-api/aside.ts";
import { isNotReadyRefusal } from "../../../../shared/src/container-api/rebuild.ts";
import {
  type Arrived,
  type ExecutorStatus,
  type HeldMission,
  type MissionSpec,
} from "../../../../shared/src/container-api/missions.ts";
import {
  isBriefChange,
} from "./brief-change.ts";
import {
  noteLost,
} from "./lost.ts";
import {
  LOSSES_ALLOWED,
  priorLosses,
} from "./loss-rule.ts";
import {
  branchOf,
  missionBase,
  RuleError,
} from "./rule.ts";
import type {
  Candidate,
} from "./rule.ts";
import {
  devInstruction,
  missionFiles,
  type Moved,
  rebaseInstruction,
} from "./instruction.ts";
import {
  answeredByForge,
} from "../../../../shared/src/ticket/waiting.ts";
import {
  interimStopOf,
} from "../../../../shared/src/ticket/review.ts";
import {
  earlierIds,
  reportsFile,
} from "./reports-file.ts";
import {
  briefsOf,
} from "./exams.ts";
import {
  rereadOf,
} from "./reread.ts";
import {
  cancelledOrTargetCancelled,
  codeOf,
  describe,
  Failed,
  keep,
  local,
  message,
  noteClearedLocks,
  openRunOf,
  type Picture,
  refusalCode,
  releaseRun,
  say,
  type TickReport,
  unansweredBy,
} from "./tick.ts";

// Une mission dont la session est perdue : relancée sur le même exécuteur en
// reprise. L'hôte accepte l'assign de la sous-tâche que l'exécuteur tient : elle
// n'est libérée d'abord que si la reprise change de forme (un rebase demandé
// entre-temps, une autre base) ; refusée, la mission reste tenue et le tour
// suivant la retrouve (#190, point 5). Si sa sous-tâche n'est plus à faire,
// seulement libérée. Une mission déjà perdue une fois (le compte est celui du
// ticket, loss-rule.ts) n'est plus reprise : libérée, sa panne notée, elle est
// mise de côté par `holdLostTwice`.
export async function recover(
  tickets: Connector,
  host: HostApi,
  ex: ExecutorStatus,
  held: HeldMission,
  picture: Picture[],
  unreadable: Set<string>,
  failed: Failed,
  report: TickReport,
  store: string | null,
  afterError = false,
): Promise<boolean> {
  // Ticket illisible : déjà signalé, on ne touche à rien.
  if (unreadable.has(held.ticket)) return false;
  const entry = picture.find((p) => p.ticket.id === held.ticket);
  if (held.kind === "recheck") {
    // Une mission `recheck` d'avant T-154 : plus de verdict, libérée ; le ticket repart par la mission unique (`releaseRechecks`).
    await releaseRun(tickets, host, report, ex.name, held.ticket);
    ex.mission = null;
    return false;
  }
  if (held.kind === "qa") {
    // Une QA perdue est libérée ; tant que son ticket est en `qa`, l'étape de
    // la QA, plus bas dans le tour, la relance en QA, après le contrôle de la
    // pile (jamais une QA sur une pile périmée).
    await releaseRun(tickets, host, report, ex.name, held.ticket);
    ex.mission = null;
    // Une QA qui n'est plus à faire n'est pas une panne : elle ne compte pas contre la QA d'après.
    if (entry?.ticket.status === "qa") await noteLost(tickets, report, held.ticket, "qa", "session-lost", ex.name);
    else say(report, "notice", `${held.ticket}: its QA is no longer to do, ${ex.name} released`);
    return false;
  }
  const s = entry?.subtasks.find((x) => x.id === held.subtask);
  if (!entry || !s || s.status === "done") {
    await releaseRun(tickets, host, report, ex.name, held.ticket);
    ex.mission = null;
    say(report, "notice", `${held.ticket}: ${held.subtask} is no longer to do, ${ex.name} released`);
    return false;
  }
  if (cancelledOrTargetCancelled(s, entry.subtasks)) {
    // Annulée par l'humain (ou sa cible) : la session perdue n'est jamais relancée, la sous-tâche garde son statut.
    try {
      await releaseRun(tickets, host, report, ex.name, held.ticket);
    } catch (e) {
      // Une libération qui échoue : l'exécuteur reste tenu, le tour suivant la retente (jamais une reprise).
      if (!(e instanceof HostError)) throw e;
      say(report, "host-error", `${held.ticket}: ${held.subtask} is cancelled, ${ex.name} not released: ${message(e)}`);
      return false;
    }
    ex.mission = null;
    say(report, "notice", `${held.ticket}: ${held.subtask} is cancelled, ${ex.name} released, not resumed`);
    return false;
  }
  let base: string;
  let branch: string;
  try {
    base = missionBase(entry.ticket, entry.subtasks, s, entry.merged, entry.from);
    branch = branchOf(entry.subtasks, s, entry.merged);
  } catch (e) {
    if (!(e instanceof RuleError)) throw e;
    say(report, "ticket-invalid", `${held.ticket}: ${e.message}`);
    return false;
  }
  // Une relance après une erreur passagère ne compte pas (ErrorRun la borne) ; une session qui quitte est une panne.
  if (!afterError) {
    const prior = await priorLosses(tickets, report, held.ticket, s.id);
    if (prior === null) return false;
    if (prior >= LOSSES_ALLOWED) {
      // La deuxième panne : l'exécuteur est libéré, la panne est notée, rien n'est relancé.
      try {
        await releaseRun(tickets, host, report, ex.name, held.ticket);
      } catch (e) {
        if (!(e instanceof HostError)) throw e;
        say(report, "host-error", `${held.ticket}: ${s.id} on ${ex.name}: lost a second time, not released: ${message(e)}`);
        return false;
      }
      ex.mission = null;
      await noteLost(tickets, report, held.ticket, s.id, "session-lost", ex.name);
      return false;
    }
  }
  const kind = held.kind === "rebase" || s.reason === "rebase" ? "rebase" : "dev";
  const same = held.kind === kind && held.repository === s.repository && held.base === base && held.branch === branch;
  if (!same) {
    await releaseRun(tickets, host, report, ex.name, held.ticket);
    ex.mission = null;
  }
  // Une reprise ne compte que si elle a lieu : un refus de l'hôte reste un
  // refus (mission-refused), jamais un plantage de l'agent. Refusée avant le
  // lancement, la mission reste tenue et sa sous-tâche `in-dev` ; une session
  // qui ne démarre pas fait retirer la clé par l'hôte : l'exécuteur ne tient
  // plus rien, et le tour suivant remet la sous-tâche `ready`.
  if (await launch(tickets, host, ex.name, { ticket: entry.ticket, subtask: s, base, kind, branch }, afterError ? "error" : true, failed, report, store, same)) {
    if (!afterError) await noteLost(tickets, report, held.ticket, s.id, "session-lost", ex.name);
    ex.mission = { ...held, kind, base, branch };
    report.recovered.push(s.id);
    return true;
  }
  return false;
}

// Met la sous-tâche `in-dev` puis l'assigne ; si l'hôte refuse, elle revient
// à `ready` et le refus devient un problème. Renvoie vrai si assignée.
// `stillHeld` : une reprise sur l'exécuteur qui la tient encore ; refusée, elle
// reste `in-dev` ici. S'il la tient toujours, elle reste à lui ; si l'hôte a
// retiré sa clé (une session qui ne démarre pas), le tour suivant la remet
// `ready`.
export async function launch(
  tickets: Connector,
  host: HostApi,
  to: string,
  c: Candidate,
  resumed: boolean | "error",
  failed: Failed,
  report: TickReport,
  store: string | null,
  stillHeld = false,
): Promise<boolean> {
  const s = c.subtask;
  let mission: MissionSpec;
  try {
    // Les fichiers de mission et les réponses déjà données, lus à chaque lancement.
    // Les comptes rendus d'avant du ticket (T-141) : ceux de CE ticket seulement, lus avec ses commentaires.
    const { comments } = await tickets.listComments({ ticket: c.ticket.id });
    const ticketSubtasks = await tickets.listSubtasks({ ticket: c.ticket.id });
    const files = missionFiles(
      await tickets.readMission({ ticket: c.ticket.id }),
      reportsFile(c.ticket.id, comments, ticketSubtasks, earlierIds(ticketSubtasks, s, c.kind === "rebase" ? "rebase" : "dev", comments)),
    );
    const briefs = briefsOf(store, c.ticket.id);
    const all = await tickets.listRequests({ ticket: c.ticket.id });
    const requests = all.filter((r) => r.subtask === s.id);
    // La décision de l'humain sur un changement de brief que portait une sous-tâche annulée reste valable
    // pour celles qui suivent : elle les atteint aussi (T-55).
    const gone = new Set((await tickets.listSubtasks({ ticket: c.ticket.id })).filter((x) => x.status === "cancelled").map((x) => x.id));
    const inherited = all.filter((r) => r.subtask !== s.id && gone.has(r.subtask ?? "") && isBriefChange(r) && r.answer !== null && !answeredByForge(r));
    // T-144 : la réponse à une question qu'une recherche a rendue avec `done` va à toutes les missions suivantes du ticket.
    const researched = all.filter((r) => r.subtask !== null && r.subtask !== s.id && isResearchQuestion(r) && r.answer !== null);
    const answered = [...inherited, ...researched, ...requests.filter((r) => r.answer !== null)];
    // Une sous-tâche qui a déjà une demande a été rendue en cours (ask) : sa
    // branche porte le travail d'avant, la mission dev reprend. Un rebase
    // arrêté par une question a été abandonné : il repart de zéro.
    // Une demande de brief changé n'a rendu aucun travail : elle ne fait pas une reprise.
    if (requests.some((r) => !isBriefChange(r)) && c.kind === "dev") resumed = resumed || true;
    let instruction: string;
    if (c.kind === "rebase") {
      // Le commit sur lequel la branche était posée, que l'hôte a retenu.
      let builtOn: string | null;
      try {
        const [state] = await host.stack([{ repository: s.repository, branch: c.branch, base: c.base }]);
        builtOn = state?.builtOn ?? null;
      } catch (e) {
        if (!(e instanceof HostError)) throw e;
        say(report, "host-error", `${c.ticket.id}: ${s.id}: stack: ${e.message}`);
        return false;
      }
      // Ce qui a bougé sous la branche, pour la mission : la base qui a touché des fichiers de la pile (la note de l'orchestrateur le
      // dit), ou un conflit de lignes. Les fichiers viennent de l'hôte, en lecture seule ; une panne de l'hôte les laisse de côté.
      const reread = rereadOf(comments, s.id);
      const since = reread?.since ?? builtOn;
      let arrived: Arrived | null = null;
      if (since !== null) {
        try {
          arrived = await host.arrived(s.repository, reread?.base ?? c.base, c.branch, since);
        } catch (e) {
          if (!(e instanceof HostError)) throw e;
        }
      }
      const moved: Moved = { case: reread === null ? "conflict" : "files", since: arrived?.advanced ? since : null, tip: arrived?.advanced ? arrived.tip : null, commits: arrived?.advanced ? arrived.commits : null, shared: arrived?.advanced ? arrived.shared : [], sharedCount: arrived?.advanced ? arrived.sharedCount : 0 };
      instruction = rebaseInstruction(c, builtOn, resumed, answered, briefs, files, await ciSettingOf(host, s.repository), moved);
    } else {
      // Le compte rendu d'étape d'une mission que forge a arrêtée (T-132) : la branche porte déjà son travail.
      const stop = interimStopOf(comments, s.id);
      if (stop !== null) resumed = resumed || true;
      // Une sous-tâche refaite par une version du plan approuvée (T-146) : sa branche porte le travail d'avant.
      const redo = wasRedone(comments, s.id);
      if (redo) resumed = resumed || true;
      instruction = devInstruction(c, resumed, { answered, files, briefs, interim: stop?.text ?? null, lost: stop?.lost ?? null, redo, ci: await ciSettingOf(host, s.repository) });
    }
    mission = {
      kind: c.kind,
      ticket: c.ticket.id,
      subtask: s.id,
      repository: s.repository,
      branch: c.branch,
      base: c.base,
      instruction,
      files,
      briefs,
    };
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `${c.ticket.id}: ${s.id}: mission files: ${message(e)}`);
    return false;
  }
  try {
    if (s.status !== "in-dev") {
      await tickets.setSubtaskStatus({ id: s.id, status: "in-dev", ...keep(s) });
      s.status = "in-dev";
    }
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `${c.ticket.id}: ${s.id} to in-dev: ${message(e)}`);
    return false;
  }
  let cleared: string[] = [];
  try {
    cleared = (await host.assign(to, mission))?.cleared ?? [];
  } catch (e) {
    // Un contrôle de sortie échoué ne refuse pas la sous-tâche (elle n'est pas en cause) : elle reste à donner, à un autre exécuteur.
    // T-184 : pas plus d'un refus de la sous-tâche quand l'exécuteur n'est pas prêt (à refaire, en reconstruction) : elle va à un autre.
    const notReady = e instanceof HostError && isNotReadyRefusal(e.code);
    if (!(e instanceof HostError && isExitCheckFailure(e.message)) && !notReady) failed.add(s.id);
    if (e instanceof HostTimeout) failed.add(unansweredBy(to));
    if (e instanceof HostError && isReadRefusal(e.message)) failed.readRefusal(to); // sans doute une lecture de forge : comme un échec de préparation sans le compte, la mission va au suivant
    else if (e instanceof HostError && isPrepareFailure(e.message)) failed.fault(to, e.message);
    // T-183 : l'exécuteur ne sort plus : la perte est la sienne (comptée à l'appel de l'hôte), la sous-tâche n'a pas démarré et va à un autre.
    else if (e instanceof HostError && isExitCheckFailure(e.message)) failed.exited.add(to);
    else if (notReady) failed.notReady.add(to);
    else say(report, refusalCode(e), `${c.ticket.id}: assign ${s.id} to ${to}: ${describe(e)}`);
    if (stillHeld) return false;
    try {
      await tickets.setSubtaskStatus({ id: s.id, status: "ready", ...keep(s) });
      s.status = "ready";
    } catch (e2) {
      if (!local(e2)) throw e2;
      say(report, codeOf(e2), `${c.ticket.id}: ${s.id} back to ready: ${message(e2)}`);
    }
    return false;
  }
  failed.succeeded(to);
  await noteClearedLocks(tickets, report, c.ticket.id, s.id, to, cleared);
  await openRunOf(tickets, report, c.ticket.id, s.id, to, c.kind);
  return true;
}
