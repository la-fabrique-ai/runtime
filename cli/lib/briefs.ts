// Le dossier des briefs sur l'hôte (spec des briefs, §6.1) : un sous-dossier
// par jeu de briefs, des fichiers et des dossiers seulement. forge ne lit
// jamais le contenu d'un brief, sinon pour le hacher ou le copier.
//
// À côté des jeux, forge garde ce qui est à lui sous `.forge/` (les liens des
// tickets, les changements, plans b et c), et dans chaque jeu `.forge/pilot.json` :
// les fichiers que le Pilote a écrits et que l'humain n'a pas encore rapportés.
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ForgeError } from "./context.ts";
import { hostPath, realPath, within } from "./host-paths.ts";
import { mirrorsDir, workspacesDir } from "./paths.ts";
import type { ProjectConfig } from "./project-config.ts";

// Les bornes d'un jeu, refusées au dépôt.
export const BRIEF_BOUNDS = { files: 5000, fileBytes: 26_214_400, setBytes: 209_715_200, pathBytes: 400 };

// Les règles d'un jeu et d'un chemin, et les marques du Pilote : écrites dans
// le dossier de l'orchestrateur, qui n'importe rien d'autre.
export { isBriefPath, isSetName, PILOT_MARKS, readPilotMarks, writePilotMarks } from "./orchestrator/links.ts";

// Le dossier des briefs sur l'hôte, `~/` résolu, créé en 0700. Il ne se loge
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
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
  }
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
