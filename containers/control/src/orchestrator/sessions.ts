import type {
  Connector,
} from "../tickets/connector.ts";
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
  type ExecutorStatus,
} from "../../../../shared/src/container-api/missions.ts";
import {
  REPORT_AUTHOR,
} from "../../../../shared/src/ticket/review.ts";
import {
  recover,
} from "./launch.ts";
import {
  noteLost,
} from "./lost.ts";
import {
  LOSSES_ALLOWED,
  priorLosses,
} from "./loss-rule.ts";
import type { LostKind } from "../../../../shared/src/ticket/lost.ts";
import { setLossAside } from "./executor-lost.ts";
import {
  codeOf,
  Failed,
  local,
  message,
  type Picture,
  releaseRun,
  say,
  type TickReport,
} from "./tick.ts";

// Une mission tenue dont la session n'annonce aucun état (`unknown`) depuis ce
// délai est signalée : rien ne la reprend (une panne passagère ne doit pas
// tuer un agent qui travaille), mais l'humain doit l'apprendre. `silent` garde,
// d'un tour à l'autre, depuis quand chaque mission est muette.
export const SILENT_SESSION_MS = 2 * 60_000;

// Une session `working` sur la même sous-tâche depuis ce délai est figée (T-138) : l'état de l'hôte ne donne
// aucun signe d'avancement (ni écran, ni commit), donc seule la durée compte, et rien n'est lu de l'écran. Plus
// long que la vérification la plus longue connue (`vm-test.sh`, ~45 min en VM), et le double de ce qui fait
// d'une session qui ne consomme rien une panne (IDLE_SESSION_MS + IDLE_RELEASE_AFTER_MS) : l'arrêt garde le
// travail commité, mais ce seuil reste celui d'une session qu'aucune commande légitime n'explique. Elle est
// arrêtée par l'opération d'arrêt puis relancée, une fois (stalled.ts). `working` garde, d'un tour à l'autre,
// depuis quand chaque mission travaille ; en mémoire : un redémarrage de l'orchestrateur repart de zéro (l'arrêt
// vient alors plus tard, jamais plus tôt).
export const STALLED_SESSION_MS = 90 * 60_000;


// Un tour fini sans rendre la mission (T-48) : la session est `done` (ou `idle`), la mission
// encore tenue, aucune demande n'attend l'humain. Après UNRETURNED_GRACE_MS, forge tape une ligne
// qu'il écrit (une fois par mission) ; si la session a de nouveau fini et que UNRETURNED_AFTER_MS
// ont passé sans évènement, la mission est libérée, sa panne notée sur le ticket et sa sous-tâche
// redonnée, une fois. À la seconde panne (le compte est celui du ticket, loss-rule.ts), elle est
// libérée et mise de côté (`mission-lost-twice`, par `holdLostTwice`), que seul « Retry what is
// stuck » lève : jamais de relance sans fin, jamais une mission tenue sans fin.
export const UNRETURNED_GRACE_MS = 2 * 60_000;
export const UNRETURNED_AFTER_MS = 10 * 60_000;
// Par sous-tâche : depuis quand la session est finie (null : elle ne l'est pas), si la ligne a été
// tapée à la mission en cours (l'instant), et les retraits ratés de suite ; `lastOn` et `lastKind` : l'exécuteur et
// le genre du dernier retrait raté, si l'hôte l'a appliqué trop tard. En mémoire : un redémarrage l'oublie ;
// le compte des pannes, lui, est celui du ticket.
export type Unreturned = { since: number | null; nudgedAt: number | null; failures: number; lastOn: string | null; lastKind: LostKind };
// Les retraits d'une mission silencieuse qui échouent de suite (refusés par l'hôte, ou sans réponse dans
// son délai) avant que forge cesse de les retenter et le dise (T-55) : `release publish` copie les commits.
export const MAX_RELEASE_FAILURES = 3;

// Une session arrêtée sur une erreur de l'agent (T-78) : état `error` de hc (structuré, jamais un texte
// de l'écran ; la cause n'est pas lue, c'est la borne qui rend la relance sûre). Une mission de
// développement ou de replacement est relancée sur le même exécuteur, par la reprise de `recover`, avec
// une ligne qui dit la reprise après une erreur : au plus MAX_ERROR_RETRIES fois, la n-ième après
// ERROR_RETRY_DELAYS_MS[n-1] d'erreur (espacées et croissantes : jamais une relance qui aggrave une
// surcharge) ; ces relances ne comptent pas comme des pannes. Une erreur de plus, ou une QA (aucun travail
// à reprendre : `launch` ne lance que du développement et du replacement, la QA repart entière par l'étape
// de son ticket) après le premier délai, libère la mission : c'est une panne (genre `error`). Jamais pour un exécuteur en pause (sa session est `paused`).
// En mémoire : un redémarrage de l'orchestrateur l'oublie ; le compte vit tant que
// l'exécuteur tient la mission.
export const ERROR_RETRY_DELAYS_MS: readonly number[] = [2 * 60_000, 5 * 60_000, 10 * 60_000];
export const MAX_ERROR_RETRIES = ERROR_RETRY_DELAYS_MS.length;
export type ErrorRun = { since: number | null; retries: number };

// Une session `working` qui ne consomme rien (T-109) : le total de jetons (verbe `usage`) n'a pas bougé
// depuis IDLE_SESSION_MS. X = 3 × 10 minutes, le plafond d'une commande au premier plan, et un tiers de
// STALLED_SESSION_MS : la consommation ne bouge pas non plus pendant qu'un outil tourne. forge tape alors
// une ligne fixe à l'agent (une fois par épisode) ; si le total n'a toujours pas bougé IDLE_RELEASE_AFTER_MS
// après (N : le temps d'arrêter une commande d'arrière-plan et de finir un tour), la mission est libérée par
// le chemin d'erreur de T-78 (travail commité publié, reprise « mission resumes », une fois ; la seconde,
// mise de côté). Le total est lu au plus toutes les IDLE_SAMPLE_MS par exécuteur (un `exec` chaque fois).
// Un épisode finit dès que le total bouge. En mémoire, comme `working` : un redémarrage l'oublie.
export const IDLE_SESSION_MS = 30 * 60_000;
export const IDLE_RELEASE_AFTER_MS = 15 * 60_000;
export const IDLE_SAMPLE_MS = 5 * 60_000;
export type IdleRun = { since: number; total: number | null; sampledAt: number | null; movedAt: number; warnedAt: number | null; out: boolean };

// Les missions tenues dont l'agent n'avance plus sans l'humain, et que rien ne
// reprend : une session `blocked` (l'agent attend à son écran), signalée à
// chaque tour ; une session `unknown` depuis SILENT_SESSION_MS. Signaler ne
// change rien à la mission.
export function watchSessions(
  executors: ExecutorStatus[], silent: Map<string, number>, working: Map<string, number>, t: number, report: TickReport,
): void {
  const seen = new Set<string>();
  const busy = new Set<string>();
  for (const ex of executors) {
    const m = ex.mission;
    // En pause : voulu par l'humain, rien à signaler ; sa mission attend sa reprise.
    if (ex.session === "paused") continue;
    // Libre mais `unknown` : il ne reçoit aucune mission, l'humain doit le savoir.
    // T-184 : un exécuteur en reconstruction se lit `unknown` à dessein (aucune mission) : l'hôte le dit déjà, rien à signaler ici.
    if (!m && ex.session === "unknown" && ex.redo === undefined) {
      say(report, "executor-down", `${ex.name}: free but its state is unknown (container stopped, hc unreachable, ` +
        "or a clone with uncommitted changes): it gets no mission; see forge team status");
    }
    if (!m) continue;
    const where = `${m.ticket}: ${m.subtask} on ${ex.name}`;
    if (ex.session === "blocked") {
      say(report, "session-blocked", `${where}: the agent's session is blocked, waiting for an answer on its screen: read it with hc read <machine>/agent`);
    }
    const key = `${ex.name} ${m.subtask}`;
    if (ex.session === "working") {
      busy.add(key);
      const from = working.get(key) ?? t;
      working.set(key, from);
    }
    if (ex.session !== "unknown") continue;
    seen.add(key);
    const since = silent.get(key) ?? t;
    silent.set(key, since);
    if (t - since >= SILENT_SESSION_MS) {
      say(report, "session-silent", `${where}: no session state for ${SILENT_SESSION_MS / 60_000} minutes ` +
        "(container stopped, hc unreachable, or an agent that announces nothing): read its screen with hc read <machine>/agent");
    }
  }
  for (const key of silent.keys()) if (!seen.has(key)) silent.delete(key);
  for (const key of working.keys()) if (!busy.has(key)) working.delete(key);
}

// Les sessions `working` dont la consommation de jetons ne bouge plus (T-109) : voir IDLE_SESSION_MS.
// Ce qui est lu ici (le total) ne décide que de l'avertissement et du drapeau `out`, que `watchUnreturned`
// lit pour libérer. Un exécuteur en pause (`paused`) ou en `error` n'est jamais ici.
export async function watchIdle(
  host: HostApi, executors: ExecutorStatus[], waiting: Set<string>, idle: Map<string, IdleRun>, t: number, report: TickReport,
): Promise<void> {
  const seen = new Set<string>();
  for (const ex of executors) {
    const m = ex.mission;
    if (!m || m.kind === "recheck" || ex.session !== "working" || waiting.has(m.ticket)) continue;
    const key = m.kind === "qa" ? `${m.ticket} qa` : m.subtask;
    seen.add(key);
    const run = idle.get(key) ?? { since: t, total: null, sampledAt: null, movedAt: t, warnedAt: null, out: false };
    idle.set(key, run);
    if (run.sampledAt !== null && t - run.sampledAt < IDLE_SAMPLE_MS) continue;
    const where = `${m.ticket}: ${m.subtask} on ${ex.name}`;
    let total: number;
    try {
      const u = await host.usage(ex.name, new Date(run.since).toISOString());
      // Aucune session lue : rien à mesurer, la règle ne s'applique pas (jamais une libération sur un total absent).
      if (u === null) { run.sampledAt = t; continue; }
      total = u.models.reduce((n, x) => n + x.requests + x.inputTokens + x.outputTokens + x.cacheReadInputTokens + x.cacheCreationInputTokens, 0);
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
      say(report, codeOf(e), `${where}: the session's consumption could not be read: ${message(e)}`);
      continue;
    }
    run.sampledAt = t;
    if (run.total === null || total !== run.total) {
      // Elle a bougé : l'épisode est clos (ou n'a jamais commencé).
      run.total = total;
      run.movedAt = t;
      run.warnedAt = null;
      run.out = false;
      continue;
    }
    if (run.warnedAt === null) {
      if (t - run.movedAt < IDLE_SESSION_MS) continue;
      try {
        // Une ligne non tapée n'est pas un avertissement : on réessaie à l'échantillon suivant.
        if (await host.notify(ex.name, "idle", m.ticket)) run.warnedAt = t;
      } catch (e) {
        if (!(e instanceof HostError)) throw e;
        say(report, codeOf(e), `${where}: the line to a session consuming nothing was not typed: ${message(e)}`);
      }
    } else if (t - run.warnedAt >= IDLE_RELEASE_AFTER_MS) {
      run.out = true;
    }
  }
  for (const key of idle.keys()) if (!seen.has(key)) idle.delete(key);
}

// Les missions dont la session s'est arrêtée sur une erreur (état `error`, T-78) : relancées sur le
// même exécuteur, par la reprise de `recover`, avec la ligne « reprise après une erreur ». Voir
// ERROR_RETRY_DELAYS_MS. Une session qui n'est plus en erreur efface l'instant de départ (le compte
// des relances reste tant que la mission est tenue). Une relance faite, ou une erreur de trop, se
// dit par un problème `agent-silent` ; la libération, après la dernière relance, est celle de
// `watchUnreturned`. Une session en pause (`paused`) n'est jamais `error` : rien ici ne la touche.
export async function retryErrored(
  tickets: Connector, host: HostApi, executors: ExecutorStatus[], picture: Picture[], waiting: Set<string>,
  unreadable: Set<string>, failed: Failed, report: TickReport, store: string | null, errors: Map<string, ErrorRun>, t: number,
): Promise<void> {
  for (const ex of executors) {
    const m = ex.mission;
    if (!m) continue;
    const qa = m.kind === "qa";
    const key = qa ? `${m.ticket} qa` : m.subtask;
    if (ex.session !== "error") {
      const run = errors.get(key);
      if (run) run.since = null;
      continue;
    }
    // Un ticket qui attend l'humain garde sa mission tenue : rien ne se relance sous une question.
    if (waiting.has(m.ticket)) continue;
    // T-184 : sur un exécuteur que l'hôte tient « à refaire », une session morte n'est pas relancée (les attentes de 2, 5 et 10 minutes ne servent à rien
    // sur une machine qui sera détruite) : `watchUnreturned` libère la mission tout de suite.
    if (ex.redo === "marked") continue;
    const run = errors.get(key) ?? { since: null, retries: 0 };
    errors.set(key, run);
    run.since ??= t;
    // Une QA n'a rien à reprendre : `watchUnreturned` la libère après le premier délai, le ticket la relance.
    if (qa || run.retries >= MAX_ERROR_RETRIES) continue;
    const where = `${m.ticket}: ${m.subtask} on ${ex.name}`;
    const wait = ERROR_RETRY_DELAYS_MS[run.retries]!;
    if (t - run.since < wait) {
      report.problems.push(errorProblem(m.ticket, m.subtask, `${where}: the agent's session stopped on an error since ${new Date(run.since).toISOString()}; ` +
        `${run.retries} of ${MAX_ERROR_RETRIES} relaunches made, the next after ${wait / 60_000} minutes of error`));
      continue;
    }
    if (await recover(tickets, host, ex, m, picture, unreadable, failed, report, store, true)) {
      run.retries += 1;
      run.since = null;
    }
  }
}

const errorProblem = (ticket: string, subtask: string | null, text: string): Problem => ({ ticket, subtask, code: "agent-silent", retryAt: null, text });

// Les missions dont le tour est fini sans qu'elles soient rendues (T-48), de développement, de
// replacement ou de QA (T-55). Voir UNRETURNED_GRACE_MS. Une session qui a quitté (`exited`,
// `lost`) n'est pas ici : `recover` la reprend une fois, la panne suivante est celle de `mission-lost-twice`.
// Le compte d'une QA est celui de son ticket (`<ticket> qa`).
export async function watchUnreturned(
  tickets: Connector, host: HostApi, executors: ExecutorStatus[], picture: Picture[], waiting: Set<string>,
  unreturned: Map<string, Unreturned>, errors: Map<string, ErrorRun>, idle: Map<string, IdleRun>, t: number, report: TickReport,
): Promise<void> {
  const holding = new Set<string>();
  for (const ex of executors) {
    const m = ex.mission;
    if (!m || m.kind === "recheck") continue;
    const qa = m.kind === "qa";
    // Un ticket qui se met à attendre garde sa mission tenue : son compte ne se règle pas comme une libération faite.
    if (waiting.has(m.ticket)) {
      holding.add(qa ? `${m.ticket} qa` : m.subtask);
      continue;
    }
    const entry = picture.find((p) => p.ticket.id === m.ticket);
    const s = qa ? undefined : entry?.subtasks.find((x) => x.id === m.subtask);
    if (qa ? entry?.ticket.status !== "qa" : !s || s.status !== "in-dev") continue;
    const key = qa ? `${m.ticket} qa` : m.subtask;
    const label = qa ? `the QA of ${m.ticket}` : m.subtask;
    holding.add(key);
    const u = unreturned.get(key) ?? { since: null, nudgedAt: null, failures: 0, lastOn: null, lastKind: "unreturned" };
    unreturned.set(key, u);
    // Une session en erreur (T-78) : relancée par `retryErrored` ; ici seulement quand les relances sont
    // faites (ou, pour une QA, après le premier délai), par le même retrait que le tour fini sans rendre.
    const run = errors.get(key);
    // Une session occupée sans rien consommer, avertie sans effet (T-109) : retirée par le même chemin.
    const stall = ex.session === "working" && idle.get(key)?.out ? idle.get(key)! : null;
    // T-184 : la session est arrêtée sur une erreur (ce que l'orchestrateur observe, jamais ce qu'un agent déclare) sur un exécuteur que l'hôte tient
    // « à refaire » : libérée tout de suite, sans relance. Une session qui travaille (ou n'importe quel autre état) n'est jamais ici : `error` seul.
    const redoDead = ex.redo === "marked" && ex.session === "error";
    const errored = stall !== null || redoDead || (ex.session === "error" && run?.since != null &&
      (qa ? t - run.since >= ERROR_RETRY_DELAYS_MS[0]! : run.retries >= MAX_ERROR_RETRIES));
    if (!errored && ex.session !== "done" && ex.session !== "idle") {
      u.since = null;
      u.failures = 0;
      continue;
    }
    if (!errored) u.since ??= t;
    const where = `${m.ticket}: ${label} on ${ex.name}`;
    if (!errored && u.nudgedAt === null) {
      if (t - u.since! < UNRETURNED_GRACE_MS) continue;
      try {
        // Une ligne non tapée n'est pas une relance : on réessaie au tour suivant, et la mission
        // n'est jamais retirée « sans réponse » sans qu'une relance ait été faite.
        if (await host.notify(ex.name, "unreturned", m.ticket)) u.nudgedAt = t;
        else say(report, "host-error", `${where}: the line to hand in was not typed (the session was not ready); trying again next turn`);
      } catch (e) {
        if (!(e instanceof HostError)) throw e;
        say(report, "host-error", `${where}: the line to hand in was not typed: ${e.message}`);
      }
      // Dès la relance faite, l'humain le sait : la mission est muette, elle sera retirée.
      if (u.nudgedAt !== null) report.problems.push(silentWaiting(m.ticket, qa ? null : m.subtask, where, ex.name));
      continue;
    }
    const sinceMs = stall ? stall.movedAt : redoDead ? (run?.since ?? t) : errored ? run!.since! : Math.min(u.since!, u.nudgedAt!);
    // Le retrait refusé ou resté sans réponse MAX_RELEASE_FAILURES fois de suite : la mission reste tenue,
    // forge ne le retente plus (la copie du travail n'aboutit pas : une main doit le lire), et le dit.
    if (u.failures >= MAX_RELEASE_FAILURES) {
      report.problems.push({
        ticket: m.ticket, subtask: qa ? null : m.subtask, code: "agent-silent", retryAt: null,
        text: `${where}: releasing the mission failed ${u.failures} times in a row (the copy of its commits was refused or too slow); ` +
          `forge no longer tries: read the screen with hc read ${ex.name}/agent, then open ${m.ticket} in forge and choose Retry what is stuck`,
      });
      continue;
    }
    if (!errored && t - Math.max(u.nudgedAt!, u.since!) < UNRETURNED_AFTER_MS) {
      report.problems.push(silentWaiting(m.ticket, qa ? null : m.subtask, where, ex.name));
      continue;
    }
    // Sans suite : la mission est retirée à cet exécuteur ; la sous-tâche est redonnée une fois.
    const since = new Date(sinceMs).toISOString();
    // La première panne de la mission : relancée seule ; la deuxième : mise de côté (holdLostTwice, plus bas dans le tour).
    // T-184 : une mission lâchée parce que sa machine est à refaire n'est pas une panne de la mission : elle n'est pas comptée (plus bas).
    const prior = redoDead ? 0 : await priorLosses(tickets, report, m.ticket, qa ? "qa" : m.subtask);
    if (prior === null) continue;
    const first = prior < LOSSES_ALLOWED;
    const facts = redoDead
      ? `the agent's session on ${ex.name} stopped on an error and the host holds ${ex.name} to be redone (it is destroyed and rebuilt): no relaunch on it`
      : stall
      ? `the agent's session on ${ex.name} consumed nothing since ${since} and the line forge typed to it got no answer`
      : errored
      ? `the agent's session on ${ex.name} stopped on an error (since ${since}) and ${qa ? "a QA is not relaunched" : `${run!.retries} of ${MAX_ERROR_RETRIES} relaunches did not bring it back`}`
      : `the agent's turn on ${ex.name} ended without handing in ${label} (since ${since}) and forge's one reminder got no answer`;
    try {
      // La libération d'abord : refusée (la copie du travail commité a échoué), la mission reste tenue
      // et aucune note « released » n'est écrite à chaque tour. Une QA ne commite rien : rien à copier.
      await releaseRun(tickets, host, report, ex.name, m.ticket, !qa);
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
      // Un essai refusé ou resté sans réponse (l'hôte a pu l'appliquer) : compté, jamais sans fin.
      u.failures += 1;
      u.lastOn = ex.name;
      u.lastKind = stall ? "idle" : errored ? "error" : "unreturned";
      say(report, codeOf(e), `${where}: ${message(e)}`);
      report.problems.push(silentWaiting(m.ticket, qa ? null : m.subtask, where, ex.name));
      continue;
    }
    // La mission est libérée : une erreur de la base en écrivant la note n'est pas une libération ratée.
    try {
      await tickets.addComment({
        ticket: m.ticket, author: REPORT_AUTHOR, kind: "note", ...(s && { subtask: s.id }),
        text: `[forge] ${facts}; mission released${first ? `, the ${qa ? "QA" : "sub-task"} is given again once` : `, the ${qa ? "QA" : "sub-task"} is set aside until the human retries it`}`,
      });
    } catch (e) {
      if (!local(e)) throw e;
      say(report, codeOf(e), `${where}: the mission is released, but the note could not be written: ${message(e)}`);
    }
    ex.mission = null;
    await noteLost(tickets, report, m.ticket, qa ? "qa" : m.subtask, stall ? "idle" : errored ? "error" : "unreturned", ex.name);
    // T-184 : la perte est mise de côté aussitôt, par le moyen de T-183 (`lost-aside`) : elle ne compte contre la sous-tâche ni contre l'exécuteur
    // (déjà à refaire : une perte de plus ne le ferait pas écarter pour l'humain après sa refonte).
    if (redoDead) await setRedoLossAside(tickets, report);
    errors.delete(key);
    idle.delete(key);
    u.failures = 0;
    u.since = null;
    u.nudgedAt = null;
    holding.delete(key);
    if (redoDead) {
      say(report, "executor-aside", `${m.ticket}: ${label}: its session on ${ex.name} died on an error and the host holds ${ex.name} to be redone: the mission was released without a relaunch and does not count as a loss; ${ex.name} is rebuilt as soon as it is free`);
    } else if (first) {
      report.problems.push(stall
        ? idleReleased(m.ticket, qa ? null : m.subtask, label, ex.name, facts)
        : setAside(m.ticket, qa ? null : m.subtask, label, ex.name, facts));
    }
  }
  // Un compte ne vit que tant que la sous-tâche (ou la QA) est à faire : fini ou libre sans avoir été retiré, il s'oublie.
  const open = new Set([
    ...picture.flatMap((p) => p.subtasks.filter((x) => x.status !== "done").map((x) => x.id)),
    ...picture.filter((p) => p.ticket.status === "qa").map((p) => `${p.ticket.id} qa`),
  ]);
  // Ce qui tourne encore sans exécuteur : seul un retrait raté dont la mission a disparu, la sous-tâche
  // toujours `in-dev` (ou le ticket en `qa`), a été appliqué par l'hôte ; un rendu, un ask ou une annulation n'en est pas un.
  const running = new Set([
    ...picture.flatMap((p) => p.subtasks.filter((x) => x.status === "in-dev").map((x) => x.id)),
    ...picture.filter((p) => p.ticket.status === "qa").map((p) => `${p.ticket.id} qa`),
  ]);
  for (const [id, u] of unreturned) {
    if (!open.has(id)) {
      unreturned.delete(id);
      continue;
    }
    if (holding.has(id)) continue;
    // Plus tenue après un retrait qui a échoué : l'hôte l'avait appliqué (un délai dépassé), c'est une panne de la mission.
    if (u.failures > 0 && running.has(id) && u.lastOn !== null) {
      const ticket = id.split(/[. ]/)[0]!;
      await noteLost(tickets, report, ticket, id.endsWith(" qa") ? "qa" : id, u.lastKind, u.lastOn);
    }
    unreturned.delete(id);
  }
}

const silentWaiting = (ticket: string, subtask: string | null, where: string, executor: string): Problem => ({
  ticket, subtask, code: "agent-silent", retryAt: null,
  text: `${where}: its turn ended without handing in the mission and forge's reminder got no answer yet; if nothing changes it is released (read the screen with hc read ${executor}/agent)`,
});

// La première libération d'une session qui ne consommait rien (T-109) : la sous-tâche est redonnée ; la seconde est
// celle de `mission-lost-twice`.
const idleReleased = (ticket: string, subtask: string | null, label: string, executor: string, facts: string): Problem => ({
  ticket, subtask, code: "session-idle", retryAt: null,
  text: `${ticket}: ${label} on ${executor}: ${facts}; the session was released and the mission is given again once`,
});

const setAside = (ticket: string, subtask: string | null, label: string, executor: string, facts: string): Problem => ({
  ticket, subtask, code: "agent-silent", retryAt: null,
  text: `${ticket}: ${label} on ${executor}: ${facts}; the mission was released and it is given again once`,
});

// T-184 : la perte que `noteLost` vient d'écrire pour une mission lâchée sur un exécuteur à refaire : mise de côté (`lost-aside`, T-183) et
// marquée comptée, pour que ni la règle des sous-tâches ni celle des exécuteurs ne la lisent.
async function setRedoLossAside(tickets: Connector, report: TickReport): Promise<void> {
  const l = report.executorLosses.at(-1);
  if (l === undefined) return;
  l.counted = true;
  await setLossAside(tickets, report, l);
}
