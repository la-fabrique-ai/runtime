// La clé de déploiement d'un dépôt (décision 51) : une clé en lecture seule,
// sur l'hôte seulement, avec laquelle l'hôte rafraîchit seul le miroir
// d'origine. Vérifiée par `forge team converge` ; jamais lue par forge, qui
// n'en passe que le chemin à ssh, et jamais nommée que par son chemin.
import { lstatSync } from "node:fs";
import { ForgeError } from "../../../../shared/src/system/context.ts";

// Un fichier ordinaire (un lien n'est pas suivi), à l'utilisateur forge, de mode 600.
export function checkDeployKey(path: string): void {
  const st = lstatSync(path, { throwIfNoEntry: false });
  const bad = (why: string) => new ForgeError(`the deploy key ${path} ${why}`);
  if (st === undefined) throw bad("does not exist");
  if (st.isSymbolicLink()) throw bad("is a symbolic link: give the path of the file itself");
  if (!st.isFile()) throw bad("is not a regular file");
  if (process.getuid !== undefined && st.uid !== process.getuid()) throw bad("is not owned by the forge user");
  const mode = st.mode & 0o777;
  if (mode !== 0o600) throw bad(`has mode ${mode.toString(8)}: run chmod 600 on it`);
}
