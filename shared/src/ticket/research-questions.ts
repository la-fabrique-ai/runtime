// T-144 : les questions qu'une mission de développement rend avec `forge-team done --questions-file <fichier>` (une recherche
// qui a fini et trouvé ce que l'humain doit trancher). Une forme et des bornes, que l'hôte et l'orchestrateur vérifient par
// ce seul code ; les secrets, que seul l'hôte connaît, sont refusés par l'hôte. Une question est un texte d'agent : une donnée.
//
// Le fichier est un tableau JSON, au plus RESEARCH_QUESTIONS_MAX questions :
//   [{ "type": "functional|technical|security", "question": "...", "decides": "...", "choices": ["..."], "recommended": "..." }]
// `choices` et `recommended` sont facultatifs ; tout autre champ est refusé.
import { isQuestionType, type QuestionType } from "./model.ts";

export const RESEARCH_QUESTIONS_MAX = 5;
export const RESEARCH_QUESTION_MAX = 2_000;
export const RESEARCH_DECIDES_MAX = 600;
export const RESEARCH_CHOICES_MAX = 6;
export const RESEARCH_CHOICE_MAX = 300;
export const RESEARCH_RECOMMENDED_MAX = 1_000;

// Le contexte d'une demande ouverte par ces questions : une ligne que seul l'orchestrateur écrit. Il fait deux choses :
// la demande reste ouverte (donc retient la suite) même quand sa sous-tâche, finie sans commit, est sortie de la pile ;
// et ses réponses vont à toutes les missions suivantes du ticket, pas seulement à la sous-tâche qui l'a posée.
export const RESEARCH_CONTEXT = "research question";
export const isResearchQuestion = (r: { context: string | null }): boolean => r.context === RESEARCH_CONTEXT;

export type ResearchQuestion = {
  type: QuestionType;
  question: string;
  decides: string;
  choices: string[];
  recommended: string | null;
};

const FIELDS = ["type", "question", "decides", "choices", "recommended"];
const bytes = (s: string): number => Buffer.byteLength(s, "utf8");

// Une chaîne non vide et bornée en octets, ou l'erreur qui dit laquelle.
function text(v: unknown, at: string, max: number): string {
  if (typeof v !== "string" || v.trim() === "") throw new Error(`${at} must be a non-empty string`);
  if (bytes(v) > max) throw new Error(`${at} is longer than ${max} bytes`);
  return v;
}

// La liste vérifiée, sous sa forme complète (`choices` vide et `recommended` null quand ils manquent) ; l'erreur dit le champ.
export function parseResearchQuestions(raw: unknown): ResearchQuestion[] {
  if (!Array.isArray(raw)) throw new Error("questions must be a list");
  if (raw.length === 0) throw new Error("questions is empty: leave the file out when there is nothing to ask");
  if (raw.length > RESEARCH_QUESTIONS_MAX) throw new Error(`at most ${RESEARCH_QUESTIONS_MAX} questions, not ${raw.length}`);
  return raw.map((x, i): ResearchQuestion => {
    const at = `questions[${i}]`;
    if (typeof x !== "object" || x === null || Array.isArray(x)) throw new Error(`${at} must be an object`);
    const o = x as Record<string, unknown>;
    const extra = Object.keys(o).find((k) => !FIELDS.includes(k));
    if (extra !== undefined) throw new Error(`${at} has an unknown field: ${extra.slice(0, 40)}`);
    if (!isQuestionType(o.type)) throw new Error(`${at}.type must be functional, technical or security`);
    const question = text(o.question, `${at}.question`, RESEARCH_QUESTION_MAX);
    const decides = text(o.decides, `${at}.decides`, RESEARCH_DECIDES_MAX);
    let choices: string[] = [];
    if (o.choices !== undefined) {
      if (!Array.isArray(o.choices) || o.choices.length === 0) throw new Error(`${at}.choices must be a non-empty list, or left out`);
      if (o.choices.length > RESEARCH_CHOICES_MAX) throw new Error(`${at}.choices: at most ${RESEARCH_CHOICES_MAX} choices`);
      choices = o.choices.map((c, j) => text(c, `${at}.choices[${j}]`, RESEARCH_CHOICE_MAX));
    }
    const recommended = o.recommended === undefined ? null : text(o.recommended, `${at}.recommended`, RESEARCH_RECOMMENDED_MAX);
    return { type: o.type, question, decides, choices, recommended };
  });
}

// Tous les textes d'une question que l'hôte passe à la liste des secrets.
export const researchTexts = (q: ResearchQuestion): string[] => [q.question, q.decides, ...q.choices, ...(q.recommended === null ? [] : [q.recommended])];

// Le texte de la demande du ticket : la question, ce qu'elle tranche, les choix.
export function researchRequestText(q: ResearchQuestion): string {
  return [q.question, "", `Decides: ${q.decides}`, ...(q.choices.length === 0 ? [] : ["", "Choices:", ...q.choices.map((c) => `- ${c}`)])].join("\n");
}
