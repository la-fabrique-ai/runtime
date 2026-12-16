// Les vérifications exigées d'un ticket (#380) : ce que la spec liste dans sa
// section « Vérifications exigées », ce que les comptes rendus disent faire, et
// ce que l'humain dispense ou garde. Fonctions pures, lues par l'orchestrateur
// (le passage en human-review) et par les lectures (ce qu'il reste à l'humain).
//
// Dans la spec, une ligne par vérification :
//   - V<n> [équipe|QA|humain] <la vérification>   (humain : ` — à essayer : <quoi>`)
// Dans un compte rendu, une ligne par vérification dont le rédacteur a la charge :
//   - V<n>: faite | <commande> | <résultat> | <commit>
// Une ligne sans commande, résultat ou commit ne compte pas. Sans section dans
// la spec, rien n'est exigé : un ticket d'avant passe comme avant.
import type { Comment, Request } from "./model.ts";
import { HUMAN_AUTHOR } from "./preparation.ts";
import { VERDICT_AUTHOR, VERDICT_LINE } from "./verdicts.ts";

export type Who = "équipe" | "QA" | "humain";
export type RequiredCheck = { id: string; who: Who; text: string };

const SECTION = /^#{1,6}\s*Vérifications exigées\s*$/i;
const HEADING = /^#{1,6}\s/;
const SPEC_LINE = /^[-*]\s+(V[1-9][0-9]{0,3})\s+\[(équipe|QA|humain)\]\s*(.*)$/;
const DONE_LINE = /^[-*]\s+(V[1-9][0-9]{0,3}):\s*faite\s*\|([^|\n]+)\|([^|\n]+)\|\s*([0-9a-f]{7,40})\s*$/;

// Les vérifications exigées de la spec, dans l'ordre ; vide sans section.
export function requiredChecks(spec: string | null): RequiredCheck[] {
  if (spec === null) return [];
  const out: RequiredCheck[] = [];
  let inside = false;
  for (const line of spec.split(/\r?\n/)) {
    if (SECTION.test(line)) { inside = true; continue; }
    if (inside && HEADING.test(line)) inside = false;
    if (!inside) continue;
    const m = SPEC_LINE.exec(line.trim());
    if (m && !out.some((c) => c.id === m[1])) out.push({ id: m[1]!, who: m[2] as Who, text: m[3]!.trim() });
  }
  return out;
}

// Les vérifications qu'un compte rendu dit faites, de la façon que le code lit.
export function doneIn(report: string): Set<string> {
  const out = new Set<string>();
  for (const line of report.split(/\r?\n/)) {
    const m = DONE_LINE.exec(line.trim());
    if (m && m[2]!.trim() !== "" && m[3]!.trim() !== "") out.add(m[1]!);
  }
  return out;
}

// La demande des vérifications est celle que l'orchestrateur ouvre : première
// ligne fixe ET `context` fixe, que ni un exécuteur (`forge-team ask` n'en
// donne pas) ni le Pilote n'écrivent. Le canal du Pilote refuse de la répondre.
export const CHECKS_CONTEXT = "required checks";
export const CHECKS_LINE = "[forge checks] Required checks not done:";
export const isChecksRequest = (r: Pick<Request, "text" | "context" | "subtask">): boolean => r.subtask !== null && r.context === CHECKS_CONTEXT && r.text.startsWith(CHECKS_LINE);

// Ce que l'humain dispense, dans la réponse à la demande des vérifications : une
// ligne `Dispense: V1, V2` (ou `Dispense: all`). Seule compte la réponse à cette
// demande, venue du canal de l'humain : toute autre demande est ignorée.
export function dispensedBy(requests: Request[]): { all: boolean; ids: Set<string> } {
  const ids = new Set<string>();
  let all = false;
  for (const r of requests) {
    if (r.answer === null || !isChecksRequest(r)) continue;
    for (const line of r.answer.split(/\r?\n/)) {
      const m = /^Dispense:\s*(.+?)\s*$/i.exec(line.trim());
      if (!m) continue;
      for (const w of m[1]!.split(/[\s,]+/)) {
        if (/^all$/i.test(w)) all = true;
        else if (/^V[1-9][0-9]{0,3}$/.test(w)) ids.add(w);
      }
    }
  }
  return { all, ids };
}

const NOT_EXECUTOR = new Set([VERDICT_AUTHOR, "pilot", "peer", HUMAN_AUTHOR]);

// Les vérifications de l'équipe ou de la QA que rien ne dit faites ni dispensées.
// Celles de l'équipe : une ligne « faite » d'un compte rendu de développeur (une
// note d'un exécuteur) ou de la QA ; celles de la QA : son dernier compte rendu
// seul (un compte rendu d'avant les correctifs ne prouve plus rien).
//
// La dispense vaut « pour cette fois » : un cycle finit à l'entrée en human-review
// (la note CLOSED_LINE), et seules comptent les demandes ouvertes depuis. Une
// dispense partielle survit donc à la QA que relance une autre réponse.
export function missingChecks(spec: string | null, comments: Comment[], requests: Request[]): RequiredCheck[] {
  const required = requiredChecks(spec).filter((c) => c.who !== "humain");
  if (required.length === 0) return [];
  const team = new Set<string>();
  // Un cycle de correctifs rouvre les vérifications de l'équipe : seules comptent
  // les lignes « faite » écrites après le dernier verdict `fixes`, comme pour la QA.
  const fixed = comments.reduce((n, c, i) => (c.author === VERDICT_AUTHOR && c.kind === "note" && /: fixes$/.test(c.text.split("\n", 1)[0] ?? "") && VERDICT_LINE.test(c.text.split("\n", 1)[0] ?? "") ? i : n), -1);
  for (const [i, c] of comments.entries()) {
    if (i < fixed) continue;
    // Seul le compte rendu d'un exécuteur compte : pas l'orchestrateur, le Pilote,
    // l'humain, ni les commentaires GitHub des pairs (auteur `peer`, genre note).
    if ((c.kind === "note" || c.kind === "qa-report") && !NOT_EXECUTOR.has(c.author)) for (const id of doneIn(c.text)) team.add(id);
  }
  const qa = comments.filter((c) => c.kind === "qa-report").at(-1);
  const qaDone = qa === undefined ? new Set<string>() : doneIn(qa.text);
  const since = closedAt(comments);
  const waived = dispensedBy(Number.isNaN(since) ? requests : requests.filter((r) => Date.parse(r.at) > since));
  return required.filter((c) => !(c.who === "QA" ? qaDone : team).has(c.id) && !waived.all && !waived.ids.has(c.id));
}

// La note de l'orchestrateur qui ferme le cycle des vérifications, à l'entrée en human-review.
export const CLOSED_LINE = "[forge checks] closed";
export function closedAt(comments: Comment[]): number {
  const c = comments.filter((x) => x.author === VERDICT_AUTHOR && x.kind === "note" && x.text.split("\n", 1)[0] === CLOSED_LINE).at(-1);
  return c === undefined ? NaN : Date.parse(c.at);
}

// La demande que l'orchestrateur ouvre : première ligne fixe, puis une ligne par manque.
export function checksRequestText(missing: RequiredCheck[]): string {
  return `${CHECKS_LINE}\n${missing.map((c) => `- ${c.id} [${c.who}] ${c.text}`).join("\n")}\n\n` +
    "Answer `Dispense: V1` (the ids, or `Dispense: all`) to go on without them, this once; any other answer runs the QA again with it.";
}

// Les preuves de l'humain : la note de l'orchestrateur à l'entrée en human-review,
// `[forge proofs] <n> left for the human`, puis une ligne par preuve.
const PROOFS_LINE = /^\[forge proofs\] (?:[1-9][0-9]* left for the human)$/;
export function humanProofs(spec: string | null): string[] {
  return requiredChecks(spec).filter((c) => c.who === "humain").map((c) => `${c.id}: ${c.text}`);
}
export function proofsNote(spec: string | null): string | null {
  const mine = requiredChecks(spec).filter((c) => c.who === "humain");
  if (mine.length === 0) return null;
  return `[forge proofs] ${mine.length} left for the human\n${mine.map((c) => `- ${c.id}: ${c.text}`).join("\n")}\n`;
}

// Ce que le Pilote écrit quand l'humain les dit faites ou abandonnées :
// `[forge proofs] done V3, V4`, `[forge proofs] abandoned all`. Auteur `pilot` seul.
const RESOLVE = /^\[forge proofs\] (?:done|abandoned) (all|V[1-9][0-9]{0,3}(?:, V[1-9][0-9]{0,3})*)$/;

// Les preuves qui restent à l'humain : celles de la dernière note, moins ce que
// le Pilote a écrit après elle. Une ligne chacune, `V<n>: <texte>`.
export function proofsLeft(comments: { author: string; kind: string; text: string }[]): string[] {
  let left: string[] = [];
  for (const c of comments) {
    if (c.author === VERDICT_AUTHOR && c.kind === "note" && PROOFS_LINE.test(c.text.split("\n", 1)[0] ?? "")) {
      left = c.text.split("\n").slice(1).filter((l) => l.startsWith("- ")).map((l) => l.slice(2));
    } else if (c.author === "pilot" && c.kind === "note" && left.length > 0) {
      for (const line of c.text.split(/\r?\n/)) {
        const m = RESOLVE.exec(line.trim());
        if (!m) continue;
        const ids = m[1] === "all" ? null : m[1]!.split(", ");
        left = ids === null ? [] : left.filter((l) => !ids.includes(l.split(":", 1)[0]!));
      }
    }
  }
  return left;
}
