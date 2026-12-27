// Lire un document du Studio avec ses colonnes (plan docs/superpowers/plans/2026-12-27-studio-base-columns.md) :
// quel format demander, ce que le fichier en garde, et combien en lire par minute.
import { EnvelopeError, formatEnvelope, parseEnvelope, studioHeaderOf } from "../../../../shared/src/ticket/envelope.ts";
import { cleanColumns, splitColumns } from "../../../../shared/src/ticket/studio-columns.ts";
import { StudioError, type Obj } from "../../../../shared/src/studio-http.ts";

export const MIRROR = "?format=document-properties";
const PLAIN = "?format=document";

// Le Studio accepte 300 requêtes par minute et par jeton, et le jeton sert aussi à l'import, à l'export et aux passages :
// ce que la synchro lit en nombre (des valeurs de colonne ou un chemin changés sans leur texte, des documents pas encore
// tenus) a ses propres bornes. Le reste attend la passe suivante.
export const READS_PER_MINUTE = 100;
const MINUTE_MS = 60_000;

/** Un compte de `limit` lectures par minute : faux quand il est épuisé. */
export function perMinute(limit: number, now: () => number): () => boolean {
  let taken: number[] = [];
  return () => {
    const t = now();
    taken = taken.filter((x) => x <= t && t - x < MINUTE_MS);
    if (taken.length >= limit) return false;
    taken.push(t);
    return true;
  };
}

/**
 * La lecture d'un document, le temps d'une passe. Un Studio d'avant les bases répond 400 à `document-properties` :
 * `document` alors, pour le reste de la passe, une fois que cette lecture a réussi (un 400 venu d'autre chose ne prive
 * pas les autres documents de leurs colonnes). Une réponse trop grosse avec ses colonnes se relit sans elles.
 */
export function documentReader(api: (path: string) => Promise<Obj>): (id: string) => Promise<Obj> {
  let mirror = true;
  return async (id) => {
    let old = false;
    if (mirror) {
      try {
        return await api(`specs/${id}${MIRROR}`);
      } catch (e) {
        if (!(e instanceof StudioError) || (e.status !== 400 && e.kind !== "oversize")) throw e;
        old = e.status === 400;
      }
    }
    const raw = await api(`specs/${id}${PLAIN}`);
    if (old) mirror = false;
    return raw;
  };
}

/** Le fichier à écrire pour un document rendu : ses colonnes nettoyées et bornées, son corps à l'octet près. null : son en-tête n'est pas un en-tête du Studio. */
export function fileOf(document: string): { text: string; body: string } | null {
  let text = document;
  try {
    const { fields, body } = parseEnvelope(document);
    const { studio, columns } = splitColumns(fields);
    if (columns.length > 0) text = formatEnvelope([...studio, ...cleanColumns(columns)], body);
  } catch (e) {
    if (!(e instanceof EnvelopeError)) throw e;
    return null;
  }
  const read = studioHeaderOf(text);
  return read === null ? null : { text, body: read.body };
}
