// Le carnet de l'orchestrateur (T-113) : un fichier JSON par entrée, dans `notebook/` de l'état de l'orchestrateur
// (`/var/lib/forge-orch/state`, un dossier de l'hôte que seul l'orchestrateur écrit : monté dans aucune instance
// d'agent ni dans le contrôle du Pilote, et pris par une sauvegarde de l'état de la forge). Aucun agent n'y écrit :
// ce qui y arrive est un texte d'agent que l'hôte a vérifié au `done`, et que `cleanObservation` borne encore ici.
//
// Un fichier par entrée, nommé par son identifiant : écrire deux fois le même identifiant n'écrit rien de plus
// (un rapport rejoué, une conversion rejouée), et un arrêt au milieu d'une écriture ne laisse jamais une entrée
// à moitié écrite (un temporaire du même dossier, puis rename).
import { chmodSync, closeSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { isEntryId, parseEntry, sortEntries, type NotebookEntry } from "../../../../shared/src/ticket/notebook.ts";

export type Notebook = {
  // Écrit l'entrée si son identifiant n'y est pas ; rend vrai quand elle vient d'être écrite.
  add(entry: NotebookEntry): boolean;
  // Les entrées lisibles, urgentes d'abord puis les plus récentes ; `ticket` ne garde que celles de ce ticket.
  list(ticket?: string): NotebookEntry[];
};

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
  };
}
