// Ce qu'est un brief dans un jeu (T-36) : une entrée du jeu, pas le jeu. Une entrée est un fichier à la
// racine du jeu, ou un sous-dossier de la racine avec son texte principal et ses annexes. Le jeu ne sert
// qu'au regroupement. Une seule logique, lue par la console et `forge briefs` (les consignes du Pilote la
// disent, T-36.3) ; aucun réglage ni fichier de description : la forme du dossier suffit.
//
// Pure : des chemins et des tailles (ce que `brief.read <jeu>` rend), jamais un fichier.

export type BriefFile = { path: string; bytes: number; text: boolean };

export type BriefEntry = {
  // Le nom de l'entrée : un fichier de la racine, ou un sous-dossier (sans barre).
  name: string;
  kind: "file" | "folder";
  // Tous ses fichiers, chemins relatifs au jeu.
  files: BriefFile[];
  // Le chemin (relatif au jeu) de son texte principal ; null pour un dossier où aucun ne se reconnaît.
  main: string | null;
  // Les autres fichiers, chemins relatifs au jeu : à lire, jamais à découper en tickets.
  annexes: string[];
};

const MARKDOWN = /\.(md|markdown)$/i;

/**
 * Le texte principal d'un dossier, d'après les fichiers de sa racine seulement (jamais ceux de ses sous-dossiers) :
 * `brief.md`, sinon `README.md` (sans tenir compte de la casse), sinon le seul markdown de la racine. Plusieurs
 * markdown sans l'un de ces deux noms, aucun, ou un fichier qui n'est pas du texte : null, rien ne se devine.
 * `files` : ceux du dossier, chemins relatifs à lui.
 */
export function mainText(files: readonly BriefFile[]): string | null {
  const root = files.filter((f) => f.text && !f.path.includes("/") && MARKDOWN.test(f.path));
  for (const name of ["brief.md", "readme.md"]) {
    const found = root.find((f) => f.path.toLowerCase() === name);
    if (found) return found.path;
  }
  return root.length === 1 ? root[0]!.path : null;
}

/** Le nom de l'entrée qui tient un chemin du jeu : son premier segment (le fichier lui-même à la racine). */
export function entryName(path: string): string {
  const cut = path.indexOf("/");
  return cut === -1 ? path : path.slice(0, cut);
}

/** Les entrées d'un jeu, d'après ses fichiers (`brief.read <jeu>`), par nom. Un dossier sans fichier n'en a pas. */
export function briefEntries(files: readonly BriefFile[]): BriefEntry[] {
  const byName = new Map<string, BriefFile[]>();
  for (const f of files) byName.set(entryName(f.path), [...(byName.get(entryName(f.path)) ?? []), f]);
  return [...byName.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([name, mine]) => {
    if (mine.length === 1 && mine[0]!.path === name) return { name, kind: "file" as const, files: mine, main: name, annexes: [] };
    const sorted = [...mine].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const inside = mainText(sorted.map((f) => ({ ...f, path: f.path.slice(name.length + 1) })));
    const main = inside === null ? null : `${name}/${inside}`;
    return { name, kind: "folder" as const, files: sorted, main, annexes: sorted.map((f) => f.path).filter((p) => p !== main) };
  });
}

export type EntryState = "none" | "open" | "done";

type Citing = { status: string; paths: readonly string[] };

/** Les tickets qui citent cette entrée : un chemin dans un sous-dossier compte pour le sous-dossier. Chemins : `<jeu>/<chemin>`. */
export function ticketsOfEntry<T extends Citing>(set: string, name: string, tickets: readonly T[]): T[] {
  return tickets.filter((t) => t.paths.some((p) => p.startsWith(`${set}/`) && entryName(p.slice(set.length + 1)) === name));
}

/** Où en est une entrée, d'après ses tickets seuls : aucun, un en cours, ou tous terminés (faits ou annulés). */
export function entryState(set: string, name: string, tickets: readonly Citing[]): EntryState {
  const mine = ticketsOfEntry(set, name, tickets);
  if (mine.length === 0) return "none";
  return mine.every((t) => t.status === "done" || t.status === "cancelled") ? "done" : "open";
}

/** Les tickets d'un jeu dont l'entrée n'y est plus (brief renommé ou retiré), avec le nom d'entrée cité. */
export function orphanTickets<T extends Citing>(set: string, entries: readonly BriefEntry[], tickets: readonly T[]): { ticket: T; entry: string }[] {
  const known = new Set(entries.map((e) => e.name));
  return tickets.flatMap((ticket) => {
    const gone = new Set(ticket.paths.filter((p) => p.startsWith(`${set}/`)).map((p) => entryName(p.slice(set.length + 1))).filter((n) => !known.has(n)));
    return [...gone].map((entry) => ({ ticket, entry }));
  });
}
