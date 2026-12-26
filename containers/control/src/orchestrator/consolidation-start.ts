// Quand une consolidation du carnet part (T-128.3), côté orchestrateur : l'état qu'elle garde d'un tour à l'autre (la demande de
// l'humain, les échecs de suite, ce qu'elle a déjà reçu), la décision de départ, et la mission qu'on assigne. Ce que la mission
// rend (l'écriture, la vérification) est dans consolidation.ts et consolidation-return.ts.
//
// Deux départs. *À la demande* : « Consolider maintenant » (le verbe `consolidate` du canal de l'humain) prend le premier
// exécuteur libre, devant tous les rangs, avec au moins une observation en attente. *Seule* : cinq observations au moins en
// attente, rien d'autre qui attende un exécuteur (dernier rang de la file), pas de départ sans observation nouvelle depuis la
// précédente, et plus du tout après deux échecs de suite. Une seule consolidation tourne à la fois.
import { chmodSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync, openSync, readSync, closeSync } from "node:fs";
import { dirname, join } from "node:path";
import { isNotReadyRefusal } from "../../../../shared/src/container-api/rebuild.ts";
import { CONSOLIDATE_SUBTASK, INSTRUCTION_MAX, type MissionSpec } from "../../../../shared/src/container-api/missions.ts";
import { TICKET_STATUSES } from "../../../../shared/src/ticket/model.ts";
import type { ConsolidationBlock } from "../../../../shared/src/ticket/subjects.ts";
import { isPrepareFailure, isReadRefusal } from "../../../../shared/src/ticket/prepare-messages.ts";
import type { Connector } from "../tickets/connector.ts";
import { planConsolidation, type IndexLine } from "./consolidation.ts";
import { HostError, HostTimeout } from "./host-client.ts";
import type { HostApi } from "./host-client.ts";
import type { Notebook } from "./notebook.ts";
import { describe, say, unansweredBy, type Failed, type TickReport } from "./tick.ts";

// Au moins cinq observations en attente pour qu'une consolidation parte seule ; deux échecs de suite l'arrêtent.
export const CONSOLIDATE_THRESHOLD = 5;
export const CONSOLIDATE_FAILURES_MAX = 2;

export type StuckKind = "quiet" | "error" | "blocked" | "working";

export type ConsolidationState = {
  // Le moment du geste « Consolider maintenant », tant que la mission n'est pas partie ; null sinon.
  requested: string | null;
  // Les consolidations de suite qui ont échoué (aucun résultat, ou un résultat refusé) ; remise à zéro par un résultat écrit.
  failures: number;
  // Les observations que la dernière consolidation a reçues : sans autre observation en attente, aucun départ seule.
  given: string[];
  // Une consolidation tient un exécuteur (vu à la photographie du tour).
  running: boolean;
  // Un assign refusé n'est pas retenté avant cet instant (ms).
  retryAt: number;
  // Depuis quand la session de la consolidation est dans le même état sans avancer (ms), et lequel ; null sinon. En mémoire seulement.
  silentSince: number | null;
  silentKind: StuckKind | null;
  // Pourquoi une consolidation due n'a pas pu partir au dernier essai (code fermé), ou null. En mémoire seulement.
  blocked: ConsolidationBlock | null;
};

export type ConsolidationControl = {
  read(): ConsolidationState;
  update(change: (s: ConsolidationState) => void): void;
};

const fresh = (): ConsolidationState => ({ requested: null, failures: 0, given: [], running: false, retryAt: 0, silentSince: null, silentKind: null, blocked: null });

export function memoryControl(): ConsolidationControl {
  let s = fresh();
  return { read: () => ({ ...s, given: [...s.given] }), update(change) { change(s); } };
}

// Gardée dans l'état de l'orchestrateur (un redémarrage n'oublie ni la demande ni les échecs). Un fichier illisible vaut
// un état neuf : rien n'est perdu que de compter.
export function fileControl(file: string): ConsolidationControl {
  const read = (): ConsolidationState => {
    try {
      const v = JSON.parse(readFileSync(file, "utf8")) as Partial<ConsolidationState>;
      return {
        requested: typeof v.requested === "string" ? v.requested : null,
        failures: Number.isInteger(v.failures) && v.failures! >= 0 ? v.failures! : 0,
        given: Array.isArray(v.given) ? v.given.filter((x): x is string => typeof x === "string") : [],
        running: false, retryAt: 0, silentSince: null, silentKind: null, blocked: null,
      };
    } catch {
      return fresh();
    }
  };
  let s = read();
  return {
    read: () => ({ ...s, given: [...s.given] }),
    update(change) {
      change(s);
      const tmp = join(dirname(file), `.consolidation.tmp-${process.pid}`);
      writeFileSync(tmp, `${JSON.stringify({ requested: s.requested, failures: s.failures, given: s.given })}\n`, { mode: 0o600 });
      chmodSync(tmp, 0o600);
      renameSync(tmp, file);
    },
  };
}

// Ce que dit un départ : seule une demande passe devant tous les rangs.
export type Start = "request" | "auto";

// La décision, pure. `othersWaiting` : quelque chose d'autre attend un exécuteur (replacement, QA, examen, développement).
export function startOf(i: { pending: string[]; state: ConsolidationState; othersWaiting: boolean; now: number }): Start | null {
  const { pending, state } = i;
  if (state.running || pending.length === 0 || i.now < state.retryAt) return null;
  if (state.requested !== null) return "request";
  if (pending.length < CONSOLIDATE_THRESHOLD || state.failures >= CONSOLIDATE_FAILURES_MAX || i.othersWaiting) return null;
  const given = new Set(state.given);
  return pending.some((p) => !given.has(p)) ? "auto" : null;
}

// Un échec (aucun résultat, ou un résultat refusé), ou un résultat écrit.
export const noteFailure = (c: ConsolidationControl | undefined): void => c?.update((s) => { s.failures += 1; });
export const noteSuccess = (c: ConsolidationControl | undefined): void => c?.update((s) => { s.failures = 0; });

// Le suivi de l'exécuteur qui tient la consolidation (hors de la liste des règles du tour : elle n'a pas de ticket). Elle est coupée
// comme une mission ordinaire dont la session n'avance plus, avec les délais des missions ordinaires (ceux d'une QA : rien à
// reprendre, personne à qui répondre) : une session partie (`exited`, `lost`) tout de suite ; finie ou inactive sans `done` ni
// `no-object` après `graceMs` ; en erreur ou bloquée sur son écran après `errorMs` ; `working` sans finir après `stalledMs`.
// Dans tous les cas le carnet ne change pas, l'échec est compté une fois (après la libération : une libération manquée n'en compte
// aucun, le tour suivant la retente) et l'exécuteur revient à la file. Les clones de la mission sont détachés et ne portent aucun
// commit : la couper ne perd rien. Rend vrai quand une consolidation tourne encore après ce suivi.
export async function watchConsolidation(a: {
  host: HostApi; held: { name: string; session: string }[]; control: ConsolidationControl; report: TickReport; now: number;
  graceMs: number; errorMs: number; stalledMs: number;
}): Promise<boolean> {
  const { host, control, report } = a;
  const ex = a.held[0];
  if (ex === undefined) {
    control.update((s) => { s.running = false; s.silentSince = null; s.silentKind = null; });
    return false;
  }
  const gone = ex.session === "exited" || ex.session === "lost";
  const kind: StuckKind | null = ex.session === "idle" || ex.session === "done" ? "quiet"
    : ex.session === "error" ? "error" : ex.session === "blocked" ? "blocked" : ex.session === "working" ? "working" : null;
  if (!gone && kind === null) {
    // En pause, inconnue : rien à couper.
    control.update((s) => { s.running = true; s.silentSince = null; s.silentKind = null; });
    return true;
  }
  if (!gone && kind !== null) {
    const was = control.read();
    const since = was.silentKind === kind && was.silentSince !== null ? was.silentSince : a.now;
    control.update((s) => { s.silentSince = since; s.silentKind = kind; });
    const delay = kind === "quiet" ? a.graceMs : kind === "working" ? a.stalledMs : a.errorMs;
    if (a.now - since < delay) {
      control.update((s) => { s.running = true; });
      return true;
    }
  }
  say(report, "notice", `notebook consolidation: its session on ${ex.name} ${gone ? `is ${ex.session}` : ex.session === "working" ? "has been working without finishing for too long" : ex.session === "idle" || ex.session === "done" ? "ended without a result" : `is ${ex.session} and nobody can answer it`}: counted as a failure, the notebook is unchanged`);
  try {
    await host.release(ex.name);
  } catch (e) {
    if (!(e instanceof HostError)) throw e;
    // Pas libéré : rien n'est compté, le tour suivant le retente.
    say(report, "host-error", `notebook consolidation: release of ${ex.name}: ${e.message}`);
    control.update((s) => { s.running = true; });
    return true;
  }
  noteFailure(control);
  control.update((s) => { s.running = false; s.silentSince = null; s.silentKind = null; });
  return false;
}

// --- l'index que la mission reçoit ----------------------------------------------------------------------------------------

const INDEX_MAX = 200;
const firstLine = (t: string): string => t.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== "" && !l.startsWith("#")) ?? "";

export async function ticketIndex(tickets: Connector): Promise<{ lines: IndexLine[]; repositories: string[] }> {
  const open = TICKET_STATUSES.filter((s) => s !== "done" && s !== "cancelled");
  const listed = (await tickets.listTickets({ status: [...open] })).tickets;
  const all = (await tickets.listTickets({})).tickets;
  return {
    lines: listed.slice(0, INDEX_MAX).map((t) => ({ id: t.id, title: t.title, line: firstLine(t.description) })),
    repositories: [...new Set(all.flatMap((t) => t.repositories.map((r) => r.name)))].sort(),
  };
}

// Les briefs du dossier des briefs (un titre et une ligne chacun) ; sans dossier, aucun. Rien n'est lu au-delà de 4 Kio par fichier.
export function briefIndex(store: string | null): IndexLine[] {
  if (store === null) return [];
  const out: IndexLine[] = [];
  const walk = (rel: string, depth: number): void => {
    let names: string[];
    try {
      names = readdirSync(join(store, rel)).sort();
    } catch {
      return;
    }
    for (const n of names) {
      if (out.length >= INDEX_MAX || n.startsWith(".")) continue;
      const path = rel === "" ? n : `${rel}/${n}`;
      try {
        const st = statSync(join(store, path));
        if (st.isDirectory()) {
          if (depth < 2) walk(path, depth + 1);
        } else if (st.isFile() && n.endsWith(".md")) {
          const fd = openSync(join(store, path), "r");
          try {
            const buf = Buffer.alloc(4096);
            const text = buf.subarray(0, readSync(fd, buf, 0, buf.length, 0)).toString("utf8");
            const heading = text.split(/\r?\n/).find((l) => l.startsWith("# "));
            out.push({ id: path, title: heading === undefined ? n : heading.slice(2), line: firstLine(text) });
          } finally {
            closeSync(fd);
          }
        }
      } catch {
        // Un fichier illisible n'est pas dans l'index.
      }
    }
  };
  walk("", 0);
  return out;
}

// --- le départ ------------------------------------------------------------------------------------------------------------

// Assigne la consolidation au premier exécuteur de `free` qui la prend (une préparation de clone qui échoue l'envoie au suivant,
// comme une QA). Vrai quand elle est partie. Un refus de l'hôte devient une ligne du tour et n'est retenté qu'après `retryMs`.
export async function startConsolidation(a: {
  tickets: Connector; host: HostApi; notebook: Notebook; control: ConsolidationControl; store: string | null;
  free: string[]; failed: Failed; report: TickReport; now: number; retryMs: number;
}): Promise<boolean> {
  const { host, notebook, control, report } = a;
  let mission: MissionSpec;
  // Elle ne peut pas partir : dit tel quel, sous un code fermé ; le prochain essai n'est qu'après `retryMs` (rien ne change plus vite).
  const blockedBy = (code: ConsolidationBlock): false => {
    say(report, "notice", `notebook consolidation: it cannot start (${code})`);
    control.update((s) => { s.blocked = code; s.retryAt = a.now + a.retryMs; });
    return false;
  };
  try {
    const { lines, repositories } = await ticketIndex(a.tickets);
    const repository = repositories[0];
    if (repository === undefined) return blockedBy("no-repository");
    const briefs = briefIndex(a.store);
    // Toujours une consigne qui tient, sauf si le carnet dépasse les bornes de l'hôte ou que même la plus réduite est trop longue :
    // un code fermé que la lecture du carnet rend (T-137).
    const plan = planConsolidation(notebook, { tickets: lines, briefs }, repositories, INSTRUCTION_MAX);
    if (!plan.ok) return blockedBy(plan.code);
    control.update((s) => { s.blocked = null; });
    const c = plan.consolidation, instruction = plan.instruction;
    if (plan.reduction.titleOnly || plan.reduction.summarized.length > 0 || plan.reduction.indexes !== "full" || c.waiting > 0) {
      say(report, "notice", "notebook consolidation: its instruction was reduced to fit (retained subjects by title, older subjects in summary, indexes, then fewer pending observations)");
    }
    mission = {
      kind: "consolidate", ticket: "", subtask: CONSOLIDATE_SUBTASK, repository, branch: "", base: "", instruction,
      files: { spec: null, answers: null, split: null }, briefs: [], consolidation: c.frame,
    };
  } catch (e) {
    say(report, "internal", `notebook consolidation: its instruction could not be built: ${describe(e)}`);
    control.update((s) => { s.retryAt = a.now + a.retryMs; });
    return false;
  }
  for (;;) {
    const to = a.free.shift();
    if (to === undefined) return false;
    try {
      await host.assign(to, mission);
    } catch (e) {
      if (e instanceof HostTimeout) a.failed.add(unansweredBy(to));
      if (e instanceof HostError && isReadRefusal(e.message)) {
        a.failed.readRefusal(to);
        continue;
      }
      if (e instanceof HostError && isPrepareFailure(e.message)) {
        a.failed.fault(to, e.message);
        continue;
      }
      // T-184 : l'exécuteur n'est pas prêt (à refaire, en reconstruction) : la consolidation passe au suivant, sans problème.
      if (e instanceof HostError && isNotReadyRefusal(e.code)) {
        a.failed.notReady.add(to);
        continue;
      }
      say(report, "host-error", `notebook consolidation: assign to ${to}: ${describe(e)}`);
      control.update((s) => { s.retryAt = a.now + a.retryMs; });
      return false;
    }
    a.failed.succeeded(to);
    control.update((s) => { s.requested = null; s.given = mission.consolidation!.pending; s.running = true; });
    say(report, "notice", `notebook consolidation: started on ${to} (${mission.consolidation!.pending.length} observations)`);
    return true;
  }
}
