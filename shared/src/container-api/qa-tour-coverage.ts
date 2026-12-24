// Ce que le ticket change et qu'aucune étape de la visite ne couvre (T-156), calculé par morceau de diff et jamais d'après la QA.
// Une fonction pure : l'hôte lui donne ce que git a dit (`git diff --raw -z --no-renames` et `git diff -U0 --no-renames`), elle rend
// ce qui reste. Aucun renommage n'y existe (`--no-renames`) : un renommé est une suppression plus un ajout, que deux chemins couvrent.
//
// La règle de couverture :
// - un fichier cité sans plage couvre tous ses morceaux ;
// - un fichier cité avec des plages couvre les morceaux dont toutes les lignes de la version finale sont dans l'union des plages ;
// - un morceau de pure suppression (aucune ligne dans la version finale) est couvert par une plage qui touche sa position (la ligne
//   qui précède la suppression, ou celle qui la suit), ou par le fichier entier ;
// - un fichier sans morceau de lignes (ajouté vide, supprimé, binaire, changement de mode, lien symbolique, sous-module) ne se couvre
//   que par son chemin, sans plage.
import type { TourRange } from "./qa-tour.ts";

export type Hunk = { newStart: number; newCount: number };
// `kind` : le genre du changement d'après git (A ajouté, D supprimé, M modifié, T changement de genre) ; `mode` : le mode de la version finale
// (ou de l'ancienne pour une suppression). `binary` : git n'a pas de lignes à montrer.
export type FileChange = { path: string; status: string; mode: string; binary: boolean; hunks: Hunk[] };
// Ce qui manque, pour dire exactement à la QA quoi couvrir : un fichier entier (`whole`), des lignes de la version finale (`lines`), ou
// une suppression après une ligne (`removedAfter`, 0 : en tête de fichier).
export type Missing = { path: string; whole?: true; lines?: TourRange; removedAfter?: number };

const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

// `raw` : la sortie de `git diff --raw -z --no-renames` ; `patch` : celle de `git diff -U0 --no-renames --no-color` des mêmes commits.
// Les sections du patch suivent l'ordre des fichiers du `--raw` (git trie les deux par chemin) : le nombre doit être le même, sinon
// l'hôte ne sait pas lire le diff et le dit (jamais un diff deviné).
export function parseDiff(raw: string, patch: string): FileChange[] {
  const parts = raw.split("\0");
  const files: FileChange[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const head = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])\d*$/.exec(parts[i]!);
    const path = parts[i + 1]!;
    if (head === null || path === "") throw new Error("a line of git diff --raw is not readable");
    const status = head[3]!;
    files.push({ path, status, mode: status === "D" ? head[1]! : head[2]!, binary: false, hunks: [] });
  }
  if (parts.at(-1) !== "") throw new Error("git diff --raw does not end on a separator");
  const sections = patch.split(/^diff --git /m).slice(1);
  // Un changement de genre (T : un fichier ordinaire qui devient un lien, ou l'inverse) donne deux sections, la suppression de
  // l'ancien puis l'ajout du nouveau : seule la seconde dit la version finale.
  const expected = files.reduce((n, f) => n + (f.status === "T" ? 2 : 1), 0);
  if (sections.length !== expected) throw new Error(`git diff gave ${sections.length} patches for ${files.length} files`);
  let at = 0;
  for (const f of files) {
    if (f.status === "T") at++;
    for (const line of sections[at++]!.split("\n")) {
      if (line.startsWith("Binary files ") || line.startsWith("GIT binary patch")) { f.binary = true; continue; }
      const h = HUNK.exec(line);
      if (h !== null) f.hunks.push({ newStart: Number(h[1]), newCount: h[2] === undefined ? 1 : Number(h[2]) });
    }
  }
  return files;
}

// Un mode qui n'est pas un fichier ordinaire : un lien symbolique (120000) ou un sous-module (160000) ne se cite jamais.
export const isRegularMode = (mode: string): boolean => mode === "100644" || mode === "100755";

// Les plages d'un fichier, fusionnées (deux plages qui se touchent n'en font qu'une).
function merge(ranges: TourRange[]): TourRange[] {
  const sorted = [...ranges].sort((a, b) => a.from - b.from || a.to - b.to);
  const out: TourRange[] = [];
  for (const r of sorted) {
    const last = out.at(-1);
    if (last !== undefined && r.from <= last.to + 1) last.to = Math.max(last.to, r.to);
    else out.push({ ...r });
  }
  return out;
}

// `cited` : par chemin, `null` pour un fichier cité entier (au moins une fois sans plage), sinon l'union de ses plages.
export type Citations = Map<string, TourRange[] | null>;
export function citationsOf(files: Iterable<{ path: string; ranges?: TourRange[] }>): Citations {
  const out: Citations = new Map();
  for (const f of files) {
    const had = out.get(f.path);
    if (had === null) continue;
    if (f.ranges === undefined || f.ranges.length === 0) { out.set(f.path, null); continue; }
    out.set(f.path, [...(had ?? []), ...f.ranges]);
  }
  for (const [p, r] of out) if (r !== null) out.set(p, merge(r));
  return out;
}

export function uncovered(changes: readonly FileChange[], cited: Citations): Missing[] {
  const out: Missing[] = [];
  for (const c of changes) {
    const got = cited.get(c.path);
    if (got === null) continue;
    // Sans lignes à montrer (binaire, supprimé, mode, lien, sous-module, ajout vide) ou jamais cité : le chemin seul couvre.
    const ranged = c.hunks.length > 0 && !c.binary && c.status !== "D" && isRegularMode(c.mode);
    if (!ranged) { out.push({ path: c.path, whole: true }); continue; }
    if (got === undefined) {
      for (const h of c.hunks) out.push(missingOf(c.path, h));
      continue;
    }
    for (const h of c.hunks) {
      const hit = h.newCount > 0
        ? got.some((r) => r.from <= h.newStart && r.to >= h.newStart + h.newCount - 1)
        : got.some((r) => r.from <= h.newStart + 1 && r.to >= h.newStart);
      if (!hit) out.push(missingOf(c.path, h));
    }
  }
  return out;
}

const missingOf = (path: string, h: Hunk): Missing =>
  h.newCount > 0 ? { path, lines: { from: h.newStart, to: h.newStart + h.newCount - 1 } } : { path, removedAfter: h.newStart };

// Ce qui manque, en une ligne par élément, dans l'ordre : ce que la QA lit pour compléter.
export const describeMissing = (m: Missing): string =>
  m.whole === true ? `${m.path} (the whole file: cite its path without ranges; a symbolic link or a submodule cannot be cited, forge puts it in its last step)`
    : m.lines !== undefined ? `${m.path} lines ${m.lines.from}-${m.lines.to}`
      : `${m.path} (lines removed after line ${m.removedAfter})`;

// Les fichiers d'une étape que le programme fait pour ranger ce qui manque : un fichier cité entier quand une suppression ou un
// fichier sans lignes y manque, sinon les plages manquantes.
export function filesOfMissing(missing: readonly Missing[]): { path: string; ranges?: TourRange[] }[] {
  const by = new Map<string, { whole: boolean; ranges: TourRange[] }>();
  for (const m of missing) {
    const e = by.get(m.path) ?? by.set(m.path, { whole: false, ranges: [] }).get(m.path)!;
    if (m.lines !== undefined) e.ranges.push(m.lines); else e.whole = true;
  }
  return [...by].map(([path, e]) => (e.whole ? { path } : { path, ranges: merge(e.ranges) }));
}
