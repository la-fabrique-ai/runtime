// La borne de la boucle QA/correctifs (décision du mainteneur, spec §3) : au
// deuxième verdict ko de suite d'un ticket, l'orchestrateur ne crée aucun
// correctif ; il garde les défauts dans le ticket et l'envoie à l'humain.
//
// Le compte se relit dans le ticket, jamais ailleurs : à chaque verdict,
// l'orchestrateur écrit un commentaire (auteur `orchestrator`, genre `note`)
// dont la première ligne est `[forge qa] <ok|ko> event <id>: <issue>`. « De
// suite » : depuis le dernier verdict qui a envoyé le ticket en human-review
// (ok, ou ko retenu), ou depuis le premier. L'id de l'évènement rend chaque
// verdict unique : relu, il ne compte pas deux fois. La deuxième ligne,
// `Sub-tasks done when decided: <n>.`, dit où en était le ticket : relu pendant
// le même passage en qa (un statut qui a échoué), l'évènement reprend l'issue
// déjà décidée ; relu après un autre tour (le nombre a grandi : des correctifs
// faits, une revue), il ne s'applique plus.
import type { Comment, Ticket } from "../tickets/model.ts";
import type { QaReport } from "./host.ts";

export const VERDICT_AUTHOR = "orchestrator";
export type Outcome = "fixes" | "held for the human" | "to human review";
// `done` : les sous-tâches finies à la décision, null si la ligne manque.
export type Verdict = { verdict: "ok" | "ko"; event: number; outcome: Outcome; done: number | null };

const LINE = /^\[forge qa\] (ok|ko) event ([1-9][0-9]{0,15}): (fixes|held for the human|to human review)$/;
const DONE = /^Sub-tasks done when decided: (0|[1-9][0-9]{0,8})\.$/;

// Les verdicts d'un ticket, du plus ancien au plus récent.
export function verdictsOf(comments: Comment[]): Verdict[] {
  const out: Verdict[] = [];
  for (const c of comments) {
    if (c.author !== VERDICT_AUTHOR || c.kind !== "note") continue;
    const [first, second] = c.text.split("\n", 2);
    const m = LINE.exec(first ?? "");
    if (!m) continue;
    const d = DONE.exec(second ?? "");
    out.push({ verdict: m[1] as "ok" | "ko", event: Number(m[2]), outcome: m[3] as Outcome, done: d ? Number(d[1]) : null });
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
// sauf s'il suit déjà un ko de suite. Un ko sans défaut (l'hôte le refuse à
// `done`) ne ferait aucun correctif et renverrait le ticket en qa : il va à
// l'humain.
export function decide(qa: QaReport, verdicts: Verdict[]): Outcome {
  if (qa.verdict === "ok") return "to human review";
  if (qa.defects.length === 0) return "held for the human";
  return koStreak(verdicts) >= 1 ? "held for the human" : "fixes";
}

// Le commentaire d'un verdict. Retenu, il garde chaque défaut avec sa
// sous-tâche, tel que la QA l'a écrit : aucun n'est perdu faute d'être devenu
// un correctif.
// Après les deux premières lignes, ce que la QA a lancé (« Ran: »), que
// l'humain lit dans le ticket sans chercher le compte rendu.
export function verdictText(ev: number, qa: QaReport, outcome: Outcome, done: number): string {
  const head = `[forge qa] ${qa.verdict} event ${ev}: ${outcome}\nSub-tasks done when decided: ${done}.`;
  const ran = qa.ran.length === 0 ? "" : `\nRan:\n${qa.ran.map((r) => `- ${r}`).join("\n")}\n`;
  if (outcome !== "held for the human") return `${head}\n${ran}`;
  if (qa.defects.length === 0) {
    return `${head}\n${ran}\nThe QA said ko without naming a defect: no fix was created, the human decides with the Pilot.\n`;
  }
  const defects = qa.defects.map((d) => `- ${d.subtask ?? "(transverse)"}: ${d.text}`).join("\n");
  return `${head}\n${ran}\nA second QA in a row found defects: no fix was created, the human decides with the Pilot.\n\n${defects}\n`;
}

// Le dernier verdict du ticket, pour forge ship et forge team status : null
// sans QA. `held` : un ticket en human-review après deux QA en échec.
export function lastVerdict(comments: Comment[]): Verdict | null {
  return verdictsOf(comments).at(-1) ?? null;
}

export const heldForHuman = (t: Ticket, comments: Comment[]): boolean =>
  t.status === "human-review" && lastVerdict(comments)?.outcome === "held for the human";
