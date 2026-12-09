// Les chemins de l'hôte que la config nomme : `~/` résolu, liens suivis, et
// l'inclusion d'un dossier dans un autre. Partagés par la base des tickets
// (project-provision.ts) et le dossier des briefs (briefs.ts).
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { forgeHome } from "./paths.ts";

export const hostPath = (p: string): string => (p.startsWith("~/") ? join(forgeHome(), p.slice(2)) : p);

// Un chemin absolu sans `..` ni lien symbolique : la partie qui existe passe
// par realpath, le reste (pas encore créé) s'y ajoute tel quel.
export function realPath(p: string): string {
  const abs = resolve(p);
  if (existsSync(abs)) return realpathSync(abs);
  const parent = dirname(abs);
  return parent === abs ? abs : join(realPath(parent), basename(abs));
}

export const within = (child: string, parent: string): boolean =>
  child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);
