// Le dossier des briefs sur l'hôte (spec des briefs, §6.1) : un sous-dossier
// par jeu de briefs, des fichiers et des dossiers seulement. forge ne lit
// jamais le contenu d'un brief, sinon pour le hacher ou le copier.
//
// À côté des jeux, forge garde ce qui est à lui sous `.forge/` (les liens des
// tickets, les changements, plans b et c, et `.forge/pilot/<jeu>.json` : les
// fichiers que le Pilote a écrits et que l'humain n'a pas encore rapportés).
import {
  chmodSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readlinkSync, realpathSync,
} from "node:fs";
import { join, sep } from "node:path";
import { briefFile } from "../../../../shared/src/ticket/brief-links.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { hostPath, realPath, within } from "../config/host-paths.ts";
import { mirrorsDir, orchestratorSocketsRoot, workspacesDir } from "../config/paths.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";


// Les règles d'un jeu et d'un chemin, et les marques du Pilote : écrites dans
// le dossier de l'orchestrateur, qui n'importe rien d'autre.
export { isBriefPath, isSetName, pilotMarksPath, readPilotMarks, writePilotMarks } from "../../../../shared/src/ticket/brief-links.ts";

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
  // Monté dans le contrôle : un dossier qui contiendrait celui des sockets de l'orchestrateur (T-75) les y montrerait au Pilote.
  if (within(realPath(orchestratorSocketsRoot()), dir)) throw refuse(`holds the orchestrator's sockets (${orchestratorSocketsRoot()})`);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o750 });
  if ((lstatSync(dir).mode & 0o777) !== 0o750) chmodSync(dir, 0o750);
  return dir;
}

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
