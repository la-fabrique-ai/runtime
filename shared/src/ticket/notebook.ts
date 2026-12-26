// Le carnet (T-113) : ce qu'une QA voit et qui ne relève pas de son ticket. Une entrée est un texte d'agent, gardée
// et montrée, jamais obéie ; rien de ce qu'elle dit ne devient du travail sans un geste de l'humain.
//
// Ce module est la forme d'une entrée et ses bornes, partagées par ce que l'orchestrateur écrit et ce que l'hôte lit.
// Le carnet vit dans l'état de l'orchestrateur (`notebook/`, un fichier JSON par entrée) : un dossier que seul
// l'orchestrateur écrit, monté dans aucune instance d'agent ni dans le contrôle du Pilote. Aucune entrée n'est un
// champ ni un commentaire de la base des tickets.
import { INVISIBLE } from "../safe-text/title.ts";
import { isTicketId } from "./model.ts";
import { NOTEBOOK_KINDS, OBSERVATION_FILES_MAX, OBSERVATION_FILE_MAX, OBSERVATION_TEXT_MAX, OBSERVATION_TITLE_MAX, type NotebookKind, type QaObservation } from "../container-api/missions.ts";

export type { NotebookKind };
// Qui a déposé : la QA d'un ticket, le Pilote (d'après la revue de l'humain), ou une proposition de suite en attente
// à la mise à jour qui a introduit le carnet. `human-review` fut l'ancienne valeur de `pilot` : elle se lit encore.
export const NOTEBOOK_AUTHORS = ["qa", "pilot", "follow-up"] as const;
export type NotebookAuthor = (typeof NOTEBOOK_AUTHORS)[number];

export type NotebookEntry = {
  id: string;
  ticket: string;
  // L'évènement de la QA (ou de la proposition) dont l'entrée vient ; null pour une entrée sans mission.
  event: string | null;
  at: string;
  kind: NotebookKind;
  files: string[];
  title: string;
  text: string;
  urgent: boolean;
  author: NotebookAuthor;
};

const ID = /^[a-z][a-z0-9-]{0,79}$/;
export const isEntryId = (s: unknown): s is string => typeof s === "string" && ID.test(s);
// Les identifiants sont tirés de ce qui rend l'écriture rejouable : l'évènement de QA accepté et le rang de l'observation ;
// la proposition (son commentaire) et le rang du point. Rejouer écrit les mêmes, donc rien de plus.
export const qaEntryId = (event: string, rank: number): string => `qa-${event}-${rank}`;
export const proposalEntryId = (comment: string, rank: number): string => `fu-${comment}-${rank}`;

const bytes = (t: string): number => Buffer.byteLength(t, "utf8");
// Pas de caractère de contrôle (hors saut de ligne et tabulation d'un texte) ni d'invisible : l'entrée s'affiche sur un terminal.
const cleanText = (t: string): string => t.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "").replace(INVISIBLE, "");
const cleanLine = (t: string): string => cleanText(t).replace(/\s+/g, " ").trim();

// Les mêmes bornes que l'hôte, appliquées avant d'écrire : un évènement journalisé par un hôte d'avant, ou une valeur
// forgée dans le journal, ne passe pas plus qu'au `done`. Rend l'entrée nettoyée, ou null quand elle n'est pas écrivable.
export function cleanObservation(o: QaObservation): QaObservation | null {
  const title = cleanLine(o.title);
  const text = cleanText(o.text).trim();
  const files = o.files.map(cleanLine).filter((f) => f !== "");
  if (!(NOTEBOOK_KINDS as readonly string[]).includes(o.kind)) return null;
  if (title === "" || bytes(title) > OBSERVATION_TITLE_MAX || text === "" || bytes(text) > OBSERVATION_TEXT_MAX) return null;
  if (files.length > OBSERVATION_FILES_MAX || files.some((f) => bytes(f) > OBSERVATION_FILE_MAX)) return null;
  if (o.urgent && o.kind !== "vulnerability") return null;
  return { kind: o.kind, title, files, text, urgent: o.urgent };
}

export function entryFrom(a: { id: string; ticket: string; event: string | null; at: string; author: NotebookAuthor }, o: QaObservation): NotebookEntry | null {
  const c = cleanObservation(o);
  if (c === null || !isEntryId(a.id) || !isTicketId(a.ticket)) return null;
  return { id: a.id, ticket: a.ticket, event: a.event, at: a.at, author: a.author, ...c };
}

// Relire une entrée du disque : une valeur que personne d'autre que l'orchestrateur n'a pu écrire, relue pourtant comme
// une donnée (un fichier édité à la main, ou d'une version à venir) ; ce qui ne se lit pas est sauté.
export function parseEntry(v: unknown): NotebookEntry | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "string" || typeof o.ticket !== "string" || typeof o.at !== "string" || typeof o.title !== "string" || typeof o.text !== "string") return null;
  if (!(o.event === null || typeof o.event === "string") || typeof o.urgent !== "boolean") return null;
  if (!Array.isArray(o.files) || !o.files.every((f) => typeof f === "string")) return null;
  const author = o.author === "human-review" ? "pilot" : o.author;
  if (!(NOTEBOOK_AUTHORS as readonly string[]).includes(author as string)) return null;
  return entryFrom({ id: o.id, ticket: o.ticket, event: o.event as string | null, at: o.at, author: author as NotebookAuthor },
    { kind: o.kind as NotebookKind, title: o.title, files: o.files as string[], text: o.text, urgent: o.urgent });
}

// Urgentes d'abord, puis les plus récentes ; à date égale, l'identifiant décide (un ordre stable).
export function sortEntries(entries: NotebookEntry[]): NotebookEntry[] {
  return [...entries].sort((a, b) => Number(b.urgent) - Number(a.urgent) || (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? -1 : 1));
}
