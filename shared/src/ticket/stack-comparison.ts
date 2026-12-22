// Ce que l'hôte dit d'un replacement (T-118) : la pile d'avant et celle d'après, comparées commit par commit,
// par le programme, sur les miroirs, sans agent. Rien de ce qu'un agent dit de son rebase n'y entre.
//
// « Identique » : le même changement, ligne pour ligne (lignes ajoutées et retirées comparées octet pour octet,
// espaces et fins de ligne compris, sans numéros de ligne ni lignes de contexte), mêmes fichiers, mêmes modes,
// même auteur, même date d'auteur, même message. Tout commit dont l'identité n'est pas prouvée est « changé » ;
// un commit ajouté ou retiré est un commit changé.
//
// `unknown` : l'hôte n'a pas su établir la liste (un objet absent, un git qui échoue, une pile trop grande).
// L'orchestrateur le lit comme « QA entière » : un doute vaut le chemin long.
export const COMPARISON_MAX_CHANGED = 100;
export const COMPARISON_MAX_FILES = 2000;

export type ChangedCommit = {
  // `changed` : le commit existe des deux côtés mais son contenu, son message ou son auteur diffère ;
  // `added` : un commit de la pile d'après sans équivalent avant ; `removed` : un commit d'avant sans équivalent après
  // (retiré, ou coupé : les morceaux d'un commit coupé sont `added`).
  change: "changed" | "added" | "removed";
  old: string | null;
  new: string | null;
  subject: string;
  // Les fichiers du commit, côté d'après (côté d'avant pour un commit retiré), sans doublon, triés.
  files: string[];
};

export type StackComparison =
  | {
    kind: "known";
    // Les commits de la pile d'avant et d'après (hors la base), et ceux rejoués à l'identique.
    before: number; after: number; identical: number;
    changed: ChangedCommit[];
    // Les fichiers que la pile (avant ou après) change et que la base a changés en arrivant, triés.
    shared: string[];
  }
  | { kind: "unknown"; reason: string };

const isStr = (x: unknown): x is string => typeof x === "string";
const isSha = (x: unknown): x is string => isStr(x) && /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(x);

// Lecture stricte de ce que l'hôte rend : toute autre forme est refusée (null) et l'appelant prend le chemin long.
export function parseStackComparison(x: unknown): StackComparison | null {
  const o = x as Record<string, unknown> | null;
  if (typeof o !== "object" || o === null || Array.isArray(o)) return null;
  const keys = (want: string[]) => Object.keys(o).sort().join() === want.sort().join();
  if (o.kind === "unknown") return keys(["kind", "reason"]) && isStr(o.reason) ? { kind: "unknown", reason: o.reason } : null;
  if (o.kind !== "known" || !keys(["after", "before", "changed", "identical", "kind", "shared"])) return null;
  const n = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
  if (!n(o.before) || !n(o.after) || !n(o.identical) || !Array.isArray(o.changed) || !Array.isArray(o.shared)) return null;
  if (!o.shared.every(isStr)) return null;
  const changed: ChangedCommit[] = [];
  for (const c of o.changed as unknown[]) {
    const e = c as Record<string, unknown> | null;
    if (typeof e !== "object" || e === null || Object.keys(e).sort().join() !== "change,files,new,old,subject") return null;
    if (e.change !== "changed" && e.change !== "added" && e.change !== "removed") return null;
    if (!(e.old === null || isSha(e.old)) || !(e.new === null || isSha(e.new)) || !isStr(e.subject)) return null;
    if (!Array.isArray(e.files) || !e.files.every(isStr)) return null;
    // La forme dit le genre : ajouté sans commit d'après, retiré sans commit d'avant, changé sans l'un des deux, sont refusés.
    if (e.change === "added" ? e.new === null || e.old !== null : e.change === "removed" ? e.old === null || e.new !== null : e.old === null || e.new === null) return null;
    changed.push(e as unknown as ChangedCommit);
  }
  return { kind: "known", before: o.before, after: o.after, identical: o.identical, changed, shared: o.shared as string[] };
}
