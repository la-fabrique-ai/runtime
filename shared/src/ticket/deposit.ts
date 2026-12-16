<<<<<<<< HEAD:shared/src/ticket/review.ts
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
//   proposition d'une PR est la bonne (celle d'un correctif remplace la
//   précédente).
// - `[forge review]` : le compte rendu unique, écrit à l'entrée en `human-review`.
//
// Les agents écrivent des sections `## <titre>` dans leur compte rendu : voir
// containers/common/agent-instructions.md.
import { isSubtaskId, type Comment, type Subtask } from "./model.ts";
========
// La revue de l'humain, gardée dans le ticket dès que le Pilote la dépose (T-26) :
// un commentaire de l'orchestrateur dont la première ligne est
// `[forge fixes] received` et dont le reste est la liste des correctifs en JSON ;
// une fois les correctifs créés, un second commentaire `[forge fixes] created
// <id du dépôt>: <sous-tâches>`. Un dépôt sans commentaire `created` est en
// attente. Le connecteur ne change pas : ce sont des commentaires.
import type { Comment } from "./model.ts";
>>>>>>>> 5d228dd4 (fix: la marque des correctifs déposés devient `forge fixes`, dans shared/src/ticket/deposit.ts, pour ne pas heurter le compte rendu de relecture de T-24):shared/src/ticket/deposit.ts

export const REPORT_AUTHOR = "orchestrator";
const PR_MARK = /^\[forge pr\] (\S+)$/;
const REVIEW_MARK = "[forge review]";
const REPORT_MARK = /^\[forge report\] (\S+)$/;

<<<<<<<< HEAD:shared/src/ticket/review.ts
<<<<<<< HEAD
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
=======
const RECEIVED = "[forge review] received";
const CREATED = /^\[forge review\] created ([^\s:]{1,64}): ((?:[A-Za-z0-9.-]{1,40})(?: [A-Za-z0-9.-]{1,40})*)$/;
========
const RECEIVED = "[forge fixes] received";
const CREATED = /^\[forge fixes\] created ([^\s:]{1,64}): ((?:[A-Za-z0-9.-]{1,40})(?: [A-Za-z0-9.-]{1,40})*)$/;
>>>>>>>> 5d228dd4 (fix: la marque des correctifs déposés devient `forge fixes`, dans shared/src/ticket/deposit.ts, pour ne pas heurter le compte rendu de relecture de T-24):shared/src/ticket/deposit.ts

export const receivedText = (fixes: DepositedFix[]): string => `${RECEIVED}\n${JSON.stringify(fixes)}\n`;
export const createdText = (review: string, ids: string[]): string => `[forge fixes] created ${review}: ${ids.join(" ")}\n`;

const isFix = (x: unknown): x is DepositedFix => {
  if (typeof x !== "object" || x === null) return false;
  const f = x as Record<string, unknown>;
  return (f.fixes === null || typeof f.fixes === "string") && typeof f.title === "string" && typeof f.text === "string";
};

// Chaque sous-tâche créée pour une revue est liée à elle par un commentaire
// `[forge fixes] item <id de la revue> <n>: <sous-tâche>` (n : rang de l'élément,
// depuis 1), écrit tout de suite après sa création : une reprise après un arrêt
// la retrouve, quel que soit l'état de la sous-tâche (finie comprise).
export const itemText = (review: string, n: number, subtask: string): string => `[forge fixes] item ${review} ${n}: ${subtask}\n`;
const ITEM = /^\[forge fixes\] item ([^\s:]{1,64}) (\d{1,3}): ([A-Za-z0-9.-]{1,40})$/;

// Les sous-tâches déjà créées pour une revue : rang de l'élément -> sous-tâche.
export function itemsOf(comments: Comment[], review: string): Map<number, string> {
  const out = new Map<number, string>();
  for (const c of comments) {
    if (c.author !== REVIEW_AUTHOR || c.kind !== "note") continue;
    const m = ITEM.exec(c.text.split("\n", 1)[0] ?? "");
    if (m && m[1] === review) out.set(Number(m[2]), m[3]!);
  }
  return out;
}

// Les revues d'un ticket, de la plus ancienne à la plus récente. Un commentaire
// illisible est ignoré : il ne retient jamais le ticket.
export function reviewsOf(comments: Comment[]): Review[] {
  const out: Review[] = [];
  for (const c of comments) {
    if (c.author !== REVIEW_AUTHOR || c.kind !== "note") continue;
    const [first, rest] = [c.text.split("\n", 1)[0] ?? "", c.text.slice((c.text.indexOf("\n") + 1) || c.text.length)];
    if (first === RECEIVED) {
      try {
        const list: unknown = JSON.parse(rest);
        if (Array.isArray(list) && list.length > 0 && list.every(isFix)) out.push({ id: c.id, fixes: list, created: null });
      } catch {}
>>>>>>> 1f7eb73c (test: l'analyseur de la revue déposée, ids de commentaire libres)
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
const PR = "pull request";

const find = (s: Section[], title: string) => s.find((x) => x.title === title && x.text !== "")?.text ?? null;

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

// Les propositions d'un compte rendu. Celui d'un exécuteur : la section `## Pull
// request`, pour la PR de sa sous-tâche. Celui d'une QA : une section
// `## Pull request <sous-tâche>` par proposition qu'elle corrige.
export function proposalsIn(report: string, own: string | null): { subtask: string; proposal: PrProposal }[] {
  const out: { subtask: string; proposal: PrProposal }[] = [];
  for (const s of sectionsOf(report)) {
    if (!s.title.startsWith(PR)) continue;
    const named = s.title.slice(PR.length).trim().split(/\s+/)[0] ?? "";
    // Les ids de sous-tâche sont en majuscules : le titre a été mis en minuscules.
    // Une section qui nomme une autre sous-tâche n'est lue que d'une QA (`own` null) : un exécuteur n'écrit que sa PR.
    const subtask = named === "" ? own : own !== null ? null : (isSubtaskId(named.toUpperCase()) ? named.toUpperCase() : null);
    const proposal = parseProposal(s.text);
    if (subtask !== null && proposal !== null) out.push({ subtask, proposal });
  }
  return out;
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

// La proposition à écrire pour un compte rendu : `[forge pr] <PR>` pour chaque
// section, ou rien quand la dernière proposition de cette PR est déjà la même.
export function proposalsToWrite(subtasks: Subtask[], comments: Comment[], report: string, own: string | null): { subtask: string; text: string }[] {
  const stored = proposalsOf(comments);
  const out: { subtask: string; text: string }[] = [];
  for (const { subtask, proposal } of proposalsIn(report, own === null ? null : prOwner(subtasks, own))) {
    const owner = prOwner(subtasks, subtask);
    if (!subtasks.some((s) => s.id === owner && s.kind === "implementation")) continue;
    const old = stored.find((p) => p.subtask === owner);
    if (old !== undefined && old.title === proposal.title && old.body === proposal.body) continue;
    out.push({ subtask: owner, text: proposalText(owner, proposal) });
  }
  return out;
}

// Les comptes rendus des exécuteurs, du plus ancien au plus récent.
function reportsOf(comments: Comment[]): { id: string; subtask: string; text: string }[] {
  const out: { id: string; subtask: string; text: string }[] = [];
  for (const c of comments) {
    if (c.kind !== "note") continue;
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

// Le compte rendu de relecture, à l'entrée en `human-review` : ce qui demande
// l'attention de l'humain d'abord, puis ce qui a été fait, puis ce qui a été
// vérifié. Il est assemblé des sections que les agents ont écrites, sans rien
// y ajouter d'autre que les remarques de l'orchestrateur (`notes`, le verdict
// de la QA) ; un compte rendu sans section est repris entier sous « done », et
// l'attention le dit.
export function assembleReview(a: {
  ticket: string; subtasks: Subtask[]; comments: Comment[]; qa: { subtask: string | null; text: string } | null; notes: string[];
}): string {
  const attention: string[] = [...a.notes.map((n) => `- ${indent(n)}`)];
  const done: string[] = [];
  const verified: string[] = [];
  const entries = reportsOf(a.comments).map((r) => ({ label: r.subtask, text: r.text }));
  if (a.qa !== null) entries.push({ label: a.qa.subtask === null ? "QA" : `QA of ${a.qa.subtask}`, text: a.qa.text });
  for (const e of entries) {
    const sections = sectionsOf(e.text);
    const att = find(sections, ATTENTION);
    const did = find(sections, DONE);
    const ver = find(sections, VERIFIED);
    if (att !== null) attention.push(`- ${e.label}: ${indent(att)}`);
    if (did === null && ver === null && att === null) {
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
    block("What was done", done, "Nothing was reported."),
    "",
    block("What was verified", verified, "Nothing was reported."),
    "",
  ].join("\n");
}

// Le dernier compte rendu de relecture du ticket, ou null.
export type StoredReview = { id: string; at: string; text: string };
export function reviewOf(comments: Comment[]): StoredReview | null {
  const c = comments.filter((x) => x.author === REPORT_AUTHOR && x.kind === "note" && x.text.startsWith(`${REVIEW_MARK} `)).at(-1);
  return c === undefined ? null : { id: c.id, at: c.at, text: c.text };
}
