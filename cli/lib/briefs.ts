// Le dossier des briefs sur l'hôte (spec des briefs, §6.1) : un sous-dossier
// par jeu de briefs, des fichiers et des dossiers seulement. forge ne lit
// jamais le contenu d'un brief, sinon pour le hacher ou le copier.
//
// À côté des jeux, forge garde ce qui est à lui sous `.forge/` (les liens des
// tickets, les changements, plans b et c, et `.forge/pilot/<jeu>.json` : les
// fichiers que le Pilote a écrits et que l'humain n'a pas encore rapportés).
import { createHash } from "node:crypto";
import {
  chmodSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync,
} from "node:fs";
import { join, sep } from "node:path";
import { briefFile } from "./orchestrator/links.ts";
import { ForgeError } from "./context.ts";
import { hostPath, realPath, within } from "./host-paths.ts";
import { mirrorsDir, workspacesDir } from "./paths.ts";
import type { ProjectConfig } from "./project-config.ts";

// Les bornes d'un jeu, refusées au dépôt.
export const BRIEF_BOUNDS = { files: 5000, fileBytes: 26_214_400, setBytes: 209_715_200, pathBytes: 400 };

// Les règles d'un jeu et d'un chemin, et les marques du Pilote : écrites dans
// le dossier de l'orchestrateur, qui n'importe rien d'autre.
export { isBriefPath, isSetName, pilotMarksPath, readPilotMarks, writePilotMarks } from "./orchestrator/links.ts";

// Le dossier des briefs sur l'hôte, `~/` résolu, en 0750 : son groupe (celui
// de l'utilisateur forge, 1001 dans le contrôle, dont forge-orch est) le lit ;
// personne d'autre. L'hôte seul y écrit. Il ne se loge
// ni dans la base des tickets, ni dans les miroirs, ni dans les workspaces :
// il y serait monté ou réécrit avec eux.
export function briefsDir(p: ProjectConfig): string {
  const dir = realPath(hostPath(p.briefs.dir));
  const refuse = (why: string) =>
    new ForgeError(`project.briefs.dir (${p.briefs.dir}) ${why}: choose a folder of its own, such as ~/.local/share/agent-forge/briefs`);
  const inside: [string, string][] = [
    [hostPath(p.tickets.base), "the ticket base"], [mirrorsDir(), "forge's mirrors"], [workspacesDir(), "forge's workspaces"],
  ];
  for (const [d, what] of inside) {
    if (within(dir, realPath(d))) throw refuse(`lies inside ${what} (${d})`);
  }
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o750 });
  if ((lstatSync(dir).mode & 0o777) !== 0o750) chmodSync(dir, 0o750);
  return dir;
}

export function hashFile(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

// Les fichiers d'un jeu, par chemin : jamais un lien (ni suivi ni listé),
// jamais `.forge`.
export function listSet(store: string, set: string): { path: string; bytes: number; hash: string }[] {
  const out: { path: string; bytes: number; hash: string }[] = [];
  const walk = (dir: string, rel: string) => {
    for (const name of readdirSync(dir)) {
      if (rel === "" && name === ".forge") continue;
      const abs = join(dir, name);
      const path = rel === "" ? name : `${rel}/${name}`;
      const st = lstatSync(abs);
      if (st.isDirectory()) walk(abs, path);
      else if (st.isFile()) out.push({ path, bytes: st.size, hash: hashFile(abs) });
    }
  };
  walk(join(store, set), "");
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

// Le contenu d'un fichier du dossier des briefs, lu par l'hôte. Le contrôle
// peut écrire ce dossier (son montage inscriptible) : aucun lien n'y est suivi.
// Chaque dossier du chemin est vérifié sans le suivre, le fichier est ouvert
// avec O_NOFOLLOW, et le fichier ouvert lui-même (/proc/self/fd) doit être
// dans le dossier des briefs : un dossier remplacé par un lien entre la
// vérification et l'ouverture ne fait pas lire un fichier de l'hôte.
export function readStoreFile(store: string, storePath: string): Buffer {
  const refuse = () => new ForgeError(`${storePath} is not a file of the brief store`);
  if (briefFile(store, storePath) === null) throw refuse();
  let fd: number;
  try {
    fd = openSync(join(store, storePath), constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch {
    throw refuse();
  }
  try {
    let opened: string;
    try {
      opened = readlinkSync(`/proc/self/fd/${fd}`);
    } catch {
      throw refuse();
    }
    if (!fstatSync(fd).isFile() || !opened.startsWith(realpathSync(store) + sep)) throw refuse();
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

// Un jeu est un vrai dossier du dossier des briefs, jamais un lien.
export function isSetFolder(store: string, set: string): boolean {
  return lstatSync(join(store, set), { throwIfNoEntry: false })?.isDirectory() === true;
}
