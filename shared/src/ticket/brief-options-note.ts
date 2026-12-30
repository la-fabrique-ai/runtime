// La ligne qui dit qu'une option cochée sur un brief n'a pas pu être posée sur un ticket créé depuis lui (T-251.2). L'orchestrateur
// l'écrit dans le journal du ticket (une note) ; `forge ticket` la lit telle quelle, et la carte du brief de la console la relit par
// `parseNotApplied`. La première ligne est la seule qu'un programme lit : des options de la liste fermée et une raison de la liste
// fermée, jamais le texte de l'hôte, d'un agent ou d'un brief. Les lignes suivantes sont des phrases fixes, pour l'humain.
import { OPTION_NAMES, type OptionName } from "./model.ts";

/** Pourquoi une option cochée n'a pas été posée : une liste fermée. */
export const NOT_APPLIED_REASONS = ["spent", "rewritten", "not-retired", "not-kept"] as const;
export type NotAppliedReason = (typeof NOT_APPLIED_REASONS)[number];

const HEAD = "[forge options] not applied: ";
const SENTENCE: Record<NotAppliedReason, string> = {
  spent: "They were spent by another creation request, or the request they were ticked for is over: an option is worth one request.",
  rewritten: "The brief was rewritten since they were ticked: they were ticked for the text that was sent, not for this one.",
  "not-retired": "The host could not retire the entry that holds them, and an option is applied only once it is retired.",
  "not-kept": "The ticket base does not keep options (its adapter does not know setTicketOptions).",
};

/** La note : la ligne lue par les programmes, puis la phrase de la raison. */
export const notAppliedText = (options: readonly OptionName[], reason: NotAppliedReason): string =>
  `${HEAD}${OPTION_NAMES.filter((o) => options.includes(o)).join(", ")} (${reason})\n${SENTENCE[reason]}\n`;

/** Ce que dit la première ligne d'une note, ou null : toute autre ligne, une option ou une raison hors des listes, n'est pas lue. */
export function parseNotApplied(text: string): { options: OptionName[]; reason: NotAppliedReason } | null {
  const line = text.split("\n", 1)[0] ?? "";
  if (!line.startsWith(HEAD) || !line.endsWith(")")) return null;
  const open = line.lastIndexOf(" (");
  const reason = line.slice(open + 2, -1);
  const names = line.slice(HEAD.length, open).split(", ");
  if (open < 0 || !(NOT_APPLIED_REASONS as readonly string[]).includes(reason)) return null;
  if (names.length === 0 || !names.every((n, i) => (OPTION_NAMES as readonly string[]).includes(n) && names.indexOf(n) === i)) return null;
  return { options: names as OptionName[], reason: reason as NotAppliedReason };
}
