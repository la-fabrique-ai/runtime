// « Créer les tickets » d'un brief déposé (T-214) : le mot facultatif de l'humain, que l'hôte tape au Pilote dans la ligne fixe, sous la
// marque `human note:`. Une seule fonction pour la console (qui nettoie avant d'envoyer) et l'hôte (qui nettoie encore) : ce qui sort
// d'ici tient sur une ligne, sans caractère de contrôle ni balisage, et ne dépasse pas la borne.
export const BRIEF_REQUEST_NOTE_MAX = 300;
/** The bound of the raw text a request may carry before it is cleaned (the schema's, so that a request stays small). */
export const BRIEF_REQUEST_NOTE_RAW_MAX = 1200;

/**
 * The human's note as it is typed to the Pilot: control characters and line breaks become spaces, the characters of a markup (`<`, `>`,
 * a backtick) and square brackets (a `[forge]` prefix) are dropped, the spaces are folded. Whether the result fits
 * (`BRIEF_REQUEST_NOTE_MAX` characters) is for the caller to say: a note too long is refused, never cut.
 */
export function cleanRequestNote(text: string): string {
  // Les caractères invisibles (format : largeur nulle, bidi ; étiquettes U+E0000) sont retirés : l'humain lit ce que le Pilote lit.
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/[\p{Cf}\u{E0000}-\u{E007F}]/gu, "").replace(/[<>`[\]]/g, "").replace(/\s+/g, " ").trim();
}
