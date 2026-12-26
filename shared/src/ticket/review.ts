// Le compte rendu de relecture et les propositions de pull request (spec T-24).
//
// Rien de neuf dans le connecteur : tout vit dans des commentaires `note` que
// l'orchestrateur écrit, reconnus à leur première ligne, comme `[forge report]`
// et `[forge qa]`. Un adaptateur qui ne sait rien de cela les garde comme des
// notes, et un ticket sans ces commentaires donne le texte mécanique d'avant.
//
// - `[forge pr] <sous-tâche>` : la proposition de titre et de corps de la pull
//   request de cette sous-tâche. Une seule PR par sous-tâche d'implémentation :
//   ses correctifs travaillent sur sa branche, donc sur sa PR. La dernière
//   proposition d'une PR est la bonne : celle de la dernière QA réussie, qui
//   est la seule à les écrire (T-49).
// - `[forge review]` : le compte rendu unique, écrit à l'entrée en `human-review`.
//
// Les agents écrivent des sections `## <titre>` dans leur compte rendu, sauf la
// proposition de pull request, que la QA dépose à part : voir
// containers/common/agent-instructions.md.
import { isSubtaskId, type Comment, type Subtask } from "./model.ts";
import { discardedLine, discardedReviews, itemsOf, reviewsOf } from "./deposit.ts";
import { STOP_LOSSES, type StopLoss } from "../container-api/missions.ts";
import { dossierSections } from "./dossier-text.ts";
import { recordSections, type RecordReading } from "./qa-record-reading.ts";
import type { QaDossier } from "../container-api/qa-dossier.ts";
import { droppedLines, followUpLines, type DroppedGroup, type StoredFollowUp } from "./follow-up.ts";

export const REPORT_AUTHOR = "orchestrator";
const PR_MARK = /^\[forge pr\] (\S+)$/;
const REVIEW_MARK = "[forge review]";
const REPORT_MARK = /^\[forge report\] (\S+)$/;
// T-48 : une sous-tâche rendue sans objet par son agent, avec sa raison. Même forme que
// `[forge report]` ; le connecteur n'apprend rien (la sous-tâche est `cancelled`).
const NO_OBJECT_MARK = /^\[forge no-object\] (\S+)$/;
export const noObjectText = (subtask: string, reason: string): string => `[forge no-object] ${subtask}\n\n${reason}`;

// T-132 : le compte rendu d'étape d'une mission que forge a arrêtée (« interrompue »). Une marque à part de
// `[forge report]` : il n'entre pas dans le compte rendu de relecture, qui est celui de la fin.
// T-141 : quand l'arrêt a perdu du travail, la deuxième ligne de la note est `[forge lost] <code>`, un code de la liste
// fermée STOP_LOSSES (jamais un texte de l'instance) ; la mission suivante le dit en une phrase fixe.
const INTERIM_MARK = /^\[forge interim\] (\S+)$/;
const LOST_MARK = /^\[forge lost\] (\S+)$/;
export const interimText = (subtask: string, text: string, lost?: StopLoss): string =>
  `[forge interim] ${subtask}\n${lost === undefined ? "" : `[forge lost] ${lost}\n`}\n${text}`;
// Le dernier compte rendu d'étape de la sous-tâche, sauf si un compte rendu final est venu après, et la perte de l'arrêt
// (un code fermé, sinon null). Un texte d'agent : une donnée.
export function interimStopOf(comments: Comment[], subtask: string): { text: string; lost: StopLoss | null } | null {
  let last: { text: string; lost: StopLoss | null } | null = null;
  for (const c of comments) {
    if (c.kind !== "note" || c.author === "pilot" || c.author === "peer" || c.author === "human") continue;
    const lines = c.text.split("\n");
    if (INTERIM_MARK.exec(lines[0] ?? "")?.[1] === subtask) {
      const code = LOST_MARK.exec(lines[1] ?? "")?.[1];
      const lost = (STOP_LOSSES as readonly string[]).includes(code ?? "") ? (code as StopLoss) : null;
      last = { text: lines.slice(lost === null ? 1 : 2).join("\n").trim(), lost };
    } else if (REPORT_MARK.exec(lines[0] ?? "")?.[1] === subtask) last = null;
  }
  return last;
}
export const interimOf = (comments: Comment[], subtask: string): string | null => interimStopOf(comments, subtask)?.text ?? null;

// T-48 : une sous-tâche annulée par l'humain (ticket.cancel-subtask), avec sa raison. Même forme.
const CANCELLED_MARK = /^\[forge cancelled\] (\S+)$/;
export const cancelledText = (subtask: string, reason: string): string => `[forge cancelled] ${subtask}\n\n${reason}`;
// T-48.18 : un correctif commencé a déjà pu laisser des commits sur la branche qu'il corrige ; l'annuler, ou
// l'emporter avec sa cible, ne les défait pas. Dit à l'humain avant son oui et dans le ticket.
export const keptCommitsText = (fixes: string[]): string =>
  `${fixes.join(", ")} ${fixes.length === 1 ? "was" : "were"} under way: the commits ${fixes.length === 1 ? "it" : "they"} already made stay on the branch ${fixes.length === 1 ? "it fixes" : "they fix"}, nothing is undone`;
export const KEPT_COMMITS_MARK = "[forge cancelled-kept]";
export function cancelledReasonOf(comments: Comment[], subtask: string): string | null {
  let last: string | null = null;
  for (const c of comments) {
    // Seul le canal réservé de l'humain l'écrit : un autre auteur n'en est pas une raison.
    if (c.kind !== "note" || c.author !== "human") continue;
    const lines = c.text.split("\n");
    if (CANCELLED_MARK.exec(lines[0] ?? "")?.[1] === subtask) last = lines.slice(1).join("\n").trim();
  }
  return last;
}

// Les sous-tâches rendues sans objet, avec la raison de l'agent (la dernière de chacune).
export function noObjectsOf(comments: Comment[]): { subtask: string; reason: string }[] {
  const by = new Map<string, string>();
  for (const c of comments) {
    // Ni le Pilote (son `comment` écrit une note libre), ni un pair, ni l'humain (sa raison d'annulation a son marqueur) ne parlent pour un exécuteur.
    if (c.kind !== "note" || c.author === "pilot" || c.author === "peer" || c.author === "human") continue;
    const lines = c.text.split("\n");
    const m = NO_OBJECT_MARK.exec(lines[0] ?? "");
    if (m && isSubtaskId(m[1])) by.set(m[1], lines.slice(1).join("\n").trim());
  }
  return [...by].map(([subtask, reason]) => ({ subtask, reason }));
}

// Une section `## <titre>` d'un compte rendu : son titre, en minuscules et sans
// ponctuation finale, et son texte. Le texte avant le premier titre n'est pas une section.
export type Section = { title: string; text: string };
export function sectionsOf(report: string): Section[] {
  const out: Section[] = [];
  let fence = false;
  for (const line of report.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const h = fence ? null : /^##\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) {
      out.push({ title: h[1].toLowerCase().replace(/[:.]+$/, "").trim(), text: "" });
      continue;
    }
    const last = out.at(-1);
    if (last) last.text += `${line}\n`;
  }
  for (const s of out) s.text = s.text.trim();
  return out;
}

// Les titres que les consignes des agents donnent aux sections.
export const ATTENTION = "needs your attention";
export const DONE = "what was done";
export const VERIFIED = "what was verified";
export const CHOICES = "choices made";
export const NOT_DONE = "not done";
// T-141 : le mot d'une section qui n'a rien à dire. Une section qui ne porte que lui n'est reprise ni dans le fichier
// des comptes rendus d'avant ni dans le compte rendu de relecture.
export const NOTHING = "Nothing.";
export const isNothing = (text: string): boolean => /^nothing\.?$/i.test(text.trim());

const find = (s: Section[], title: string) => {
  const t = s.find((x) => x.title === title && x.text !== "")?.text ?? null;
  return t !== null && isNothing(t) ? null : t;
};

// Une proposition : la première ligne non vide est le titre, le reste le corps.
export type PrProposal = { title: string; body: string };
export function parseProposal(text: string): PrProposal | null {
  const t = text.trim();
  if (t === "") return null;
  const nl = t.indexOf("\n");
  const title = (nl < 0 ? t : t.slice(0, nl)).replace(/^#+\s*/, "").replace(/^title:\s*/i, "").trim();
  if (title === "") return null;
  return { title, body: nl < 0 ? "" : t.slice(nl + 1).trim() };
}

// La sous-tâche dont la PR porte le travail de `s` : elle-même, ou celle que son correctif corrige.
export function prOwner(subtasks: Subtask[], id: string): string {
  let cur = subtasks.find((s) => s.id === id);
  for (let i = 0; cur !== undefined && cur.kind === "fix" && cur.fixes !== null && i < 8; i++) {
    const next = subtasks.find((s) => s.id === cur!.fixes);
    if (next === undefined) break;
    cur = next;
  }
  return cur?.id ?? id;
}

export const proposalText = (subtask: string, p: PrProposal): string => `[forge pr] ${subtask}\n\n${p.title}\n\n${p.body}`.trimEnd();

// Les propositions du ticket, une par PR, la dernière écrite l'emportant.
export type StoredProposal = PrProposal & { subtask: string; comment: string; at: string };
export function proposalsOf(comments: Comment[]): StoredProposal[] {
  const by = new Map<string, StoredProposal>();
  for (const c of comments) {
    if (c.author !== REPORT_AUTHOR || c.kind !== "note") continue;
    const lines = c.text.split("\n");
    const m = PR_MARK.exec(lines[0] ?? "");
    if (!m || !isSubtaskId(m[1])) continue;
    const p = parseProposal(lines.slice(1).join("\n"));
    if (p === null) continue;
    by.set(m[1], { ...p, subtask: m[1], comment: c.id, at: c.at });
  }
  return [...by.values()];
}

// Les sous-tâches dont la pull request reste à livrer : les sous-tâches
// d'implémentation vivantes (une par PR) dont la PR n'est pas fusionnée, celles
// que la QA du ticket teste. Une fusionnée garde le texte publié.
export function toShip(subtasks: Subtask[], merged: Set<string>): string[] {
  return subtasks.filter((s) => s.kind === "implementation" && s.status !== "cancelled" && !merged.has(s.id)).map((s) => s.id);
}

// Les sous-tâches à livrer dont une QA réussie n'a pas déposé de texte.
export function missingTexts(pile: string[], texts: { subtask: string }[]): string[] {
  return pile.filter((id) => !texts.some((t) => t.subtask === id));
}

// Les notes `[forge pr]` que le dépôt d'une QA réussie écrit : un texte par
// sous-tâche de la pile, sauf celui que la dernière note de cette PR dit déjà.
// La QA est la seule source (T-49) : un texte d'une sous-tâche hors de la pile
// (fusionnée, annulée, un correctif) n'est jamais écrit. Le dernier texte d'une
// PR l'emportant (`proposalsOf`), une QA refaite remplace les précédents.
export function qaTextsToWrite(pile: string[], comments: Comment[], texts: { subtask: string; title: string; body: string }[]): { subtask: string; text: string }[] {
  const stored = proposalsOf(comments);
  const out: { subtask: string; text: string }[] = [];
  for (const t of texts) {
    if (!pile.includes(t.subtask)) continue;
    const old = stored.find((p) => p.subtask === t.subtask);
    if (old !== undefined && old.title === parseProposal(t.title)?.title && old.body === t.body.trim()) continue;
    out.push({ subtask: t.subtask, text: proposalText(t.subtask, { title: t.title, body: t.body }) });
  }
  return out;
}

// Les comptes rendus des exécuteurs, du plus ancien au plus récent.
export function reportsOf(comments: Comment[]): { id: string; subtask: string; text: string }[] {
  const out: { id: string; subtask: string; text: string }[] = [];
  for (const c of comments) {
    // Ni le Pilote (son `comment` écrit une note libre), ni un pair, ni l'humain ne parlent pour un exécuteur (T-141).
    if (c.kind !== "note" || c.author === "pilot" || c.author === "peer" || c.author === "human") continue;
    const lines = c.text.split("\n");
    const m = REPORT_MARK.exec(lines[0] ?? "");
    if (!m) continue;
    // Le dernier compte rendu d'une sous-tâche : celui d'avant son correctif ou son rebase n'est plus vrai.
    const old = out.findIndex((r) => r.subtask === m[1]);
    if (old >= 0) out.splice(old, 1);
    out.push({ id: c.id, subtask: m[1], text: lines.slice(1).join("\n").trim() });
  }
  return out;
}

const indent = (t: string) => t.replace(/\n+$/, "").replace(/\n/g, "\n  ");

const FOLLOW_UP_HEAD = "## Follow-up proposal";
const followUpSection = (f: StoredFollowUp): string[] => [
  FOLLOW_UP_HEAD,
  "",
  f.state === "pending"
    ? "Written by the QA, waiting for you: nothing is created until you accept it (forge ticket, the console)."
    : "Written by the QA; its state is in the first line below.",
  "",
  ...followUpLines(f),
  "",
];

// La QA ne propose plus de suite (T-113) : le compte rendu d'un ticket n'a plus de section de proposition, et rien du carnet
// n'y entre. Un compte rendu déjà écrit en garde la sienne : celui qui le relit en montre l'état courant.
// Le compte rendu stocké porte l'état de la proposition au moment où il a été écrit ; une décision (acceptée, refusée,
// retirée) vient après. Celui qui le relit en montre l'état courant : la section de la proposition (la dernière du
// texte) est refaite de la proposition lue maintenant. Le texte stocké, lui, n'est pas réécrit.
export function withCurrentFollowUp(review: string, current: StoredFollowUp | null): string {
  const at = review.lastIndexOf(`\n${FOLLOW_UP_HEAD}\n`);
  if (at < 0 || current === null) return review;
  return `${review.slice(0, at + 1)}${followUpSection(current).join("\n")}`;
}

// Le compte rendu de relecture, à l'entrée en `human-review` : ce qui demande
// l'attention de l'humain d'abord, puis ce qui a été fait, puis ce qui a été
// vérifié. Il est assemblé des sections que les agents ont écrites, sans rien
// y ajouter d'autre que les remarques de l'orchestrateur (`notes`, le verdict
// de la QA) ; un compte rendu sans section est repris entier sous « done », et
// l'attention le dit.
export function assembleReview(a: {
  ticket: string; subtasks: Subtask[]; comments: Comment[]; qa: { subtask: string | null; text: string } | null; notes: string[];
  // Les points qu'une QA n'a pas proposés parce que leur fichier est dans une proposition déjà décidée :
  // ils vont à l'humain, dans « Needs your attention », avec la proposition qui les a écartés.
  dropped?: DroppedGroup[];
  // Ce que chaque QA du ticket a couvert (T-118), en tête de « What was verified » : l'humain sait quelle QA a lu quoi.
  coverage?: string[];
  // La vérification de CI avant la QA (T-127.3, ci-notes.ts) : ce qui demande l'attention en tête (la base rouge, une retenue), puis une ligne par branche.
  ci?: { attention: string[]; verified: string[] };
  // Les versions de la spec et du plan qu'une option a approuvées (T-133, `approvalLine`) : l'humain lit en clair qu'un
  // texte d'agent est passé sans que personne le lise.
  approvals?: string[];
  // T-147 : le dossier de la dernière QA qui a dit ok, ou rien (un ticket d'avant, un ko) : ses sections suivent l'attention, dans l'ordre fixe des lectures.
  dossier?: QaDossier | null;
  // T-148 : le relevé cumulé de ce que la QA a vérifié (chaque ligne avec son commit et sa marque), et ce qui est à revérifier.
  record?: RecordReading | null;
  // T-148 : les commits où les pièces du dossier ont été écrites.
  dossierWritten?: Record<string, string>;
}): string {
  // Une sous-tâche rendue sans objet ne disparaît jamais en silence ; un correctif que
  // l'humain a demandé (T-26) vient en tête, avec la raison de l'agent.
  const asked = new Set(reviewsOf(a.comments).flatMap((r) => [...itemsOf(a.comments, r.id).values()]));
  const none = noObjectsOf(a.comments);
  const line = (n: { subtask: string; reason: string }, what: string) =>
    `- ${n.subtask}: ${what} was returned as without object, nothing was changed for it. Its reason: ${indent(n.reason)}`;
  // Une sous-tâche que l'humain a annulée emporte ses correctifs (`live`) : ils sont nommés, avec elle.
  const goneWith = a.subtasks.filter((x) => x.status === "cancelled" && cancelledReasonOf(a.comments, x.id) !== null).flatMap((x) => {
    const fixes = a.subtasks.filter((f) => f.kind === "fix" && f.fixes === x.id);
    return fixes.length === 0 ? [] : [`- ${x.id}: you cancelled this sub-task; ${fixes.map((f) => `${f.id} (${f.status})`).join(", ")}, ${fixes.length === 1 ? "its fix" : "its fixes"}, went with it.`];
  });
  const attention: string[] = [
    ...(a.ci?.attention ?? []).map((n) => `- ${indent(n)}`),
    ...(a.approvals ?? []).map((n) => `- ${indent(n)}`),
    ...none.filter((n) => asked.has(n.subtask)).map((n) => line(n, "a fix you asked for")),
    ...goneWith,
    ...a.notes.map((n) => `- ${indent(n)}`),
    ...none.filter((n) => !asked.has(n.subtask)).map((n) => line(n, "this sub-task")),
  ];
  // Une revue refusée que le Pilote a écartée ne se lit plus dans les lectures de l'humain (T-63) : elle est ici, avec sa raison.
  for (const x of discardedReviews(a.comments)) attention.push(`- ${indent(discardedLine(x))}`);
  const droppedAll = droppedLines(a.dropped ?? []);
  if (droppedAll.length > 0) {
    attention.push("- The QA found bugs or security holes that were not proposed again (their file is in a proposal you already decided): decide whether they deserve a ticket.");
    for (const l of droppedAll) attention.push(`  - ${indent(l)}`);
  }
  const done: string[] = [];
  const verified: string[] = (a.coverage ?? []).length === 0 ? [] : [`### What each QA covered\n\n${(a.coverage ?? []).join("\n")}`];
  if ((a.ci?.verified ?? []).length > 0) verified.push(`### CI command, branch by branch\n\n${a.ci!.verified.join("\n")}`);
  const recordParts = recordSections(a.record);
  verified.push(...recordParts);
  if ((a.record?.toReverify.length ?? 0) > 0) attention.push(`- ${a.record!.toReverify.length} line${a.record!.toReverify.length === 1 ? "" : "s"} of the QA's record to re-verify, not redone: see "To re-verify, not redone" under What was verified.`);
  const entries = reportsOf(a.comments).map((r) => ({ label: r.subtask, text: r.text }));
  if (a.qa !== null) entries.push({ label: a.qa.subtask === null ? "QA" : `QA of ${a.qa.subtask}`, text: a.qa.text });
  for (const e of entries) {
    const sections = sectionsOf(e.text);
    const att = find(sections, ATTENTION);
    const did = find(sections, DONE);
    const ver = find(sections, VERIFIED);
    if (att !== null) attention.push(`- ${e.label}: ${indent(att)}`);
    // Une section « Nothing. » est reconnue, pas reprise : seul un compte rendu sans aucun des trois titres est repris entier.
    const known = sections.some((x) => [ATTENTION, DONE, VERIFIED].includes(x.title) && x.text !== "");
    if (!known) {
      attention.push(`- ${e.label}: its report has none of the sections of the review report: read it whole below.`);
      done.push(`### ${e.label}\n\n${e.text}`);
      continue;
    }
    if (did !== null) done.push(`### ${e.label}\n\n${did}`);
    if (ver !== null) verified.push(`### ${e.label}\n\n${ver}`);
  }
  const block = (title: string, items: string[], empty: string) =>
    `## ${title}\n\n${items.length === 0 ? empty : items.join(title === "Needs your attention" ? "\n" : "\n\n")}`;
  return [
    `${REVIEW_MARK} ${a.ticket}`,
    "",
    block("Needs your attention", attention, "Nothing was reported."),
    "",
    ...(a.dossier == null ? [] : dossierSections(a.dossier, a.dossierWritten).flatMap((x) => [x, ""])),
    block("What was done", done, "Nothing was reported."),
    "",
    block("What was verified", verified, "Nothing was reported."),
    "",
  ].join("\n");
}

// Le compte rendu déjà rangé avec une note de plus en tête de « Needs your attention » :
// un affaiblissement de la spec écrit après l'entrée en revue. Le même texte si la note y est déjà.
export function withAttention(review: string, note: string): string {
  const item = `- ${indent(note.trim())}`;
  const head = "## Needs your attention\n\n";
  const at = review.indexOf(head);
  if (at < 0) return review;
  const rest = review.slice(at + head.length);
  // Seule la part de forge compte : la section de l'attention, jusqu'au titre suivant.
  const section = rest.split(/\n## /, 1)[0]!;
  if (`\n${section}\n`.includes(`\n${item}\n`)) return review;
  const empty = "Nothing was reported.";
  return `${review.slice(0, at + head.length)}${item}${rest.startsWith(empty) ? rest.slice(empty.length) : `\n${rest}`}`;
}

// Le dernier compte rendu de relecture du ticket, ou null.
export type StoredReview = { id: string; at: string; text: string };
export function reviewOf(comments: Comment[]): StoredReview | null {
  const c = comments.filter((x) => x.author === REPORT_AUTHOR && x.kind === "note" && x.text.startsWith(`${REVIEW_MARK} `)).at(-1);
  return c === undefined ? null : { id: c.id, at: c.at, text: c.text };
}
