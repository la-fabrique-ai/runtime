// Le redémarrage d'une VM d'exécuteur libre qui attend (RESTART_KEY), fait par
// l'hôte : à la libération de sa mission (au mieux, en arrière-plan), et au plus
// tard à l'attribution suivante. Jamais pendant une mission : une VM qui tient
// une mission n'est pas touchée. L'orchestrateur ne reçoit rien de nouveau : il
// demande une attribution, et l'hôte décide et agit.
//
// - Un seul redémarrage par VM à la fois dans ce processus (`inFlight`), et la
//   marque ne part qu'une fois la VM revenue : assign la refuse jusque-là, aussi
//   depuis le processus de l'humain (`forge team assign`).
// - Le redémarrage dure plus que le délai de l'orchestrateur (120 s) : il tourne
//   hors de la file `exclusive()` et du verrou des missions (qu'il ne prend que le
//   temps de constater que la VM est libre), et l'attribution l'attend `waitMs` ;
//   au-delà, elle refuse, le redémarrage continue, et l'offre suivante passe.
// - Un échec laisse la marque et pose RESTART_FAILED_KEY : plus aucun essai
//   (pas de boucle), chaque attribution refuse en disant l'exécuteur et quoi
//   faire ; `forge team converge` le relance et retire la raison.
import type { Context } from "../../../shared/src/system/context.ts";
import { ForgeError } from "../../../shared/src/system/context.ts";
import { printableText } from "../../../shared/src/safe-text/printable.ts";
import { configSet, configUnset, listInstancesOrFail } from "../services/incus/incus.ts";
import { MEMORY_STOPPED_KEY, RESTART_FAILED_KEY, RESTART_KEY } from "../services/incus/containers.ts";
import type { ProjectMember } from "../services/project/project.ts";
import type { ForgeConfig } from "../services/config/config.ts";
import { withMissionLock } from "./mission-lock.ts";
import { pauseMarked } from "./pause-marks.ts";
import { resumeOrphanedPauses } from "./pause.ts";
import { Journal, journalPath } from "./journal.ts";
import { createWaitingExecutors } from "../services/project/provision.ts";
import { redoWhenFree } from "../services/project/prepare-redo.ts";
import { projectMembers } from "../services/project/project.ts";
import { vmFit } from "../services/project/team-memory.ts";
import { ensureRunning } from "../services/incus/session.ts";
import { waitAgent } from "../services/incus/incus.ts";
// Lu à l'appel seulement : missions.ts importe ce fichier.
import { MISSION_KEY, VM_START_MS } from "./missions.ts";

// Dans les 120 s de l'orchestrateur, avec de la marge pour le reste de l'assign.
export const RESTART_WAIT_MS = 90_000;
const INCUS_MS = 30_000;
const REASON_MAX = 300;

export type VmRestarter = (ctx: Context, cfg: ForgeConfig, m: ProjectMember) => Promise<void>;
type Deps = { ctx: Context; cfg: ForgeConfig; restartVm: VmRestarter };

// Le redémarrage en cours de chaque VM : sa raison d'échec, ou null une fois fait.
const inFlight = new Map<string, Promise<string | null>>();

const failure = (name: string, reason: string) =>
  new ForgeError(`${name} is a free VM waiting for a restart, and the host could not restart it (${reason}): ` +
    `fix that, then run forge team converge on the host to restart it`);

function start(d: Deps, member: ProjectMember): Promise<string | null> {
  const have = inFlight.get(member.name);
  if (have !== undefined) return have;
  const run = restartIfFree(d, member).finally(() => inFlight.delete(member.name));
  inFlight.set(member.name, run);
  return run;
}

// Rend la raison d'un échec (celui-ci, ou celui d'avant, qui n'est pas retenté), ou null.
async function restartIfFree(d: Deps, member: ProjectMember): Promise<string | null> {
  const { ctx, cfg } = d;
  try {
    // Libre et marquée, constatées sous le verrou : une mission écrite entre-temps l'emporte.
    const reason = await withMissionLock(async () => {
      const t = (await listInstancesOrFail(ctx, { timeoutMs: INCUS_MS })).find((i) => i.name === member.name);
      if (t === undefined || t.type !== "virtual-machine" || t.config[RESTART_KEY] === undefined) return "skip";
      if ((t.config[MISSION_KEY] ?? "") !== "") return "skip";
      // En pause (forge team pause) : l'humain lui a repris sa mémoire ; forge team resume la rend.
      if (pauseMarked(t.config)) return "skip";
      return t.config[RESTART_FAILED_KEY] ?? null;
    }, { target: member.name });
    if (reason === "skip") return null;
    if (reason !== null) return reason;
  } catch (e) {
    return e instanceof ForgeError ? e.message : "internal error";
  }
  try {
    await d.restartVm(ctx, cfg, member);
    return null;
  } catch (e) {
    const why = printableText((e instanceof ForgeError ? e.message : "internal error")).slice(0, REASON_MAX);
    // Écrite pour que le prochain tour ne le retente pas ; si elle ne s'écrit pas, la raison reste dite.
    await configSet(ctx, member.name, RESTART_FAILED_KEY, why, { timeoutMs: INCUS_MS }).catch(() => {});
    return why;
  }
}

// À la libération d'un exécuteur : un redémarrage au mieux, sans attendre. Un
// échec se voit à l'attribution suivante et dans `forge team status`.
export function restartAfterRelease(d: Deps, member: ProjectMember): void {
  void start(d, member);
}

// Avant l'attribution : une VM libre et marquée est redémarrée, l'attribution
// l'attend `waitMs`. Rend quand il n'y a rien (ou plus) à redémarrer ; refuse
// quand le redémarrage a échoué ou dure encore.
export async function restartBeforeAssign(d: Deps, member: ProjectMember, waitMs = RESTART_WAIT_MS): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const slow = new Promise<"slow">((resolve) => { timer = setTimeout(() => resolve("slow"), waitMs); });
  try {
    const r = await Promise.race([start(d, member), slow]);
    if (r === "slow") {
      throw new ForgeError(`${member.name} is restarting (it waited for a restart): it takes a mission once it is back, ` +
        `the next offer passes`);
    }
    if (r !== null) throw failure(member.name, r);
  } finally {
    clearTimeout(timer);
  }
}

// Une place libérée, quelle qu'en soit la cause (`forge team remove` dans le processus de l'humain, un
// exécuteur arrêté, une VM qui a rétréci) : l'hôte réessaie seul ce qui attend. Le déclencheur est un
// minuteur du service, pas un évènement : la plupart des causes se passent hors de ce processus
// (`remove` est celui de l'humain) et aucune ne le prévient ; une lecture de la liste des instances toutes
// les `WAITING_RETRY_MS` ne coûte rien et ne rate aucune cause. Seule une VM de la config absente attend
// (`remove` ne retire jamais un membre de la config) ; `createWaitingExecutors` relit l'état avant chaque
// création et ne crée rien qui ne tienne pas, et ses créations se suivent dans ce processus. Un converge de
// l'humain, autre processus, n'est vu qu'une fois l'instance posée (après ses préconditions, miroirs compris) :
// dans cette courte fenêtre les deux peuvent lancer la même VM, le second `incus init` échoue alors sur le nom.
export const WAITING_RETRY_MS = 60_000;
let lastRetryFailure = "";

type RetryDeps = { ctx: Context; cfg: ForgeConfig; hostMemory?: number; vmStartMs?: number; journal?: Journal; previewAlive?: (owner: { pid: number; identity?: string }) => boolean };

// Une VM qui tient une mission et que la règle a laissée arrêtée faute de place (T-37, MEMORY_STOPPED_KEY) : le même minuteur la démarre dès
// que la règle de la mémoire le permet, avant toute création (elle reprend sa place d'abord). Chaque VM est
// décidée sous le verrou des missions, sur l'état relu : une pause (forge team pause), une libération ou
// une mission écrite entre-temps l'emportent. Une VM en pause n'est jamais démarrée ici : forge team resume.
export async function startMissionVms(d: RetryDeps): Promise<void> {
  const { ctx, cfg } = d;
  if (cfg.project === null) return;
  let failure: unknown = null;
  for (const m of projectMembers(cfg.project)) {
    if (m.kind !== "executor") continue;
    try {
      await withMissionLock(async () => {
        const instances = await listInstancesOrFail(ctx, { timeoutMs: INCUS_MS });
        const t = instances.find((i) => i.name === m.name);
        if (t === undefined || t.type !== "virtual-machine") return;
        // Une marque restée sur une VM qui tourne (démarrée par un autre chemin) : retirée.
        if (t.status !== "Stopped") {
          if (t.config[MEMORY_STOPPED_KEY] !== undefined) await configUnset(ctx, m.name, MEMORY_STOPPED_KEY, { timeoutMs: INCUS_MS });
          return;
        }
        // Seule une VM que la règle de la mémoire a laissée arrêtée est réessayée : une VM arrêtée à la main reste arrêtée.
        if (t.config[MEMORY_STOPPED_KEY] === undefined) return;
        // Une mission libérée entre-temps : la marque n'a plus d'objet, elle est retirée (le prochain démarrage la retirerait aussi).
        if ((t.config[MISSION_KEY] ?? "").trim() === "") { await configUnset(ctx, m.name, MEMORY_STOPPED_KEY, { timeoutMs: INCUS_MS }); return; }
        if (pauseMarked(t.config)) return;
        if (!(await vmFit(ctx, cfg, instances, m.name, (e) => e.inPlace, d.hostMemory)).fits) return;
        // Le verrou reste tenu jusqu'à l'agent (comme `assign`) : une pause ou une mission ne s'écrit pas à mi-démarrage.
        await ensureRunning(ctx, m.name, { timeoutMs: INCUS_MS });
        const wait = d.vmStartMs ?? VM_START_MS;
        await waitAgent(ctx, m.name, { timeoutMs: wait, delayMs: Math.min(2000, wait / 4) });
      }, { target: m.name });
    } catch (e) {
      failure ??= e;
    }
  }
  if (failure !== null) throw failure;
}

export async function retryWaitingExecutors(d: RetryDeps): Promise<void> {
  try {
    // Ce qui tient une mission d'abord, puis ce qui attend d'être créé ; l'un qui échoue n'empêche pas l'autre.
    let first: unknown = null;
    await startMissionVms(d).catch((e) => { first = e; });
    // Les exécuteurs qu'un preview mort a laissés en pause (T-30) : relancés au tour régulier aussi.
    await resumeOrphanedPauses(d.ctx, d.cfg, d.journal ?? Journal.open(journalPath()), { hostMemory: d.hostMemory, vmStartMs: d.vmStartMs, previewAlive: d.previewAlive }).catch((e) => { first ??= e; });
    await createWaitingExecutors(d.ctx, d.cfg, { ramBytes: d.hostMemory });
    // Un exécuteur marqué à refaire (le script du projet a changé, T-169, ou l'orchestrateur l'a demandé, T-183) qui est libre maintenant : refait ;
    // jamais pendant une mission. T-184 : la file se lance sans qu'on l'attende (la reconstruction dure plusieurs minutes, et ce tour ne la porte
    // plus : le minuteur sautait son tour tant que le précédent n'avait pas fini, d'où les six minutes du 26 décembre) ; la libération d'une mission
    // et la lecture d'état la lancent aussi, ce minuteur n'est plus que le filet.
    void redoWhenFree(d.ctx, d.cfg, d.hostMemory === undefined ? {} : { hostMemory: d.hostMemory })
      .catch((e: unknown) => d.ctx.err(`WARNING: redoing the executors failed (${printableText(e instanceof ForgeError ? e.message : "internal error").slice(0, REASON_MAX)}): the host tries again`));
    if (first !== null) throw first;
    lastRetryFailure = "";
  } catch (e) {
    // Un échec durable (l'agent SSH absent) se dit une fois, pas à chaque tour.
    const why = printableText(e instanceof ForgeError ? e.message : "internal error").slice(0, REASON_MAX);
    if (why !== lastRetryFailure) d.ctx.err(`WARNING: starting or creating the executors that wait for memory failed (${why}): run forge team converge`);
    lastRetryFailure = why;
  }
}
