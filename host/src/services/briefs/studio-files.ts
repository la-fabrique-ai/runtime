// Ce que l'hôte écrit dans un jeu de briefs quand le Studio y range un fichier qui n'est pas un texte (un PDF, un PNG, un
// JPEG) : le pendant de `brief-sync` (write.ts) pour des octets, avec les mêmes garanties. L'orchestrateur a déjà tout
// vérifié ; l'hôte refait chaque vérification, car il est le seul à écrire ici.
//
// Un fichier n'est remplacé ou retiré que s'il est encore celui que l'hôte a écrit pour le Studio (readStudioFiles) :
// un fichier déposé par l'humain ou le Pilote au même chemin, ou changé depuis, répond `moved` et reste.
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { recordChange } from "./changes.ts";
import { bumpVersions, entryOf, withBriefsLock } from "./versions.ts";
import { readable, SET_BYTES_MAX, SET_FILES_MAX, type Synced } from "./write.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import {
  BRIEF_FILE_MAX,
  briefFileRefusal,
  isBriefFilePath,
  isSha256,
  readStudioFiles,
  writeStudioFiles,
} from "../../../../shared/src/ticket/brief-files.ts";
import {
  BRIEF_PATH_BYTES,
  hashBrief,
  isSetName,
  readPilotMarks,
  setTotals,
  writePilotMarks,
} from "../../../../shared/src/ticket/brief-links.ts";

// Les fichiers laissent toujours de la place aux briefs eux-mêmes dans les bornes du jeu : un dossier d'images ne peut
// pas empêcher un texte d'être synchronisé.
const FILES_LEFT = 500;
const BYTES_LEFT = 33_554_432;

export function checkStudioFileTarget(set: unknown, path: unknown, expect: unknown): asserts set is string {
  if (!isSetName(set)) throw new ForgeError("brief-file: set must be a brief set name (lower-case words and dashes)");
  if (!isBriefFilePath(path)) {
    throw new ForgeError(`brief-file: path must be a path of a brief set ending in .pdf, .png, .jpg or .jpeg (at most ${BRIEF_PATH_BYTES} bytes, never under .forge)`);
  }
  if (!(expect === null || isSha256(expect))) throw new ForgeError("brief-file: expect must be a hash or null");
}

// Les octets dans un fichier temporaire à côté de `target`, qu'un renommage mettra à sa place ; rien n'en reste s'ils ne
// s'écrivent pas en entier.
function stage(target: string, bytes: Buffer): string {
  mkdirSync(dirname(target), { recursive: true, mode: 0o755 });
  const tmp = `${target}.tmp-${randomUUID()}`;
  try {
    writeFileSync(tmp, bytes, { flag: "wx" });
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
  return tmp;
}

// `file` null : le retrait. `expect` : le hash que l'appelant a lu au chemin (null : absent) ; autre chose y est, `moved`.
export function writeStudioFileOnHost(
  store: string, set: string, path: string, file: { bytes: Buffer; sha256: string } | null, expect: string | null,
): Synced {
  checkStudioFileTarget(set, path, expect);
  if (file !== null) {
    const why = briefFileRefusal(path, file.bytes, file.sha256);
    if (why !== null) throw new ForgeError(`brief-file: ${set}/${path} is refused: ${why}`);
  }
  const storePath = `${set}/${path}`;
  const target = join(store, set, path);
  return withBriefsLock(store, () => readable(() => {
    // Aucun lien sur le chemin : chaque dossier qui existe en est un vrai, et la fin est un fichier ordinaire.
    const parts = storePath.split("/");
    let at = store;
    let old: number | null = null;
    for (const [i, name] of parts.entries()) {
      at = join(at, name);
      const st = lstatSync(at, { throwIfNoEntry: false });
      if (st === undefined) break;
      if (i < parts.length - 1 ? !st.isDirectory() : !st.isFile()) throw new ForgeError(`brief-file: ${storePath} is not a file of the set`);
      if (i === parts.length - 1) old = st.size;
    }
    const current = hashBrief(store, storePath);
    const written = readStudioFiles(store, set);
    const next = file?.sha256 ?? null;
    // Déjà là, ou déjà parti : rien à écrire. Un fichier identique que l'hôte n'a pas écrit ne devient pas le sien.
    if (current === next) {
      if (next === null && written.delete(path)) writeStudioFiles(store, set, written);
      return { outcome: "same" as const, hash: current, change: null };
    }
    if (current !== expect || (current !== null && written.get(path) !== current)) return { outcome: "moved" as const, hash: current, change: null };
    if (file !== null) {
      const totals = setTotals(store, set);
      if (totals.files + (old === null ? 1 : 0) > SET_FILES_MAX - FILES_LEFT || totals.bytes - (old ?? 0) + file.bytes.length > SET_BYTES_MAX - BYTES_LEFT) {
        throw new ForgeError(`brief-file: the set ${set} has no room left for ${path} (its last ${FILES_LEFT} files and ${BYTES_LEFT / 1_048_576} MiB are kept for the briefs)`);
      }
    }
    // Les octets d'abord, à côté : un disque plein échoue ici, avant que rien ne soit noté, et la passe d'après réessaie.
    const staged = file === null ? null : stage(target, file.bytes);
    try {
      // Comme brief-sync : le numéro d'abord, puis l'avant d'un fichier que des tickets tiennent, puis l'écriture.
      const bumped = bumpVersions(store, set, [entryOf(path)]);
      const record = recordChange(store, set, join(store, set), {
        changed: current !== null && next !== null ? [path] : [],
        removed: next === null ? [path] : [],
        added: current === null ? [path] : [],
      }, new Map(next === null ? [] : [[path, next]]), bumped);
      const marks = readPilotMarks(store, set);
      if (file === null) {
        unlinkSync(target);
        delete marks[path];
        written.delete(path);
        writeStudioFiles(store, set, written);
      } else {
        // Le relevé avant le fichier : coupé entre les deux, le relevé nomme une empreinte que le fichier n'a pas, et l'hôte
        // n'y touche plus ; jamais un fichier du Studio que rien ne dit écrit par lui.
        const before = written.get(path);
        written.set(path, file.sha256);
        writeStudioFiles(store, set, written);
        try {
          renameSync(staged!, target);
        } catch (e) {
          // Le fichier d'avant est resté : le relevé le redit, sinon le runtime le tiendrait pour celui d'un autre.
          if (before === undefined) written.delete(path);
          else written.set(path, before);
          writeStudioFiles(store, set, written);
          throw e;
        }
        marks[path] = file.sha256;
      }
      writePilotMarks(store, set, marks);
      return { outcome: "written" as const, hash: next, change: record === null ? null : { number: record.change, tickets: record.tickets } };
    } finally {
      if (staged !== null) rmSync(staged, { force: true });
    }
  }));
}
