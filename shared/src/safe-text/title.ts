import { INVISIBLE } from "./pr-text.ts";

// Un titre qui ne dit rien : une fois nettoyé comme le rendu le nettoie (sans caractère de
// contrôle ni invisible), il est vide ou ne tient qu'en ponctuation, symboles et espaces
// (`--`, `###`, `…`). L'hôte le refuse au dépôt, pour un titre de pull request comme pour
// celui d'une proposition de suite : un seul contrôle, que le rendu de la station partage.
// The one class of invisible characters lives in pr-text.ts (INVISIBLE); a title also drops the control characters.
export const HIDDEN = new RegExp(`\\p{Cc}|${INVISIBLE.source}`, "gu");

export const isEmptyTitle = (title: string): boolean => /^[\p{P}\p{S}\p{Z}\s]*$/u.test(title.replace(HIDDEN, ""));

// Le texte sans ce que HIDDEN retire : la seule classe d'invisibles du dépôt, pour tout texte d'agent qui s'imprime ou s'écrit dans un ticket.
export const stripHidden = (t: string): string => t.replace(HIDDEN, "");
