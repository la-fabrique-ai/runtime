// Ce que l'approbation d'une version du plan d'un ticket lancé fait (T-164), calculé du seul texte fermé que le poste
// lit : le sort de chaque item (`fate`, `subtask`), les sous-tâches du ticket et son état. Aucun texte d'agent n'entre
// ici : le titre ou le texte d'un item ne se lit jamais, et ce qui sort est des nombres, des identifiants validés et des
// drapeaux. Les mots (de chaque sort, du résumé) sont une table fixe, choisie par l'écran qui parle.
import { isSubtaskId } from "./model.ts";

export type PlanFate = "keep" | "redo" | "remove";
/** Le sort d'un item tel que l'humain le lit : « new » est l'item sans sous-tâche d'un changement ouvert. */
export type ItemFate = PlanFate | "new";
export type PlanItem = { subtask?: string; fate?: PlanFate };
export type PlanSubtask = {
  id: string; repository: string; position: number; status: string; kind: string; fixes: string | null; branch: string | null;
  runs?: { endedAt: string | null }[];
};

/** Les états d'un ticket lancé (la sous-tâche 1 d'un changement ne s'ouvre qu'à partir d'eux). */
export const STARTED_STATUSES = ["dev", "qa", "human-review", "pr-review"] as const;
export const isStarted = (status: string): boolean => (STARTED_STATUSES as readonly string[]).includes(status);
// Un ticket qui repasse en développement quand son plan change : ni « dev » (il y est), ni avant le départ.
const PAST_DEV = new Set(["qa", "human-review", "pr-review"]);

/** Une version dit des sorts quand au moins un de ses items en porte un (sans la capacité de l'hôte, aucun n'en porte). */
export const carriesFates = (items: readonly PlanItem[] | null | undefined): boolean => (items ?? []).some((i) => i.fate !== undefined);

/**
 * Le sort d'un item, ou null quand il n'en dit pas : un item sans `subtask` ni `fate` est « nouvelle » seulement quand un
 * changement est ouvert (avant le départ, l'absence est l'état normal d'une version) ; l'un des deux seul n'a pas de sort.
 */
export function fateOf(item: PlanItem, changeOpen: boolean): ItemFate | null {
  if (item.subtask !== undefined && item.fate !== undefined) return isSubtaskId(item.subtask) ? item.fate : null;
  if (item.subtask === undefined && item.fate === undefined) return changeOpen ? "new" : null;
  return null;
}

export type Commits = "yes" | "unknown";
export type PlanSummary = {
  /** Un nombre de sous-tâches par sort. */
  counts: Record<ItemFate, number>;
  /** Les sous-tâches refaites ou retirées dont une mission en cours sera arrêtée, et celles de leurs correctifs. */
  stopped: string[];
  /** Pour chaque sous-tâche refaite ou retirée : « yes » (terminée ou avec une branche) ou « unknown ». Jamais « aucun ». */
  commits: { subtask: string; commits: Commits }[];
  /** Une retirée avec des commits, sous une gardée du même dépôt, plus haute dans la pile et non annulée. */
  removedUnderKept: { removed: string; kept: string }[];
  /** Le ticket repasse en développement (un plan qui refait, retire ou ajoute, ticket en QA ou en revue). */
  backToDevelopment: boolean;
  /** Une confirmation de plus est due : un retrait, un refait ou une mission arrêtée. */
  needsConfirmation: boolean;
};

// Une mission en cours : une exécution sans fin, ou le statut « in-dev ».
const running = (s: PlanSubtask): boolean => s.status === "in-dev" || (s.runs ?? []).some((r) => r.endedAt === null);
// A déjà des commits : oui pour une sous-tâche terminée ou qui a une branche ; les autres, on ne sait pas.
const commitsOf = (s: PlanSubtask | undefined): Commits => (s !== undefined && (s.status === "done" || s.branch !== null) ? "yes" : "unknown");

/** Le résumé d'une version du plan : `items` (ceux de la version), `subtasks` (celles du ticket), `status` (celui du ticket). */
export function summarizePlan(items: readonly PlanItem[], subtasks: readonly PlanSubtask[], status: string, changeOpen: boolean): PlanSummary {
  const counts: Record<ItemFate, number> = { keep: 0, redo: 0, remove: 0, new: 0 };
  const byId = new Map(subtasks.map((s) => [s.id, s]));
  const redone: string[] = [];
  const removed: string[] = [];
  const kept: string[] = [];
  for (const it of items) {
    const f = fateOf(it, changeOpen);
    if (f === null) continue;
    counts[f]++;
    if (it.subtask === undefined || !isSubtaskId(it.subtask)) continue;
    (f === "redo" ? redone : f === "remove" ? removed : f === "keep" ? kept : []).push(it.subtask);
  }
  const changed = [...redone, ...removed];
  const stopped: string[] = [];
  for (const id of changed) {
    for (const s of subtasks) {
      if ((s.id === id || (s.kind === "fix" && s.fixes === id)) && running(s) && !stopped.includes(s.id)) stopped.push(s.id);
    }
  }
  const removedUnderKept: PlanSummary["removedUnderKept"] = [];
  for (const id of removed) {
    const r = byId.get(id);
    if (r === undefined || commitsOf(r) !== "yes") continue;
    for (const k of kept) {
      const s = byId.get(k);
      if (s !== undefined && s.repository === r.repository && s.position > r.position && s.status !== "cancelled") removedUnderKept.push({ removed: id, kept: k });
    }
  }
  const changes = counts.redo + counts.remove + counts.new > 0;
  return {
    counts,
    stopped,
    commits: changed.map((subtask) => ({ subtask, commits: commitsOf(byId.get(subtask)) })),
    removedUnderKept,
    backToDevelopment: PAST_DEV.has(status) && changes,
    needsConfirmation: counts.redo + counts.remove > 0 || stopped.length > 0,
  };
}

/** Les écrans qui montrent un plan : chacun a ses mots, dans la même forme. */
export type PlanSurface = "loop" | "ticket" | "console";
type Words = {
  fate: Record<ItemFate, string>;
  subtask: (id: string) => string;
  counts: (c: Record<ItemFate, number>) => string;
  stopped: (ids: string[]) => string;
  commits: (yes: string[], unknown: string[]) => string[];
  underKept: (removed: string, kept: string) => string;
  backToDevelopment: string;
  keepsOnly: string;
};
const COUNT_ORDER: ItemFate[] = ["keep", "redo", "remove", "new"];
const COUNT_WORD: Record<ItemFate, string> = { keep: "kept", redo: "to redo", remove: "removed", new: "new" };
const WORDS_LOOP: Words = {
  fate: { keep: "kept", redo: "to redo", remove: "removed", new: "new" },
  subtask: (id) => `sub-task ${id}`,
  counts: (c) => COUNT_ORDER.filter((f) => c[f] > 0).map((f) => `${c[f]} ${COUNT_WORD[f]}`).join(", "),
  stopped: (ids) => `the mission under way is stopped on: ${ids.join(", ")}`,
  commits: (yes, unknown) => [
    ...(yes.length > 0 ? [`already has commits: ${yes.join(", ")}`] : []),
    ...(unknown.length > 0 ? [`commits unknown (not finished, no branch yet): ${unknown.join(", ")}`] : []),
  ],
  underKept: (removed, kept) => `${removed} is removed with its commits under ${kept}, which is kept: those commits stay in the branch of ${kept} and ship with it`,
  backToDevelopment: "the ticket goes back to development and passes a whole QA",
  keepsOnly: "nothing is stopped or removed",
};
// La console parle français (T-164.2) : mêmes phrases, mêmes données, d'autres mots.
const FR_COUNT_WORD: Record<ItemFate, string> = { keep: "gardée", redo: "à refaire", remove: "retirée", new: "nouvelle" };
const FR_COUNT_PLURAL: Record<ItemFate, string> = { keep: "gardées", redo: "à refaire", remove: "retirées", new: "nouvelles" };
const frList = (ids: string[]) => ids.join(", ");
const WORDS_CONSOLE: Words = {
  fate: FR_COUNT_WORD,
  subtask: (id) => `sous-tâche ${id}`,
  counts: (c) => COUNT_ORDER.filter((f) => c[f] > 0).map((f) => `${c[f]} ${c[f] > 1 ? FR_COUNT_PLURAL[f] : FR_COUNT_WORD[f]}`).join(", "),
  stopped: (ids) => `la mission en cours est arrêtée sur : ${frList(ids)}`,
  commits: (yes, unknown) => [
    ...(yes.length > 0 ? [`a déjà des commits : ${frList(yes)}`] : []),
    ...(unknown.length > 0 ? [`commits inconnus (pas terminée, pas encore de branche) : ${frList(unknown)}`] : []),
  ],
  underKept: (removed, kept) => `${removed} est retirée avec ses commits sous ${kept}, qui est gardée : ces commits restent dans la branche de ${kept} et partent avec elle`,
  backToDevelopment: "le ticket repasse en développement et passe une QA entière",
  keepsOnly: "rien n’est arrêté ni retiré",
};
/** La table fixe, par écran : un mot ou une phrase de plus se range ici, jamais dans le code qui les montre. */
export const PLAN_WORDS: Record<PlanSurface, Words> = { loop: WORDS_LOOP, ticket: WORDS_LOOP, console: WORDS_CONSOLE };

/** Les mots du sort d'un item. */
export const fateWord = (surface: PlanSurface, fate: ItemFate): string => PLAN_WORDS[surface].fate[fate];

/** La ligne « sous-tâche et sort » d'un item, hors de son texte : null quand l'item ne dit aucun sort. */
export function itemFateLine(surface: PlanSurface, item: PlanItem, changeOpen: boolean): string | null {
  const f = fateOf(item, changeOpen);
  if (f === null) return null;
  const w = PLAN_WORDS[surface];
  return f === "new" || item.subtask === undefined ? w.fate[f] : `${w.subtask(item.subtask)}: ${w.fate[f]}`;
}

/** Les phrases du résumé, une par ligne, ce que l'approbation fait ; rien d'un texte d'agent. */
export function summaryLines(surface: PlanSurface, s: PlanSummary): string[] {
  const w = PLAN_WORDS[surface];
  const out = [w.counts(s.counts)];
  if (s.stopped.length > 0) out.push(w.stopped(s.stopped));
  out.push(...w.commits(s.commits.filter((c) => c.commits === "yes").map((c) => c.subtask), s.commits.filter((c) => c.commits === "unknown").map((c) => c.subtask)));
  for (const u of s.removedUnderKept) out.push(w.underKept(u.removed, u.kept));
  if (s.backToDevelopment) out.push(w.backToDevelopment);
  if (!s.needsConfirmation && !s.backToDevelopment) out.push(w.keepsOnly);
  return out;
}

/** Le libellé du oui de la confirmation : le résumé, sur une ligne. */
export const confirmText = (surface: PlanSurface, s: PlanSummary, version: number): string => `Approve the split, version ${version}: ${summaryLines(surface, s).join("; ")}`;
