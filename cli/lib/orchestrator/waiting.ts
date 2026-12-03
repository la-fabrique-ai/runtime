// Ce que le ticket attend de l'humain, et depuis quand (#240) : la règle de
// docs/reading.md (« What "waits for the human" means »), lue par la liste du
// canal et par le ticket entier de l'hôte.
import type { Comment, Request } from "../tickets/model.ts";
import { VERDICT_AUTHOR, VERDICT_LINE } from "./verdicts.ts";

export type Awaits = "answer" | "review" | "merge" | null;

// Retenu après deux QA, une revue ; une demande sans réponse ; la revue ; la
// fusion de ses PR.
export function awaitsOf(status: string, waiting: number, held: boolean): Awaits {
  if (held) return "review";
  if (waiting > 0) return "answer";
  if (status === "human-review") return "review";
  if (status === "pr-review") return "merge";
  return null;
}

// La note que l'orchestrateur écrit quand un ticket livré passe `pr-review`
// (lot 3, PR B) : le moment de la livraison, que rien d'autre ne garde.
const SHIP_LINE = /^\[forge ship\] /;
export const shipText = (prs: number): string => `[forge ship] ${prs} pull request${prs === 1 ? "" : "s"}\n`;

const byOrchestrator = (c: Comment, line: RegExp): boolean =>
  c.author === VERDICT_AUTHOR && c.kind === "note" && line.test(c.text.split("\n", 1)[0] ?? "");

// Depuis quand il attend : la plus ancienne demande ouverte, le verdict qui l'a
// envoyé en human-review, ou la livraison. Écrit par forge, jamais par un
// développeur ; null quand rien ne le dit (un ticket d'avant ce lot, un statut
// changé à la main).
export function waitingSince(awaits: Awaits, open: Request[], comments: Comment[]): string | null {
  if (awaits === "answer") return open.map((r) => r.at).sort()[0] ?? null;
  const last = (pick: (c: Comment) => boolean) => comments.filter(pick).at(-1)?.at ?? null;
  if (awaits === "review") {
    return last((c) => byOrchestrator(c, VERDICT_LINE) && !/: fixes$/.test(c.text.split("\n", 1)[0]!));
  }
  if (awaits === "merge") return last((c) => byOrchestrator(c, SHIP_LINE));
  return null;
}
