// Le dossier du script de préparation d'un projet (T-169), tel que l'hôte le garde : à côté de config.json, 0700, fichiers
// 0600, lisible du seul compte de forge. Seul l'humain l'écrit, par `forge project` (une archive envoyée par SSH, lue par le
// lecteur strict des briefs avec des bornes plus basses) ; aucun verbe d'un agent n'y touche, aucun device ne le monte.
// Le dossier est remplacé d'un bloc (un rename) : il est l'ancien ou le nouveau, jamais un mélange. `config.json` ne gagne
// aucun champ : la présence du dossier est le réglage, l'empreinte se calcule de ses fichiers.
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { unpackArchive } from "../../../../shared/src/workstation-api/briefs-archive.ts";
import { isPreparePath, PREPARE_BOUNDS, PREPARE_ENTRY, prepareFingerprint } from "../../../../shared/src/workstation-api/prepare-script.ts";
import { prepareDir } from "../config/paths.ts";

export type PrepareFile = { path: string; bytes: number; hash: string };

// Les fichiers du dossier, par chemin : jamais un lien (ni suivi ni listé comme fichier), seulement des fichiers
// ordinaires et des dossiers. Un autre genre de fichier fait refuser la lecture : le dossier n'est plus celui que forge a écrit.
export function listPrepareFiles(dir: string = prepareDir()): PrepareFile[] | null {
  if (lstatSync(dir, { throwIfNoEntry: false }) === undefined) return null;
  const out: PrepareFile[] = [];
  const walk = (abs: string, rel: string) => {
    for (const name of readdirSync(abs).sort()) {
      const path = rel === "" ? name : `${rel}/${name}`;
      const st = lstatSync(join(abs, name));
      if (st.isDirectory()) walk(join(abs, name), path);
      else if (st.isFile() && isPreparePath(path)) {
        out.push({ path, bytes: st.size, hash: createHash("sha256").update(readFileSync(join(abs, name))).digest("hex") });
      } else throw new ForgeError(`${dir}: ${path} is not a regular file or a folder of the preparation script: remove the script (forge project) and send it again`);
    }
  };
  walk(dir, "");
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export type PrepareScript = { fingerprint: string; files: PrepareFile[] };

// Le script du projet, ou null sans dossier. Un dossier sans `prepare.sh` n'est pas un script : une erreur, jamais « aucun script »
// (un projet ne retombe pas en silence sur « pas de préparation »).
export function readPrepareScript(dir: string = prepareDir()): PrepareScript | null {
  const files = listPrepareFiles(dir);
  if (files === null) return null;
  if (!files.some((f) => f.path === PREPARE_ENTRY)) throw new ForgeError(`${dir} has no ${PREPARE_ENTRY} at its root: remove the script (forge project) and send it again`);
  return { fingerprint: prepareFingerprint(files), files };
}

// Remplace le dossier par celui de l'archive `archive` : déballée à côté (0700 / 0600), revérifiée, puis renommée à sa place.
// Un dossier hors bornes, un chemin ou un genre de fichier refusés, ou sans `prepare.sh`, est refusé en entier : l'ancien reste.
export function installPrepareArchive(archive: string, dir: string = prepareDir()): { script: PrepareScript; previous: string | null } {
  const parent = dirname(dir);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const staging = join(parent, `.prepare-staging-${randomUUID()}`);
  try {
    unpackArchive(archive, staging, { bounds: PREPARE_BOUNDS, pathOk: isPreparePath, pathWhat: "a path of the preparation script", dirMode: 0o700, fileMode: 0o600 });
    const script = readPrepareScript(staging);
    if (script === null) throw new ForgeError("the preparation script is empty");
    chmodSync(staging, 0o700);
    let previous: string | null = null;
    try {
      previous = existsSync(dir) ? readPrepareScript(dir)?.fingerprint ?? null : null;
    } catch { /* un dossier abîmé est remplacé comme un autre */ }
    const aside = join(parent, `.prepare-old-${randomUUID()}`);
    const had = existsSync(dir);
    if (had) renameSync(dir, aside);
    try {
      renameSync(staging, dir);
    } catch (e) {
      if (had) renameSync(aside, dir);
      throw e;
    }
    if (had) rmSync(aside, { recursive: true, force: true });
    return { script, previous };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

// Retire le dossier ; rend l'empreinte qu'il avait, ou null s'il n'y en avait pas.
export function removePrepareScript(dir: string = prepareDir()): string | null {
  if (lstatSync(dir, { throwIfNoEntry: false }) === undefined) return null;
  let previous: string | null = null;
  try {
    previous = readPrepareScript(dir)?.fingerprint ?? null;
  } catch { /* un dossier abîmé se retire aussi */ }
  const aside = join(dirname(dir), `.prepare-old-${randomUUID()}`);
  renameSync(dir, aside);
  rmSync(aside, { recursive: true, force: true });
  return previous;
}
