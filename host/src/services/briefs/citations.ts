// `briefs.citations` (T-215.1, capacité `briefs.citations`) : dans un jeu de briefs, quelles entrées d'autres entrées du même jeu citent,
// par leur nom de fichier. Une entrée est un fichier à la racine du jeu, ou un dossier de la racine (son nom, avec la barre finale).
//
// Le texte d'un brief est une donnée : il n'est jamais un motif, une commande ni un chemin. On ne cherche que les noms d'entrées du jeu
// (une trie construite depuis la liste des entrées, parcourue une fois sur chaque texte) ; la réponse ne porte que des noms de cette liste,
// jamais un bout de texte. Rien n'est gardé : chaque appel recalcule, en une passe, sur les fichiers que `brief.read` montre déjà.
// Les bornes sont dures : au-delà, la réponse est « non calculé » avec sa raison, jamais un calcul partiel.
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isBriefPath } from "../../../../shared/src/ticket/brief-links.ts";
import { readStoreFile } from "./store.ts";

export const CITATION_BOUNDS = {
  entries: 500, // entrées à la racine du jeu
  files: 2000, // fichiers du jeu (listés, lus ou non)
  fileBytes: 262_144, // un fichier plus gros n'est pas lu (une image, un export) : il ne cite personne, il peut être cité
  totalBytes: 8_388_608, // texte lu en tout
  work: 100_000_000, // pas de la recherche, pour qu'un texte et des noms hostiles ne l'allongent pas
  names: 50, // noms rendus par entrée citée (`count` dit le vrai nombre)
};

export type CitationsNotComputed = "entries" | "files" | "bytes" | "work";
export type CitationsResult =
  | { set: string; computed: true; cited: { entry: string; by: string[]; count: number }[]; skipped: number }
  | { set: string; computed: false; reason: CitationsNotComputed };

type Node = { next: Map<string, Node>; entry: string | null };
const node = (): Node => ({ next: new Map(), entry: null });

// Un caractère qui peut continuer un nom de fichier : un nom trouvé au milieu d'un autre (`b.md` dans `ab.md`) n'est pas cité.
const NAME_CHAR = /[A-Za-z0-9_-]/;
const before = (c: string | undefined) => c === undefined || !(NAME_CHAR.test(c) || c === "." || c === "/");
// Après un nom de fichier : pas de suite de nom, et un point n'en fait pas partie s'il ne mène qu'à la fin d'une phrase (`a.md.` mais pas `a.md.bak`).
const after = (t: string, i: number) => {
  const c = t[i];
  if (c === undefined) return true;
  if (NAME_CHAR.test(c)) return false;
  return c !== "." || t[i + 1] === undefined || !NAME_CHAR.test(t[i + 1]!);
};

const decode = (b: Buffer): string | null => {
  if (b.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b);
  } catch {
    return null;
  }
};

export function readCitations(store: string, set: string): CitationsResult {
  const none = (reason: CitationsNotComputed): CitationsResult => ({ set, computed: false, reason });
  const B = CITATION_BOUNDS;
  // Les entrées et les fichiers de chacune : jamais un lien (ni suivi ni listé), jamais `.forge`.
  const files = new Map<string, { path: string; bytes: number }[]>();
  let count = 0;
  const walk = (dir: string, rel: string, entry: string | null): CitationsNotComputed | null => {
    for (const name of readdirSync(dir)) {
      if (rel === "" && name === ".forge") continue;
      const path = rel === "" ? name : `${rel}/${name}`;
      const st = lstatSync(join(dir, name));
      const e = entry ?? (st.isDirectory() ? `${name}/` : name);
      if (st.isDirectory()) {
        if (++count > B.files) return "files"; // un dossier compte comme un fichier : un jeu de dossiers vides est borné aussi
        if (entry === null) {
          if (!isBriefPath(name)) continue;
          if (!files.has(e) && files.size >= B.entries) return "entries";
          if (!files.has(e)) files.set(e, []);
        }
        const r = walk(join(dir, name), path, e);
        if (r !== null) return r;
      } else if (st.isFile() && isBriefPath(path)) {
        if (++count > B.files) return "files";
        if (entry === null) {
          if (!files.has(e) && files.size >= B.entries) return "entries";
          if (!files.has(e)) files.set(e, []);
        }
        files.get(e)!.push({ path, bytes: st.size });
      }
    }
    return null;
  };
  const over = walk(join(store, set), "", null);
  if (over !== null) return none(over);

  const root: Node = node();
  for (const entry of files.keys()) {
    let n = root;
    for (const ch of entry) {
      let m = n.next.get(ch);
      if (m === undefined) n.next.set(ch, (m = node()));
      n = m;
    }
    n.entry = entry;
  }

  const citedBy = new Map<string, Set<string>>();
  let total = 0;
  let work = 0;
  let skipped = 0;
  for (const [citer, list] of files) {
    for (const f of list) {
      if (f.bytes > B.fileBytes) {
        skipped++;
        continue;
      }
      total += f.bytes;
      if (total > B.totalBytes) return none("bytes");
      let text: string | null;
      try {
        text = decode(readStoreFile(store, `${set}/${f.path}`));
      } catch {
        text = null; // un fichier qui a changé depuis la liste : il ne cite personne
      }
      if (text === null) continue;
      for (let i = 0; i < text.length; i++) {
        if (!before(text[i - 1])) continue;
        let n: Node | undefined = root;
        for (let j = i; n !== undefined && j <= text.length; j++) {
          if (++work > B.work) return none("work");
          if (n.entry !== null && n.entry !== citer && (n.entry.endsWith("/") || after(text, j))) {
            const s = citedBy.get(n.entry) ?? new Set<string>();
            s.add(citer);
            citedBy.set(n.entry, s);
          }
          n = j < text.length ? n.next.get(text[j]!) : undefined;
        }
      }
    }
  }

  const cited = [...citedBy]
    .map(([entry, by]) => ({ entry, all: [...by].sort() }))
    .sort((a, b) => (a.entry < b.entry ? -1 : a.entry > b.entry ? 1 : 0))
    .map(({ entry, all }) => ({ entry, by: all.slice(0, B.names), count: all.length }));
  return { set, computed: true, cited, skipped };
}
