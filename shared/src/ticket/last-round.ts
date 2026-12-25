// Ce que reproche le dernier tour de QA d'un ticket retenu (T-173), lu une seule fois pour les trois lectures (`forge-team ticket`,
// `forge ticket` et sa forme JSON, la page du ticket de la console). En tête, les défauts du dernier tour, chacun avec sa sous-tâche
// et le commit testé ; à part, ceux des tours d'avant du compte en cours (depuis la dernière reprise : le compte repart de zéro à
// chaque verdict qui a envoyé le ticket à l'humain), chacun avec le seul sort que le programme établit : « un correctif a été livré ».
// Le programme ne dit jamais qu'un défaut est corrigé. Le lien défaut-correctif ne tient que par la ligne « Fixes » du verdict et le
// texte du correctif (« Defects to fix », défauts numérotés) : un défaut d'une relance ou d'une revue de l'humain n'a pas de lien et
// n'est pas marqué. Un défaut que le dernier tour répète mot pour mot n'est listé qu'en tête ; deux textes différents restent deux défauts.
// Le texte d'un défaut est un texte d'agent : nettoyé et borné ici, donc dans chaque lecture, jamais suivi.
import { heldForHuman, qaPasses, type QaPass } from "./verdicts.ts";
import type { Comment, Subtask, Ticket } from "./model.ts";

// Les bornes : le texte d'un défaut (en caractères) et les défauts d'un tour ; le reste est compté dans `omitted`.
export const ROUND_TEXT_MAX = 1_000;
export const ROUND_DEFECTS_MAX = 30;

export type RoundDefect = { subtask: string | null; text: string; security?: true };
// `fixDelivered` : les correctifs créés pour ce défaut qui sont terminés (statut done) ; absent : le programme n'établit rien.
export type EarlierDefect = RoundDefect & { fixDelivered?: string[] };
// `commit` : le commit que la QA a testé (ligne « Commit » du verdict) ; null pour un verdict d'avant cette ligne.
export type Round<D> = { event: number; commit: string | null; defects: D[]; omitted: number };
export type LastRound = { last: Round<RoundDefect>; earlier: Round<EarlierDefect>[] };

// Sans les caractères de contrôle (sauf saut de ligne et tabulation) : safe-text/ n'est pas copié dans le contrôle, qui calcule aussi cette lecture.
const printableText = (t: string): string => t.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
const bare = (t: string): string => t.replace(/\n+$/, "");

// Les défauts numérotés d'un correctif groupé (fix-groups.ts) : « N.[ [raisons]] » puis le texte en retrait de deux espaces.
const HEAD = /^\d+\.(?: \[[^\]]*\])?$/;
export function fixEntries(text: string): string[] {
  const lines = text.split("\n");
  return (lines[0] ?? "").startsWith("Defects to fix") ? parseEntries(lines.slice(1)) : [];
}
function parseEntries(lines: string[]): string[] {
  const out: string[] = [];
  let cur: string[] | null = null;
  for (const l of lines) {
    if (HEAD.test(l)) { if (cur !== null) out.push(bare(cur.join("\n"))); cur = []; continue; }
    if (cur === null) continue;
    if (l.startsWith("  ")) cur.push(l.slice(2));
    else { out.push(bare(cur.join("\n"))); cur = null; }
  }
  if (cur !== null) out.push(bare(cur.join("\n")));
  return out;
}

const clean = (t: string): string => {
  const s = printableText(t).trim();
  return s.length > ROUND_TEXT_MAX ? `${s.slice(0, ROUND_TEXT_MAX)}…` : s;
};

// Les défauts de sécurité d'abord, dans l'ordre d'entrée sinon.
const securityFirst = <D extends { security?: true }>(l: D[]): D[] => [...l.filter((d) => d.security), ...l.filter((d) => !d.security)];

function bound<D>(l: D[]): { defects: D[]; omitted: number } {
  return { defects: l.slice(0, ROUND_DEFECTS_MAX), omitted: Math.max(0, l.length - ROUND_DEFECTS_MAX) };
}

// Null : le ticket n'est pas retenu (un ticket en développement après un refus garde la lecture d'aujourd'hui).
export function lastRound(t: Ticket, comments: Comment[], subtasks: Subtask[]): LastRound | null {
  if (!heldForHuman(t, comments)) return null;
  const passes = qaPasses(comments).filter((p) => p.verdict === "ko");
  const lastPass = passes.at(-1);
  if (lastPass === undefined || lastPass.outcome !== "held for the human") return null;
  // Les tours d'avant du compte en cours : les refus qui ont créé des correctifs, tout de suite avant le verdict retenu.
  const before: QaPass[] = [];
  const all = qaPasses(comments);
  for (let i = all.length - 2; i >= 0 && all[i]!.outcome === "fixes"; i--) before.unshift(all[i]!);
  const lastDefects = securityFirst(dedupe(lastPass.defects.map((d) => ({ subtask: d.subtask, text: clean(d.text), ...(d.security ? { security: true as const } : {}) }))));
  const repeated = new Set(lastPass.defects.map((d) => clean(d.text)));
  const delivered = subtasks.filter((s) => s.kind === "fix" && s.status === "done");
  const earlier = before.map((p): Round<EarlierDefect> => {
    const mine = delivered.filter((s) => p.fixes.includes(s.id)).map((s) => ({ id: s.id, entries: fixEntries(s.text).map(clean) }));
    const list = dedupe(p.defects.map((d): EarlierDefect => {
      const text = clean(d.text);
      const ids = mine.filter((f) => f.entries.includes(text)).map((f) => f.id);
      return { subtask: d.subtask, text, ...(d.security ? { security: true as const } : {}), ...(ids.length === 0 ? {} : { fixDelivered: ids }) };
    })).filter((d) => !repeated.has(d.text));
    return { event: p.event, commit: p.commit, ...bound(securityFirst(list)) };
  });
  return { last: { event: lastPass.event, commit: lastPass.commit, ...bound(lastDefects) }, earlier };
}

function dedupe<D extends RoundDefect>(l: D[]): D[] {
  const seen = new Set<string>();
  return l.filter((d) => { const k = `${d.subtask ?? ""}\n${d.text}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

// Un poste lit aussi un mot qu'il ne connaît pas : les textes seuls sont supposés.
export type LastRoundLoose = {
  last: { event: number; commit: string | null; defects: { subtask: string | null; text: string; security?: boolean; fixDelivered?: string[] }[]; omitted: number };
  earlier: { event: number; commit: string | null; defects: { subtask: string | null; text: string; security?: boolean; fixDelivered?: string[] }[]; omitted: number }[];
};

const one = (t: string): string => printableText(t).replace(/\s*\n\s*/g, " ").trim();
const commitWord = (c: string | null): string => (c === null ? "commit not noted" : `commit ${c.slice(0, 12)}`);
// Le sort et les étiquettes se posent avant le texte, qui est entre guillemets (JSON) : le texte d'un agent ne peut ni les imiter ni fermer ses guillemets.
const defectLine = (d: LastRoundLoose["last"]["defects"][number]): string =>
  `    - ${d.security ? "[security] " : ""}${d.subtask === null ? "(transverse)" : d.subtask}` +
  (d.fixDelivered !== undefined && d.fixDelivered.length > 0 ? ` [a fix was delivered: ${d.fixDelivered.join(", ")}]` : "") +
  `: ${JSON.stringify(one(d.text))}`;

// Le texte des trois lectures : le dernier tour d'abord, puis les tours d'avant à part.
export function lastRoundLines(r: LastRoundLoose): string[] {
  const out = [`Last QA round (verdict ${r.last.event}, ${commitWord(r.last.commit)}): what the ticket is held for`];
  if (r.last.defects.length === 0) out.push("    No defect is named in this round.");
  for (const d of r.last.defects) out.push(defectLine(d));
  if (r.last.omitted > 0) out.push(`    … ${r.last.omitted} more not shown`);
  if (r.earlier.length > 0) {
    out.push("Earlier rounds of this count, apart (the program says only whether a fix was delivered; the last round says what it still reproaches):");
    for (const e of r.earlier) {
      out.push(`  Round of verdict ${e.event}, ${commitWord(e.commit)}:`);
      if (e.defects.length === 0) out.push("    No defect left here that the last round does not repeat.");
      for (const d of e.defects) out.push(defectLine(d));
      if (e.omitted > 0) out.push(`    … ${e.omitted} more not shown`);
    }
  }
  return out;
}
