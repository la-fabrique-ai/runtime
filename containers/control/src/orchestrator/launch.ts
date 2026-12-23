import type {
  Connector,
} from "../tickets/connector.ts";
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
} from "../../../../shared/src/container-api/missions.ts";
import {
  isBriefChange,
} from "./brief-change.ts";
import {
  noteLost,
} from "./lost.ts";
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
  rebaseInstruction,
} from "./instruction.ts";
import {
  answeredByForge,
} from "../../../../shared/src/ticket/waiting.ts";
import {
  interimOf,
} from "../../../../shared/src/ticket/review.ts";
import {
  briefsOf,
  noteResult,
} from "./exams.ts";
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

// Un agent qui plante (#190, point 12) : une sous-tâche dont la session est
// perdue est reprise au plus MAX_RESTARTS fois de suite ; à la suivante, elle
// reste tenue sans reprise, et un problème `agent-crashing` le dit à chaque
// tour. `restarts` compte, d'un tour à l'autre, les reprises de chaque
// sous-tâche tant qu'un exécuteur la tient ; « Retry what is stuck » remet le compte à
// zéro. En mémoire, comme `refusals` : un redémarrage l'oublie.
export const MAX_RESTARTS = 3;

// Une mission dont la session est perdue : relancée sur le même exécuteur en
// reprise. L'hôte accepte l'assign de la sous-tâche que l'exécuteur tient : elle
// n'est libérée d'abord que si la reprise change de forme (un rebase demandé
// entre-temps, une autre base) ; refusée, la mission reste tenue et le tour
// suivant la retrouve (#190, point 5). Si sa sous-tâche n'est plus à faire,
// seulement libérée. Au-delà de MAX_RESTARTS reprises de suite, plus rien.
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
  restarts: Map<string, number>,
  afterError = false,
): Promise<boolean> {
  // Ticket illisible : déjà signalé, on ne touche à rien.
  if (unreadable.has(held.ticket)) return false;
  const entry = picture.find((p) => p.ticket.id === held.ticket);
  if (held.kind === "recheck") {
    // Un examen perdu n'a rendu aucun verdict : « à replacer » (T-56).
    await noteResult(tickets, held.ticket, ex.name, "none", "");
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
    await noteLost(tickets, report, held.ticket, "qa", "session-lost", ex.name);
    if (entry?.ticket.status !== "qa") say(report, "notice", `${held.ticket}: its QA is no longer to do, ${ex.name} released`);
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
  const count = restarts.get(s.id) ?? 0;
  // Une relance après une erreur a sa borne (ErrorRun), pas celle des sessions qui quittent.
  if (!afterError && count >= MAX_RESTARTS) {
    report.problems.push({
      ticket: held.ticket, subtask: s.id, code: "agent-crashing", retryAt: null,
      text: `${held.ticket}: ${s.id} on ${ex.name}: the agent's session ended ${count + 1} times in a row, forge no longer restarts it: read its screen with hc read ${ex.name}/agent, then open ${held.ticket} in forge and choose Retry what is stuck`,
    });
    return false;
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
    if (!afterError) {
      restarts.set(s.id, count + 1);
      await noteLost(tickets, report, held.ticket, s.id, "session-lost", ex.name);
    }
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
    const files = missionFiles(await tickets.readMission({ ticket: c.ticket.id }));
    const briefs = briefsOf(store, c.ticket.id);
    const all = await tickets.listRequests({ ticket: c.ticket.id });
    const requests = all.filter((r) => r.subtask === s.id);
    // La décision de l'humain sur un changement de brief que portait une sous-tâche annulée reste valable
    // pour celles qui suivent : elle les atteint aussi (T-55).
    const gone = new Set((await tickets.listSubtasks({ ticket: c.ticket.id })).filter((x) => x.status === "cancelled").map((x) => x.id));
    const inherited = all.filter((r) => r.subtask !== s.id && gone.has(r.subtask ?? "") && isBriefChange(r) && r.answer !== null && !answeredByForge(r));
    const answered = [...inherited, ...requests.filter((r) => r.answer !== null)];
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
      instruction = rebaseInstruction(c, builtOn, resumed, answered, briefs);
    } else {
      // Le compte rendu d'étape d'une mission que forge a arrêtée (T-132) : la branche porte déjà son travail.
      const interim = interimOf((await tickets.listComments({ ticket: c.ticket.id })).comments, s.id);
      if (interim !== null) resumed = resumed || true;
      instruction = devInstruction(c, resumed, { answered, files, briefs, interim });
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
    failed.add(s.id);
    if (e instanceof HostTimeout) failed.add(unansweredBy(to));
    if (e instanceof HostError && isReadRefusal(e.message)) failed.readRefusal(to); // sans doute une lecture de forge : comme un échec de préparation sans le compte, la mission va au suivant
    else if (e instanceof HostError && isPrepareFailure(e.message)) failed.fault(to, e.message);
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
