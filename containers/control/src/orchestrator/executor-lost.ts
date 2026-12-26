// Un exécuteur qui perd ses missions est écarté, puis refait (T-183). La forge comptait les pertes par mission, jamais par exécuteur :
// une machine qui ne sort plus (un pont mal créé, un DNS perdu) perdait toutes ses missions, et la même sous-tâche, redonnée à la
// même machine, passait « perdue deux fois ». Ce fichier est la barrière ; les consignes de l'agent n'en sont qu'une aide.
//
// Ce que l'orchestrateur OBSERVE, jamais ce qu'un agent déclare : une session arrêtée sur une erreur (`error`), une session qui a quitté
// sans rendre (`session-lost`), un contrôle de sortie que l'hôte a refusé à l'assignation (`exit-check`). Ne comptent pas : `unreturned`,
// `idle`, `stalled` (des comportements d'agent, pas une machine qui ne sort plus), une mission lâchée pour une question, une pause, un
// arrêt demandé, une panne du fournisseur (une autre règle). Toute mission qui finit normalement (rendue, sans objet, rendue avec une
// question) remet le compte de son exécuteur à zéro ; une pause ou un arrêt demandé n'y change rien.
//
// Où vit quoi : le compte, la dernière issue de chaque exécuteur et l'écartement sont ICI, en mémoire : un redémarrage de l'orchestrateur
// repart de zéro, l'écartement vient alors plus tard, jamais plus tôt. Ce que l'hôte garde (la marque « à refaire », « refait », « écarté
// pour l'humain ») est relu à chaque tour dans l'état des exécuteurs (`aside`) et n'oublie rien. Les pertes qui font écarter un exécuteur
// sont mises de côté sur leurs tickets (`[forge lost-aside]`, écrit ici seul) : elles ne comptent pas contre leurs sous-tâches.
import type { ExecutorStatus } from "../../../../shared/src/container-api/missions.ts";
import { ASIDE_CAPABILITY, isExitCheckFailure, type AsideAction, type AsideReason } from "../../../../shared/src/container-api/aside.ts";
import { lostAsideText, LOST_AUTHOR, type LostKind } from "../../../../shared/src/ticket/lost.ts";
import type { Connector } from "../tickets/connector.ts";
import { HostError } from "./host-client.ts";
import type { HostApi } from "./host-client.ts";
import { ConnectorError } from "../../../../shared/src/ticket/model.ts";
import { say, type TickReport } from "./tick.ts";

// Deux pertes de suite écartent l'exécuteur ; refait, la première suffit.
export const LOSSES_TO_ASIDE = 2;
export const LOSSES_TO_ASIDE_REDONE = 1;
// Les genres de perte qui comptent pour l'exécuteur ; `exit-check` est le contrôle de sortie de l'hôte (aucune mission n'a démarré).
export type ExecutorLossKind = Extract<LostKind, "error" | "session-lost"> | "exit-check";
export const countsForExecutor = (kind: LostKind | "exit-check"): kind is ExecutorLossKind => kind === "error" || kind === "session-lost" || kind === "exit-check";

// `ticket` et `mission` null : le contrôle de sortie (rien n'a été donné) ; `noted` : la perte est écrite sur le ticket (à mettre de côté).
export type ExecutorLoss = { executor: string; ticket: string | null; mission: string | null; kind: ExecutorLossKind; at: number; noted: boolean; aside: boolean; counted?: true };

type Phase = "ok" | "suspect" | "redoing" | "redone" | "human" | "stuck";
type Entry = { streak: ExecutorLoss[]; last: { at: number; lost: boolean } | null; phase: Phase; reason: AsideReason | null; gone?: true };

const entryOf = (m: Map<string, Entry>, name: string): Entry => {
  let e = m.get(name);
  if (e === undefined) m.set(name, (e = { streak: [], last: null, phase: "ok", reason: null }));
  return e;
};

export class ExecutorHealth {
  private readonly entries = new Map<string, Entry>();
  // Le dernier exécuteur qui a perdu chaque mission : la mission redonnée va de préférence à un autre.
  private readonly lastLossOn = new Map<string, string>();
  // Les exécuteurs que le tour juge « tous en perte » (rien n'est refait, la forge le dit), avec depuis quand.
  private readonly allLost = new Map<string, number>();

  // Une perte observée : un exécuteur, une mission, un genre. Un genre qui ne compte pas n'écrit rien ici.
  // Les pertes d'un tour qui ne sont pas encore comptées (chacune une fois) : au règlement, et à la fin du tour pour celles que la distribution a vues.
  take(report: TickReport): void {
    for (const l of report.executorLosses) {
      if (l.counted) continue;
      l.counted = true;
      this.lost(l);
    }
  }
  lost(l: Omit<ExecutorLoss, "aside" | "counted">): void {
    if (!countsForExecutor(l.kind)) return;
    const e = entryOf(this.entries, l.executor);
    e.streak.push({ ...l, aside: false });
    e.last = { at: l.at, lost: true };
    if (l.mission !== null) this.lastLossOn.set(l.mission, l.executor);
  }
  // Une mission finie normalement : le compte de son exécuteur repart de zéro, et un exécuteur refait a fait ses preuves.
  finished(executor: string, at: number): void {
    const e = entryOf(this.entries, executor);
    e.streak = [];
    e.last = { at, lost: false };
    if (e.phase === "redone" || e.phase === "suspect") {
      e.phase = "ok";
      e.reason = null;
    }
    this.allLost.delete(executor);
  }
  // Un exécuteur qui ne reçoit rien : écarté (en attente d'être refait, refait en essai non, écarté pour l'humain, ou mis de côté sans l'hôte).
  held(name: string): boolean {
    const p = this.entries.get(name)?.phase;
    return p === "suspect" || p === "redoing" || p === "human" || p === "stuck";
  }
  phaseOf(name: string): Phase {
    return this.entries.get(name)?.phase ?? "ok";
  }
  // Le prochain pas d'un exécuteur en cause est-il « écarté pour l'humain » ? Refait (ou suspect depuis qu'il l'était) : sa première perte suffit.
  onProbation(name: string): boolean {
    const e = this.entries.get(name);
    return e !== undefined && (e.phase === "redone" || (e.phase === "suspect" && e.reason === "lost-after-redo"));
  }
  reasonOf(name: string): AsideReason | null {
    return this.entries.get(name)?.reason ?? null;
  }
  streakOf(name: string): number {
    return this.entries.get(name)?.streak.length ?? 0;
  }
  // La mission perdue sur cet exécuteur : de préférence à un autre.
  lastLost(mission: string): string | undefined {
    return this.lastLossOn.get(mission);
  }
  forget(mission: string): void {
    this.lastLossOn.delete(mission);
  }

  // Ce que dit l'hôte (`aside` de l'état des exécuteurs), relu à chaque tour : il garde ce que ce processus a oublié.
  sync(executors: ExecutorStatus[]): void {
    // Un hôte sans la capacité ne marque rien : un exécuteur « stuck » n'a pas de marque qui disparaisse. Son retour se lit à l'instance :
    // absente de l'état, ou en session inconnue, puis de nouveau là (l'instance supprimée puis recréée). Sur un hôte sans la capacité, `forge team remove`
    // refuse un membre de la config sans marque : le chemin sûr est de redémarrer l'orchestrateur, qui oublie `stuck` (mémoire).
    const present = new Set(executors.map((x) => x.name));
    for (const [name, e] of this.entries) if (e.phase === "stuck" && !present.has(name)) e.gone = true;
    for (const ex of executors) {
      const e = entryOf(this.entries, ex.name);
      if (e.phase === "stuck") {
        if (ex.session === "unknown") e.gone = true;
        else if (e.gone) {
          e.phase = "ok";
          e.streak = [];
          e.reason = null;
          delete e.gone;
        }
        continue;
      }
      if (ex.aside === "human") {
        e.phase = "human";
        e.reason = "lost-after-redo";
      } else if (ex.aside === "redo") {
        if (e.phase !== "human") e.phase = "redoing";
        e.reason ??= "lost-twice";
      } else if (ex.aside === "redone") {
        // Refait : les deux pertes qui l'ont fait refaire sont d'avant, la première perte d'après se compte seule.
        if (e.phase === "redoing") e.streak = [];
        if (e.phase === "ok" || e.phase === "redoing" || e.phase === "suspect") e.phase = "redone";
      } else if (e.phase === "redoing" && ex.session !== "unknown") {
        // L'hôte ne marque plus rien et l'exécuteur répond : il a fini de le refaire (et ne s'en souvient pas : un essai de moins).
        e.phase = "redone";
        e.streak = [];
      } else if (e.phase === "human" && ex.session !== "unknown") {
        // Rendu par l'humain (forge team remove, converge) : la marque a disparu avec l'instance.
        e.phase = "ok";
        e.streak = [];
        e.reason = null;
      }
    }
  }

  // L'exécuteur est-il en cause, ou tous perdent-ils ? Chaque AUTRE exécuteur du projet est lu : sa dernière mission est la sienne, vivante
  // (il la tient) ou perdue depuis la première perte de la série. « Tous » : chaque exécuteur qui a reçu une mission depuis la première perte
  // de la série a sa dernière mission perdue ; un exécuteur seul dans le projet est « tous ». « Indéterminé » : aucun autre n'a reçu de mission
  // depuis (rien ne dit s'il est seul en cause) : il ne reçoit plus rien, et rien n'est refait avant qu'un autre ait parlé.
  verdict(name: string, executors: ExecutorStatus[]): "culprit" | "all" | "alone" | "undetermined" {
    const e = entryOf(this.entries, name);
    const since = e.streak[0]?.at ?? 0;
    const others = executors.filter((x) => x.name !== name);
    if (others.length === 0) return "alone";
    let seen = 0;
    for (const o of others) {
      const oe = this.entries.get(o.name);
      const holds = o.mission !== null;
      const heard = holds || (oe?.last !== null && oe?.last !== undefined && oe.last.at >= since);
      if (!heard) continue;
      seen += 1;
      if (holds || oe?.last?.lost === false) return "culprit";
    }
    return seen === 0 ? "undetermined" : "all";
  }

  allLostSince(): ReadonlyMap<string, number> {
    return this.allLost;
  }
  markAll(name: string, at: number): void {
    if (!this.allLost.has(name)) this.allLost.set(name, at);
  }
  clearAll(name: string): void {
    this.allLost.delete(name);
  }
  setPhase(name: string, phase: Phase, reason: AsideReason | null): void {
    const e = entryOf(this.entries, name);
    e.phase = phase;
    e.reason = reason;
  }
  streak(name: string): ExecutorLoss[] {
    return entryOf(this.entries, name).streak;
  }
  names(): string[] {
    return [...this.entries.keys()];
  }
}

// Les contrôles de sortie que l'hôte refuse (à l'assign, sous tous les genres de mission) sont des pertes de l'exécuteur, vues ici, à
// l'endroit où l'orchestrateur appelle l'hôte : jamais celles de la sous-tâche, qui n'a pas démarré.
export function watchExit(host: HostApi, report: TickReport, now: () => number): HostApi {
  const assign = host.assign.bind(host);
  return new Proxy(host, {
    get(target, key, receiver) {
      if (key !== "assign") return Reflect.get(target, key, receiver);
      return async (...args: Parameters<HostApi["assign"]>) => {
        try {
          return await assign(...args);
        } catch (e) {
          if (e instanceof HostError && isExitCheckFailure(e.message)) {
            report.executorLosses.push({ executor: args[0], ticket: null, mission: null, kind: "exit-check", at: now(), noted: false, aside: false });
          }
          throw e;
        }
      };
    },
  });
}

const canAside = (host: HostApi): boolean => host.aside !== undefined && (host.capabilities?.() ?? []).includes(ASIDE_CAPABILITY);

// Une perte mise de côté sur son ticket : la même ligne, avec `lost-aside`. Une base qui refuse l'écriture est dite : la perte compte alors encore.
export async function setLossAside(tickets: Connector, report: TickReport, l: ExecutorLoss): Promise<void> {
  if (l.aside || !l.noted || l.ticket === null || l.mission === null || l.kind === "exit-check") return;
  try {
    await tickets.addComment({
      ticket: l.ticket, author: LOST_AUTHOR, kind: "note", ...(l.mission !== "qa" && { subtask: l.mission }),
      text: lostAsideText({ mission: l.mission, kind: l.kind, executor: l.executor, at: new Date(l.at).toISOString() }),
    });
    l.aside = true;
  } catch (e) {
    if (!(e instanceof ConnectorError)) throw e;
    say(report, "base-error", `${l.ticket}: ${l.mission}: a loss on ${l.executor} could not be set aside: ${e.message}`);
  }
}

// Le règlement de chaque tour : les pertes vues, puis ce qu'elles font d'un exécuteur. Avant `holdLostTwice` et avant la distribution :
// les pertes d'un exécuteur écarté sont déjà mises de côté quand la règle des sous-tâches les lit, et il ne reçoit plus rien.
export async function settleExecutors(
  tickets: Connector, host: HostApi, health: ExecutorHealth, executors: ExecutorStatus[], report: TickReport, now: number,
): Promise<void> {
  health.sync(executors);
  health.take(report);
  for (const ex of executors.slice().sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const name = ex.name;
    const phase = health.phaseOf(name);
    if (phase === "redoing" || phase === "human" || phase === "stuck") {
      reportAside(report, name, phase, health);
      continue;
    }
    const probation = health.onProbation(name);
    const need = probation ? LOSSES_TO_ASIDE_REDONE : LOSSES_TO_ASIDE;
    if (health.streakOf(name) < need) {
      health.clearAll(name);
      continue;
    }
    const verdict = health.verdict(name, executors);
    if (verdict === "all" || verdict === "alone") {
      // Un exécuteur tenu « suspect » (indéterminé, ou le verbe a échoué) n'est plus à écarter : tous perdent, il reprend des missions.
      if (phase === "suspect") health.setPhase(name, probation && health.reasonOf(name) === "lost-after-redo" ? "redone" : "ok", null);
      // Tous perdent : ce n'est pas un exécuteur cassé. Rien n'est refait, rien n'est écarté, et la forge le dit.
      health.markAll(name, now);
      say(report, "executor-aside",
        `${name}: ${health.streakOf(name)} missions lost in a row, but ${verdict === "alone" ? "it is the only executor of the project" : "every other executor that received a mission since the first one lost its last mission too"}: ` +
        "this is not one broken executor (the provider, the network or the host may be down): nothing is redone and no executor is set aside; look at forge team status");
      continue;
    }
    health.clearAll(name);
    if (verdict === "undetermined") {
      // Aucun autre exécuteur n'a reçu de mission depuis : il n'en reçoit plus, et rien n'est refait avant qu'un autre ait parlé.
      if (phase !== "suspect") health.setPhase(name, "suspect", probation ? "lost-after-redo" : null);
      reportAside(report, name, "suspect", health);
      continue;
    }
    // Jamais une demande pour un exécuteur qui tient une mission : l'orchestrateur ne demande de refaire que celui dont il a lui-même libéré
    // la mission. Il ne reçoit plus rien en attendant ; si la mission qu'il tient finit normalement, le compte repart de zéro.
    if (ex.mission !== null) {
      health.setPhase(name, "suspect", probation ? "lost-after-redo" : null);
      say(report, "executor-aside", `${name}: ${health.streakOf(name)} missions lost in a row, and it holds a mission now: it gets no other, and is set aside once that mission is released (a mission that ends normally clears the count)`);
      continue;
    }
    // L'exécuteur est en cause : ses pertes sont mises de côté pour leurs sous-tâches, puis il est refait (ou, refait déjà, écarté pour l'humain).
    for (const l of health.streak(name)) await setLossAside(tickets, report, l);
    const action: AsideAction = probation ? "human" : "redo";
    const reason: AsideReason = probation ? "lost-after-redo" : "lost-twice";
    if (!canAside(host)) {
      // Un hôte plus ancien : l'exécuteur est quand même mis de côté (rien ne lui est donné), et le refaire revient à l'humain.
      health.setPhase(name, "stuck", reason);
      reportAside(report, name, "stuck", health);
      continue;
    }
    try {
      await host.aside!(name, action, reason);
      health.setPhase(name, action === "redo" ? "redoing" : "human", reason);
      reportAside(report, name, action === "redo" ? "redoing" : "human", health);
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
      // Le verbe a échoué : l'exécuteur ne reçoit plus rien en attendant, le tour suivant le redemande.
      health.setPhase(name, "suspect", reason);
      say(report, "host-error", `${name}: setting it aside failed: ${e.message}`);
    }
  }
}

function reportAside(report: TickReport, name: string, phase: Phase, health: ExecutorHealth): void {
  const n = health.streakOf(name);
  if (phase === "redoing") {
    say(report, "executor-aside", `${name}: set aside, ${n} missions lost in a row; the host redoes it (removed, created again, prepared; its workspace stays) as soon as it is free, and it gets no mission until then`);
  } else if (phase === "human") {
    say(report, "executor-aside", `${name}: set aside for the human: it lost the first mission it was given after being redone. It gets no mission; look at the machine, then forge team remove ${name} and forge team converge`);
  } else if (phase === "stuck") {
    say(report, "executor-aside", `${name}: set aside, ${n} missions lost in a row, but the host cannot redo it (it does not announce ${ASIDE_CAPABILITY}): it gets no mission from this orchestrator; redoing it is up to the human: fix the machine, then restart the orchestrator (incus restart agent-orchestrator), or run forge update so the host names ${ASIDE_CAPABILITY}; forge team remove refuses an executor of the config that has no failed mark`);
  } else if (phase === "suspect") {
    say(report, "executor-aside", `${name}: ${n} missions lost in a row and no other executor has received a mission since: it gets no mission until another executor shows whether the fault is its own (then it is redone) or everyone's (then nothing is redone)`);
  }
}
