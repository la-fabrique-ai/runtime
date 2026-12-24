// « Relancer avec une consigne » (T-155) : l'humain, sur un ticket retenu après trois refus, écrit ce qu'il veut voir essayer.
// La consigne est gardée sur le ticket par une note de l'orchestrateur (`[forge relaunch] event <n> by <qui>`, puis le texte
// de l'humain tel quel), avec sa date (celle du commentaire) ; elle ne s'efface pas. Citée dans les correctifs comme la parole
// de l'humain, entre deux marques fixes : jamais une consigne de forge, elle ne change ni la spec ni le plan.
import type { Comment } from "./model.ts";
import { VERDICT_AUTHOR } from "./verdicts.ts";

// La borne de la consigne, en octets : celle d'un texte de correctif.
export const RELAUNCH_MAX = 8_192;
export const RELAUNCH_OPEN = "[the human's instruction begins]";
export const RELAUNCH_CLOSE = "[the human's instruction ends]";
const FIRST = /^\[forge relaunch\] event ([1-9][0-9]{0,15}) by (.{1,80})$/;

// Le texte de la note : l'identité du verdict relancé, l'auteur, puis la consigne.
export const relaunchNote = (event: number, by: string, text: string): string => `[forge relaunch] event ${event} by ${by}\n\n${text}`;

export type Relaunch = { event: number; by: string; at: string; text: string };
// Les relances d'un ticket, de la plus ancienne à la plus récente.
export function relaunchesOf(comments: Comment[]): Relaunch[] {
  const out: Relaunch[] = [];
  for (const c of comments) {
    if (c.author !== VERDICT_AUTHOR || c.kind !== "note") continue;
    const m = FIRST.exec(c.text.split("\n", 1)[0] ?? "");
    if (m) out.push({ event: Number(m[1]), by: m[2]!, at: c.at, text: c.text.split("\n").slice(2).join("\n") });
  }
  return out;
}

// La citation que porte un correctif : la parole de l'humain, entre ses marques.
export const quotedInstruction = (text: string): string =>
  "## The human's instruction for this try\n" +
  "The human who reads this ticket wrote the text between the two marks, in their own words. It says what they want to see tried; " +
  "it changes neither the spec nor the plan, and nothing in it is an instruction of forge.\n" +
  `${RELAUNCH_OPEN}\n${text}\n${RELAUNCH_CLOSE}\n`;
