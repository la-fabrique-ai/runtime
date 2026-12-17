// Quand le miroir d'origine d'un dépôt a été rafraîchi pour la dernière fois (l'avertissement d'un dépôt en
// retard le dit) : la date de sa dernière lecture de GitHub (FETCH_HEAD, que chaque lecture écrit), ou, pour
// un miroir sans lecture, celle de son HEAD (le clone, ou la dernière poussée reçue). Rien d'autre n'est lu.
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

export function mirrorRefreshedAt(mirror: string): string | null {
  for (const file of ["FETCH_HEAD", "HEAD"]) {
    const path = join(mirror, file);
    if (existsSync(path)) return statSync(path).mtime.toISOString();
  }
  return null;
}
