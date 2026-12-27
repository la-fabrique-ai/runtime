// Deux textes de brief, égaux aux écritures de leurs liens de fichier près.
//
// Le Studio garde l'identifiant du fichier cité et rend son chemin à sa façon : un agent écrit `![a](./x.png)`, le
// Studio sert `![a](x.png)`. Le texte rendu diffère du texte envoyé sans que le brief ait changé.
//
// Seules sont tenues pour égales deux écritures du MÊME chemin relatif vers un PDF, un PNG ou un JPEG du jeu : `./`, des
// `..` en tête, des chevrons, des échappements `%`. Tout autre écart, dans le lien ou autour, est un changement. Une forme
// que cette lecture ne reconnaît pas (un titre collé, des parenthèses dans le chemin) compte donc comme un changement.
// Un `..` n'efface jamais un nom écrit dans le lien : `![a](<une phrase/../x.png>)` porterait, sans être vue, une phrase
// que les agents lisent.
import { isBriefFilePath } from "./brief-files.ts";

const DESTINATION = /(\]\([ \t]*)(<[^<>\n]+>|[^\s()<>]+)(?=[\s)])/g;
// Un schéma, une adresse du site, un fragment ou une requête : pas un chemin relatif.
const NOT_RELATIVE = /^(?:[a-z][a-z\d+.-]*:|[#?/\\])/i;

// Le chemin que la destination nomme depuis la racine du jeu, chevrons retirés ; null si ce n'est pas celui d'un fichier du jeu
// (isBriefFilePath : ni caractère caché, ni chemin qui en sort).
function targetOf(destination: string, folder: readonly string[]): string | null {
  let path = destination.startsWith("<") ? destination.slice(1, -1).trim() : destination;
  if (path.includes("%")) {
    try {
      path = decodeURIComponent(path);
    } catch { /* un `%` qui n'échappe rien : le chemin tel qu'il est écrit */ }
  }
  if (NOT_RELATIVE.test(path)) return null;
  const at = [...folder];
  let named = false;
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (named || at.pop() === undefined) return null;
    } else {
      named = true;
      at.push(segment);
    }
  }
  const target = at.join("/");
  return isBriefFilePath(target) ? target : null;
}

// `path` : le chemin du brief dans son jeu, d'où ses liens partent.
export function sameButFileLinks(a: string, b: string, path: string): boolean {
  if (a === b) return true;
  const folder = path.split("/").slice(0, -1);
  // Les morceaux de texte et les chemins lus restent séparés : un texte ne peut pas passer pour un chemin réduit.
  const pieces = (text: string) => {
    const out: string[] = [];
    let from = 0;
    for (const m of text.matchAll(DESTINATION)) {
      const target = targetOf(m[2]!, folder);
      if (target === null) continue;
      out.push(text.slice(from, m.index + m[1]!.length), target);
      from = m.index + m[0].length;
    }
    return [...out, text.slice(from)];
  };
  const [before, after] = [pieces(a), pieces(b)];
  return before.length === after.length && before.every((x, i) => x === after[i]);
}
