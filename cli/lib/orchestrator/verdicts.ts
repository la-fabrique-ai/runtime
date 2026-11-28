// La borne de la boucle QA/correctifs (décision du mainteneur, spec §3) : au
// deuxième verdict ko de suite d'un ticket, l'orchestrateur ne crée aucun
// correctif ; il garde les défauts dans le ticket et l'envoie à l'humain.
//
// Le compte se relit dans le ticket, jamais ailleurs : à chaque verdict,
// l'orchestrateur écrit un commentaire (auteur `orchestrator`, genre `note`)
// dont la première ligne est `[forge qa] <ok|ko> event <id>: <issue>`. « De
// suite » : depuis le dernier verdict qui a envoyé le ticket en human-review
// (ok, ou ko retenu), ou depuis le premier. L'id de l'évènement rend chaque
// verdict unique : relu, il ne compte pas deux fois.
import type { Comment, Ticket } from "../tickets/model.ts";
import type { QaReport } from "./host.ts";

export const VERDICT_AUTHOR = "orchestrator";
export type Outcome = "fixes" | "held for the human" | "to human review";
export type Verdict = { verdict: "ok" | "ko"; event: number; outcome: Outcome };

const LINE = /^\[forge qa\] (ok|ko) event ([1-9][0-9]{0,15}): (fixes|held for the human|to human review)$/;

// Les verdicts d'un ticket, du plus ancien au plus récent.
export function verdictsOf(comments: Comment[]): Verdict[] {
  const out: Verdict[] = [];
  for (const c of comments) {
    if (c.author !== VERDICT_AUTHOR || c.kind !== "note") continue;
    const m = LINE.exec(c.text.split("\n", 1)[0] ?? "");
    if (m) out.push({ verdict: m[1] as "ok" | "ko", event: Number(m[2]), outcome: m[3] as Outcome });
  }
  return out;
}

// Les ko qui ont créé des correctifs depuis le dernier passage en human-review.
export function koStreak(verdicts: Verdict[]): number {
  let n = 0;
  for (const v of verdicts) n = v.outcome === "fixes" ? n + 1 : 0;
  return n;
}

// Ce que décide un verdict : un ok, en human-review ; un ko, des correctifs,
// sauf s'il suit déjà un ko de suite.
export function decide(qa: QaReport, verdicts: Verdict[]): Outcome {
  if (qa.verdict === "ok") return "to human review";
  return koStreak(verdicts) >= 1 ? "held for the human" : "fixes";
}

// Le commentaire d'un verdict. Retenu, il garde chaque défaut avec sa
// sous-tâche, tel que la QA l'a écrit : aucun n'est perdu faute d'être devenu
// un correctif.
export function verdictText(ev: number, qa: QaReport, outcome: Outcome): string {
  const head = `[forge qa] ${qa.verdict} event ${ev}: ${outcome}`;
  if (outcome !== "held for the human") return `${head}\n`;
  const defects = qa.defects.map((d) => `- ${d.subtask ?? "(transverse)"}: ${d.text}`).join("\n");
  return `${head}\n\nA second QA in a row found defects: no fix was created, the human decides with the Pilot.\n\n${defects}\n`;
}

// Le dernier verdict du ticket, pour forge ship et forge team status : null
// sans QA. `held` : un ticket en human-review après deux QA en échec.
export function lastVerdict(comments: Comment[]): Verdict | null {
  return verdictsOf(comments).at(-1) ?? null;
}

export const heldForHuman = (t: Ticket, comments: Comment[]): boolean =>
  t.status === "human-review" && lastVerdict(comments)?.outcome === "held for the human";
