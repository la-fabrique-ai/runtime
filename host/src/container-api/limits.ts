// Les règles communes des textes qui arrivent à l'hôte : les plafonds d'une
// requête de l'API et d'une consigne, la vérification d'une consigne, et le
// jeu de caractères d'un avis tapé dans une session (`forge notify`). Les
// verbes de mission et leur lecture sont dans missions.ts. Un refus dit sa
// règle et ne répète jamais un secret.
import { ForgeError } from "../../../shared/src/system/context.ts";
import { INSTRUCTION_MAX, OBSERVATION_FILE_MAX, OBSERVATION_TEXT_MAX, OBSERVATION_TITLE_MAX } from "../../../shared/src/container-api/missions.ts";

// Des plafonds contre un client emballé, pas une règle sur le contenu : le
// JSON peut multiplier un texte par six en l'échappant.
export const REQUEST_MAX = 2097152;
// Le plafond d'une consigne : INSTRUCTION_MAX, le contrat des missions (orchestrator/missions.ts).

// Un texte tapé dans le terminal d'un agent, derrière le préfixe de forge :
// cette liste n'a ni `[` `]` `@`, ni accent grave, `$`, `\`, `<` `>`, ni
// caractère de contrôle. Il ne peut donc ni imiter le préfixe, ni joindre un
// fichier, ni appuyer sur une touche.
const SUMMARY_CHARS = String.raw`[\p{L}\p{M}\p{N} .,;:!?'"()\-_/#+=%&*’«»]`;
export const SUMMARY_ALLOWED = new RegExp(`^${SUMMARY_CHARS}+$`, "u");

const PUT_IN_A_FILE = "put it in a file of your branch and send its path";

export const hasSecret = (text: string, secrets: readonly string[]) => secrets.some((s) => s !== "" && text.includes(s));

// Une consigne : tout contenu, caractères de contrôle compris, sauf le vide,
// ce qui dépasse le plafond et un secret.
export function checkText(text: string, maxBytes: number, what: string, secrets: readonly string[]): void {
  if (text.trim() === "") throw new ForgeError(`the ${what} is empty`);
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw new ForgeError(`the ${what} is longer than ${maxBytes} bytes: ${PUT_IN_A_FILE}`);
  }
  if (hasSecret(text, secrets)) throw new ForgeError(`the ${what} holds a secret forge handed out: remove it`);
}

// Le contrôle d'une observation du carnet, un seul pour les deux chemins qui y déposent : le rapport de QA
// (`parseObservations`) et le verbe `notebook-check` que l'orchestrateur appelle avant d'écrire ce que le Pilote dépose.
// `files` est déjà une liste de textes ; le titre et le texte sont ceux que `checkText` borne et passe à la liste des secrets.
export function checkObservationTexts(o: { title: string; text: string; files: readonly string[] }, at: string, secrets: readonly string[]): void {
  checkText(o.title, OBSERVATION_TITLE_MAX, `${at}.title`, secrets);
  checkText(o.text, OBSERVATION_TEXT_MAX, `${at}.text`, secrets);
  o.files.forEach((f, j) => checkText(f, OBSERVATION_FILE_MAX, `${at}.files[${j}]`, secrets));
}
