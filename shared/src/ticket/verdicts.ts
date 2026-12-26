// La borne de la boucle QA/correctifs (décision du mainteneur, spec §3) : au
// troisième verdict ko de suite d'un ticket (deux avant T-143), l'orchestrateur
// ne crée aucun correctif ; il garde les défauts dans le ticket et l'envoie à l'humain.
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
import { isCommentId, isSubtaskId, type Comment, type Run, type Ticket } from "./model.ts";
import { allDefects, DEFECT_REASONS, type DefectReason, type QaReport } from "../container-api/missions.ts";

export const VERDICT_AUTHOR = "orchestrator";
export type Outcome = "fixes" | "held for the human" | "to human review";
// `done` : les sous-tâches finies à la décision, null si la ligne manque.
export type Verdict = { verdict: "ok" | "ko"; event: number; outcome: Outcome; done: number | null };

export const VERDICT_LINE = /^\[forge qa\] (ok|ko) event ([1-9][0-9]{0,15}): (fixes|held for the human|to human review)$/;
const DONE = /^Sub-tasks done when decided: (0|[1-9][0-9]{0,8})\.$/;

// Les verdicts d'un ticket, du plus ancien au plus récent.
export function verdictsOf(comments: Comment[]): Verdict[] {
  const out: Verdict[] = [];
  for (const c of comments) {
    if (c.author !== VERDICT_AUTHOR || c.kind !== "note") continue;
    const [first, second] = c.text.split("\n", 2);
    const m = VERDICT_LINE.exec(first ?? "");
    if (!m) continue;
    const d = DONE.exec(second ?? "");
    out.push({ verdict: m[1] as "ok" | "ko", event: Number(m[2]), outcome: m[3] as Outcome, done: d ? Number(d[1]) : null });
  }
  return out;
}

// Les refus de suite avant de retenir le ticket pour l'humain (T-143) : les deux premiers créent des correctifs, le troisième retient.
export const KO_LIMIT = 3;

// Les ko qui ont créé des correctifs depuis le dernier passage en human-review (ok, ou ko retenu : le compte repart de zéro,
// donc aussi quand l'humain relance un ticket retenu).
export function koStreak(verdicts: Verdict[]): number {
  let n = 0;
  for (const v of verdicts) n = v.outcome === "fixes" ? n + 1 : 0;
  return n;
}

// Ce que décide un verdict : un ok, en human-review ; un ko, des correctifs,
// sauf s'il suit déjà KO_LIMIT - 1 ko de suite. Un ko sans défaut (l'hôte le refuse à
// `done`) ne ferait aucun correctif et renverrait le ticket en qa : il va à
// l'humain.
export function decide(qa: QaReport, verdicts: Verdict[]): Outcome {
  if (qa.verdict === "ok") return "to human review";
  if (allDefects(qa).length === 0) return "held for the human";
  return koStreak(verdicts) >= KO_LIMIT - 1 ? "held for the human" : "fixes";
}

// Le commentaire d'un verdict. Retenu, il garde chaque défaut avec sa
// sous-tâche, tel que la QA l'a écrit : aucun n'est perdu faute d'être devenu
// un correctif.
// Après les deux premières lignes, ce que la QA a lancé (« Ran: »), que
// l'humain lit dans le ticket sans chercher le compte rendu.
// Puis la sous-tâche testée (« Tested: ») et les correctifs créés (« Fixes: »),
// et chaque défaut, une ligne `- <sous-tâche>: <texte>` dont les lignes
// suivantes sont indentées : forge ticket --json les relit (#240). « Report: »
// nomme le commentaire qa-report du même passage.
export function verdictText(
  ev: number, qa: QaReport, outcome: Outcome, done: number, tested: string | null = null, fixes: string[] = [], report: string | null = null,
): string {
  const head = `[forge qa] ${qa.verdict} event ${ev}: ${outcome}\nSub-tasks done when decided: ${done}.` +
    (tested === null ? "" : `\nTested: ${tested}.`) + (fixes.length === 0 ? "" : `\nFixes: ${fixes.join(", ")}.`) +
    (report === null ? "" : `\nReport: ${report}.`) +
    // Le commit que la relecture de la QA a couvert (T-118) : le compte rendu de revue dit sur quel commit chaque QA a porté.
    (/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(qa.review?.commit ?? "") ? `\nCommit: ${qa.review!.commit}.` : "");
  // Une entrée ou un défaut de plusieurs lignes : ses lignes suivantes indentées.
  const indent = (t: string) => t.replace(/\n+$/, "").replace(/\n/g, "\n  ");
  const ran = qa.ran.length === 0 ? "" : `\nRan:\n${qa.ran.map((r) => `- ${indent(r)}`).join("\n")}\n`;
  const all = allDefects(qa);
  // La raison (T-143), quand le défaut en a une, ouvre son texte : `- <sous-tâche>: [<raison>] <texte>`. Un lecteur d'avant la lit dans le texte.
  const defects = all.map((d) => `- ${d.subtask ?? "(transverse)"}: ${d.reason === undefined ? "" : `[${d.reason}] `}${d.security === true ? `${SECURITY_MARK} ` : ""}${indent(d.text)}`).join("\n");
  if (outcome !== "held for the human") return all.length === 0 ? `${head}\n${ran}` : `${head}\n${ran}\nDefects:\n${defects}\n`;
  if (all.length === 0) {
    return `${head}\n${ran}\n${NO_DEFECT}\n`;
  }
  return `${head}\n${ran}\nThe QA found defects ${KO_LIMIT} times in a row: no fix was created, the human decides with the Pilot.\n\n${defects}\n`;
}

// La phrase d'un ko retenu sans défaut nommé, que heldReason relit.
const NO_DEFECT = "The QA said ko without naming a defect: no fix was created, the human decides with the Pilot.";

// Un passage de QA, tel que forge ticket --json le rend (#240). Un verdict
// d'avant ces lignes n'a ni sous-tâche testée, ni correctifs, ni (sauf retenu)
// défauts : null et des listes vides.
export type QaPass = {
  verdict: "ok" | "ko"; event: number; outcome: Outcome; at: string; subtask: string | null;
  ran: string[]; defects: { subtask: string | null; text: string; reason?: DefectReason; security?: true }[]; fixes: string[]; reportId: string | null;
  // Le commit que la QA a testé (ligne « Commit » du verdict, T-173) ; null pour un verdict d'avant cette ligne.
  commit: string | null;
};

// Le préfixe des tickets se règle (project.tickets.prefix) : isSubtaskId.
const DEFECT = /^- (\S+): (.*)$/;
// La marque de sécurité d'un défaut (T-155), en tête de son texte dans le commentaire du verdict, après la raison.
export const SECURITY_MARK = "[security]";
const REASON = new RegExp(`^\\[(${DEFECT_REASONS.join("|")})\\] `);

export function qaPasses(comments: Comment[]): QaPass[] {
  const out: QaPass[] = [];
  // Le dernier qa-report depuis le verdict précédent : celui d'un verdict
  // d'avant la ligne « Report: », que l'orchestrateur écrit juste avant lui.
  let lastReport: string | null = null;
  for (const c of comments) {
    if (c.kind === "qa-report") lastReport = c.id;
    if (c.author !== VERDICT_AUTHOR || c.kind !== "note") continue;
    const lines = c.text.split("\n");
    const m = VERDICT_LINE.exec(lines[0] ?? "");
    if (!m) continue;
    // L'en-tête seul, jusqu'à la première ligne vide : une entrée de « Ran: »
    // ou un défaut ne s'y lit jamais.
    const end = lines.indexOf("");
    const header = lines.slice(1, end < 0 ? lines.length : end);
    const tested = header.map((l) => /^Tested: (.+)\.$/.exec(l)?.[1]).find((x) => isSubtaskId(x)) ?? null;
    const fixesLine = header.map((l) => /^Fixes: (.+)\.$/.exec(l)?.[1]).find((x) => x !== undefined);
    const fixes = fixesLine === undefined ? [] : fixesLine.split(", ").filter((x) => isSubtaskId(x));
    const commit = header.map((l) => /^Commit: ([0-9a-f]{40}|[0-9a-f]{64})\.$/.exec(l)?.[1]).find((x) => x !== undefined) ?? null;
    const named = header.map((l) => /^Report: (.+)\.$/.exec(l)?.[1]).find((x) => isCommentId(x));
    const reportId = named ?? lastReport;
    lastReport = null;
    const ran: string[] = [];
    const defects: { subtask: string | null; text: string; reason?: DefectReason; security?: true }[] = [];
    let section: "head" | "ran" | "rest" = "head";
    for (const l of lines.slice(1)) {
      if (l === "Ran:") { section = "ran"; continue; }
      if (section === "ran") {
        if (l.startsWith("- ")) { ran.push(l.slice(2)); continue; }
        if (l.startsWith("  ") && ran.length > 0) { ran[ran.length - 1] += `\n${l.slice(2)}`; continue; }
        section = "rest";
      }
      if (section === "head" && l === "") { section = "rest"; continue; }
      if (section !== "rest") continue;
      const d = DEFECT.exec(l);
      if (d && (d[1] === "(transverse)" || isSubtaskId(d[1]))) {
        // La raison (T-143) : `[<raison>] ` en tête du texte, un mot de la liste fermée ; un autre crochet reste dans le texte.
        const r = REASON.exec(d[2]!);
        let body = r ? d[2]!.slice(r[0].length) : d[2]!;
        // La marque de sécurité (T-155) suit la raison ; un texte d'avant ne l'a pas.
        const sec = body.startsWith(`${SECURITY_MARK} `);
        if (sec) body = body.slice(SECURITY_MARK.length + 1);
        defects.push({ subtask: d[1] === "(transverse)" ? null : d[1], text: body, ...(r ? { reason: r[1] as DefectReason } : {}), ...(sec ? { security: true as const } : {}) });
      }
      else if (l.startsWith("  ") && defects.length > 0) defects[defects.length - 1].text += `\n${l.slice(2)}`;
    }
    out.push({ verdict: m[1] as "ok" | "ko", event: Number(m[2]), outcome: m[3] as Outcome, at: c.at, subtask: tested, ran, defects, fixes, reportId, commit });
  }
  return out;
}

// Le dernier verdict du ticket, pour forge ship et forge team status : null
// sans QA. `held` : un ticket en human-review après KO_LIMIT QA en échec.
export function lastVerdict(comments: Comment[]): Verdict | null {
  return verdictsOf(comments).at(-1) ?? null;
}

export const heldForHuman = (t: Ticket, comments: Comment[]): boolean =>
  t.status === "human-review" && lastVerdict(comments)?.outcome === "held for the human";

// Pourquoi un ticket est retenu (#240, lot 1) : « two-kos » (le mot est resté, un poste d'avant le lit ; il dit aujourd'hui
// KO_LIMIT QA de suite), les QA de suite ont trouvé des défauts ; « no-defect », la QA a dit ko sans en nommer.
// null pour un ticket qui n'est pas retenu.
export type HeldReason = "two-kos" | "no-defect";
export function heldReason(t: Ticket, comments: Comment[]): HeldReason | null {
  if (!heldForHuman(t, comments)) return null;
  const last = comments.filter((c) => c.author === VERDICT_AUTHOR && c.kind === "note" && VERDICT_LINE.test(c.text.split("\n", 1)[0] ?? "")).at(-1);
  return last !== undefined && last.text.split("\n").includes(NO_DEFECT) ? "no-defect" : "two-kos";
}

// Ce que la revue a vu et que forge ship relit (T-72) : un ticket que le replacement a renvoyé en `dev` ou en `qa`
// porte encore le contenu de son dernier verdict ok. `unchanged` : ce verdict est un ok qui a envoyé le ticket à la
// revue, aucune sous-tâche n'est en cours, le nombre de sous-tâches finies est celui que le verdict a noté (un
// correctif ou une sous-tâche finis depuis le changeraient), et aucun agent n'a touché une branche depuis (T-95).
// Le contenu se lit à ce qui s'est passé après le verdict, jamais aux sommets : le replacement d'un ticket à moitié
// livré réécrit toujours les sommets, et c'est justement le cas que cette règle laisse livrer. Un replacement par le
// programme de l'hôte rejoue les commits sans conflit, sans changer ce qu'ils font : il ne change rien ici. Un agent
// (une résolution de conflit, une mission de rebase ou de développement lancée depuis) peut changer le contenu sans que
// rien d'autre ne le dise : `[forge rebase]` après le verdict, ou une mission dev/rebase démarrée après lui, le
// change. `changed` : ce qui a bougé, nommé. Un verdict sans ce nombre, ou aucun verdict ok : rien n'est tenu pour vu.
// Un ticket qui n'est pas en `dev` ou `qa` n'est pas concerné : `unchanged` y est faux.
export type ReviewSeen = { unchanged: boolean; changed: string[] };
export function reviewSeen(t: { status: string }, subtasks: { id: string; status: string }[], comments: Comment[], runs: Run[]): ReviewSeen {
  const last = lastVerdict(comments);
  if (last === null || last.verdict !== "ok" || last.outcome !== "to human review" || last.done === null) {
    return { unchanged: false, changed: [] };
  }
  const changed = subtasks.filter((s) => s.status !== "done" && s.status !== "cancelled").map((s) => `${s.id} is not done`);
  const done = subtasks.filter((s) => s.status === "done").length;
  if (done !== last.done) changed.push(`${done} sub-tasks are done, ${last.done} when the review decided`);
  // Le verdict est le dernier commentaire de verdict : ses suivants, et les missions démarrées après lui.
  const at = comments.findLastIndex((c) => c.author === VERDICT_AUTHOR && c.kind === "note" && VERDICT_LINE.test(c.text.split("\n", 1)[0] ?? ""));
  const when = Date.parse(comments[at]!.at);
  for (const c of comments.slice(at + 1)) {
    if (c.author === VERDICT_AUTHOR && c.kind === "note" && c.text.startsWith("[forge rebase]")) changed.push(`${c.subtask ?? "a branch"} was sent to an agent to be replaced`);
  }
  for (const r of runs) {
    if ((r.kind === "dev" || r.kind === "rebase") && (Number.isNaN(when) || Date.parse(r.startedAt) > when)) changed.push(`${r.subtask} was worked on by an agent`);
  }
  return { unchanged: changed.length === 0 && (t.status === "dev" || t.status === "qa"), changed: [...new Set(changed)] };
}

// Un ticket déjà passé par la revue de l'humain : un verdict l'a envoyé en
// human-review (ok, ou ko retenu). Repassé en `dev` par ses corrections, il
// passe avant un ticket jamais revu, à priorité égale.
export const wasReviewed = (comments: Comment[]): boolean =>
  verdictsOf(comments).some((v) => v.outcome !== "fixes");

// Pourquoi un ticket est « à vous », dit par un champ de lecture de plus (T-155) : `heldReason` garde ses deux valeurs
// (une valeur neuve dans cette liste fermée ferait refuser la lecture d'un poste plus ancien). « three-refusals » : la QA a
// refusé KO_LIMIT fois de suite en nommant des défauts. null : pas retenu, ou retenu sans défaut nommé.
export type HeldCause = "three-refusals";
export function heldCause(t: Ticket, comments: Comment[]): HeldCause | null {
  return heldReason(t, comments) === "two-kos" ? "three-refusals" : null;
}
