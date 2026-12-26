// Les demandes au Pilote d'un ticket (T-161.2) : combien de lignes forge lui a tapées sans dépôt en retour, et s'il a
// renoncé. Rien n'est gardé ailleurs que dans le ticket, par des notes à marqueur de l'orchestrateur (le modèle des
// notes `[forge pr]`) : elles survivent à un redémarrage, l'humain les voit, aucun champ du connecteur n'est ajouté.
//   [forge pilot] asked        : une ligne de demande a été tapée (seulement une ligne réellement tapée)
//   [forge pilot] gave up silent : le Pilote n'a pas répondu après la ligne d'origine et ses reprises
//   [forge pilot] gave up stuck  : la session du Pilote est restée bloquée ou illisible au-delà du délai
//   [forge pilot] reset        : l'humain a agi de nouveau, ou relancé le Pilote : le compte repart de zéro
// Le compte ne compte que ce qui suit la dernière remise à zéro et le dernier dépôt du Pilote (`pilotWroteAt`, un verbe
// qui écrit) : lu du ticket, jamais de ce que dit le Pilote. L'auteur est celui de l'orchestrateur, jamais un agent.
import type { Comment } from "./model.ts";

// L'auteur des notes de l'orchestrateur (REPORT_AUTHOR de review.ts, qui tire trop de choses pour être importé ici).
const AUTHOR = "orchestrator";
export const PILOT_MARK = "[forge pilot]";
export const ASKED_NOTE = `${PILOT_MARK} asked`;
export const RESET_NOTE = `${PILOT_MARK} reset`;
export const GAVE_UP_NOTE = `${PILOT_MARK} gave up`;
export const GIVE_UP_CODES = ["silent", "stuck"] as const;
export type GiveUp = (typeof GIVE_UP_CODES)[number];

// La ligne d'origine, puis deux reprises au plus : trois lignes tapées sans dépôt, puis le ticket passe « à vous ».
export const ASKS_MAX = 3;

export const askedNote = (): string => ASKED_NOTE;
export const resetNote = (): string => RESET_NOTE;
export const gaveUpNote = (code: GiveUp): string => `${GAVE_UP_NOTE} ${code}`;

export type PilotAsks = { count: number; lastAt: string | null; gaveUp: { code: GiveUp; at: string } | null };

export function pilotAsks(comments: Comment[], pilotWroteAt: string | null): PilotAsks {
  const notes = comments
    .filter((c) => c.author === AUTHOR && c.kind === "note" && c.text.startsWith(PILOT_MARK) && Number.isFinite(Date.parse(c.at)))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const wrote = pilotWroteAt === null ? Number.NEGATIVE_INFINITY : Date.parse(pilotWroteAt);
  let from = Number.isFinite(wrote) ? wrote : Number.NEGATIVE_INFINITY;
  for (const c of notes) if (c.text === RESET_NOTE) from = Math.max(from, Date.parse(c.at));
  let count = 0;
  let lastAt: string | null = null;
  let gaveUp: PilotAsks["gaveUp"] = null;
  for (const c of notes) {
    if (Date.parse(c.at) <= from) continue;
    if (c.text === ASKED_NOTE) { count++; lastAt = c.at; }
    else if (c.text.startsWith(`${GAVE_UP_NOTE} `)) {
      const code = c.text.slice(GAVE_UP_NOTE.length + 1);
      if ((GIVE_UP_CODES as readonly string[]).includes(code)) gaveUp = { code: code as GiveUp, at: c.at };
    }
  }
  return { count, lastAt, gaveUp };
}

// Ce que la lecture d'un ticket dit de la renonciation : null sans préparation, ou quand l'humain a agi, relancé le Pilote ou que le
// Pilote a déposé depuis.
export const gaveUpOf = (prep: { pilotWroteAt: string | null } | null, comments: Comment[]): PilotAsks["gaveUp"] =>
  prep === null ? null : pilotAsks(comments, prep.pilotWroteAt).gaveUp;
