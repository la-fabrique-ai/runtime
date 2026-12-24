// Les valeurs qu'une ligne de forge au Pilote peut porter (T-161.3) : chacune est vérifiée par un schéma fixe avant d'entrer dans
// le texte, jamais le texte d'un agent, d'un brief ou d'un ticket. Une valeur qui n'en est pas une est une erreur de code
// de l'appelant : la ligne n'est pas écrite.
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { isSetName, isBriefPath } from "../../../../shared/src/ticket/brief-links.ts";
import { isSubtaskId, isTicketId } from "../../../../shared/src/ticket/model.ts";
import { isBriefName } from "../../../../shared/src/workstation-api/briefs-archive.ts";

const refuse = (what: string): never => { throw new ForgeError(`a line to the Pilot carries a ${what} only`); };

// Un identifiant de ticket.
export const lineTicket = (v: unknown): string => (isTicketId(v) ? v : refuse("ticket id"));
// Un identifiant de sous-tâche (`T-12.3`).
export const lineSubtask = (v: unknown): string => (isSubtaskId(v) ? v : refuse("sub-task id"));
// Un nombre entier, sans signe.
export const lineCount = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : refuse("whole number"));
// Le nom d'un jeu de briefs, et un chemin de ce jeu.
export const lineSet = (v: unknown): string => (isSetName(v) ? v : refuse("brief set name"));
export const linePath = (v: unknown): string => (isBriefPath(v) ? v : refuse("brief path"));
// Un brief : `<jeu>/<chemin>`.
export const lineBrief = (v: unknown): string => (typeof v === "string" && isBriefName(v) ? v : refuse("brief name"));
