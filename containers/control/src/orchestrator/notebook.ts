// Le carnet de l'orchestrateur (T-113) : un fichier JSON par entrée, dans `notebook/` de l'état de l'orchestrateur
// (`/var/lib/forge-orch/state`, un dossier de l'hôte que seul l'orchestrateur écrit : monté dans aucune instance
// d'agent ni dans le contrôle du Pilote, et pris par une sauvegarde de l'état de la forge). Aucun agent n'y écrit :
// ce qui y arrive est un texte d'agent que l'hôte a vérifié au `done`, et que `cleanObservation` borne encore ici.
//
// Un fichier par entrée, nommé par son identifiant : écrire deux fois le même identifiant n'écrit rien de plus
// (un rapport rejoué, une conversion rejouée), et un arrêt au milieu d'une écriture ne laisse jamais une entrée
// à moitié écrite (un temporaire du même dossier, puis rename).
import { chmodSync, closeSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { isEntryId, parseEntry, sortEntries, type NotebookEntry } from "../../../../shared/src/ticket/notebook.ts";
import { parseStoredSetAside, parseSubject, type StoredSetAside, type Subject } from "../../../../shared/src/ticket/subjects.ts";

export type Notebook = {
  // Écrit l'entrée si son identifiant n'y est pas ; rend vrai quand elle vient d'être écrite.
  add(entry: NotebookEntry): boolean;
  // Les entrées lisibles, urgentes d'abord puis les plus récentes ; `ticket` ne garde que celles de ce ticket.
  list(ticket?: string): NotebookEntry[];
  // Le deuxième étage (T-128) : les sujets, et ce que la consolidation a mis de côté. Une observation est en attente tant
  // qu'aucun sujet ne la porte et qu'elle n'est pas mise de côté : rien n'est écrit sur l'observation elle-même.
  subjects(): Subject[];
  asides(): StoredSetAside[];
  // Écrit un sujet (nouveau, ou remplacé : un rejeu écrit les mêmes) ; retire un sujet (regroupé dans un autre).
  putSubject(s: Subject): void;
  removeSubject(id: string): void;
  // Met une observation de côté ; la première écriture gagne (rend vrai quand elle vient d'être écrite).
  setAside(a: StoredSetAside): boolean;
};

// Un fichier JSON par objet, écrit dans un temporaire du même dossier puis renommé : jamais à moitié écrit.
function replaceFile(dir: string, name: string, value: unknown): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = join(dir, `.${name}.tmp-${randomUUID()}`);
  const fd = openSync(tmp, "wx", 0o600);
  try {
    writeSync(fd, `${JSON.stringify(value, null, 2)}\n`);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, join(dir, name));
}

function readAll<T>(dir: string, parse: (v: unknown) => (T & { id?: string; observation?: string }) | null, key: (v: T) => string): T[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const out: T[] = [];
  for (const n of names) {
    if (!n.endsWith(".json") || n.startsWith(".")) continue;
    try {
      const v = parse(JSON.parse(readFileSync(join(dir, n), "utf8")));
      if (v !== null && `${key(v)}.json` === n) out.push(v);
    } catch {
      // Un fichier illisible est sauté : le carnet ne retient jamais un tour.
    }
  }
  return out;
}

export function fileNotebook(dir: string): Notebook {
  const ensure = (): void => {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  };
  return {
    add(entry) {
      if (!isEntryId(entry.id)) throw new Error("notebook: invalid entry id");
      ensure();
      const path = join(dir, `${entry.id}.json`);
      const tmp = join(dir, `.${entry.id}.tmp-${randomUUID()}`);
      const fd = openSync(tmp, "wx", 0o600);
      try {
        writeSync(fd, `${JSON.stringify(entry, null, 2)}\n`);
      } finally {
        closeSync(fd);
      }
      try {
        // Un lien dur échoue si l'entrée existe : la première écriture gagne, jamais d'écrasement.
        linkSync(tmp, path);
        chmodSync(path, 0o600);
        return true;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
        throw e;
      } finally {
        try {
          unlinkSync(tmp);
        } catch {}
      }
    },
    list(ticket) {
      let names: string[];
      try {
        names = readdirSync(dir);
      } catch {
        return [];
      }
      const out: NotebookEntry[] = [];
      for (const n of names) {
        if (!n.endsWith(".json") || n.startsWith(".")) continue;
        try {
          const e = parseEntry(JSON.parse(readFileSync(join(dir, n), "utf8")));
          if (e !== null && `${e.id}.json` === n && (ticket === undefined || e.ticket === ticket)) out.push(e);
        } catch {
          // Un fichier illisible est sauté : le carnet ne retient jamais un tour.
        }
      }
      return sortEntries(out);
    },
    subjects: () => readAll<Subject>(join(dir, "subjects"), parseSubject, (v) => v.id),
    asides: () => readAll<StoredSetAside>(join(dir, "aside"), parseStoredSetAside, (v) => v.observation),
    putSubject(s) {
      replaceFile(join(dir, "subjects"), `${s.id}.json`, s);
    },
    removeSubject(id) {
      if (!isEntryId(id)) throw new Error("notebook: invalid subject id");
      try {
        unlinkSync(join(dir, "subjects", `${id}.json`));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
    },
    setAside(a) {
      if (!isEntryId(a.observation)) throw new Error("notebook: invalid observation id");
      const folder = join(dir, "aside");
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      const tmp = join(folder, `.${a.observation}.tmp-${randomUUID()}`);
      const fd = openSync(tmp, "wx", 0o600);
      try {
        writeSync(fd, `${JSON.stringify(a, null, 2)}\n`);
      } finally {
        closeSync(fd);
      }
      try {
        linkSync(tmp, join(folder, `${a.observation}.json`));
        return true;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
        throw e;
      } finally {
        try {
          unlinkSync(tmp);
        } catch {}
      }
    },
  };
}
