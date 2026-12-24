// Le relevé de ce que la QA a vérifié, côté orchestrateur (la-fabrique-ai/runtime, ticket T-148) : la note de portée écrite au
// départ de chaque QA, et le relevé cumulé écrit à l'acceptation de son rapport (shared/src/ticket/qa-record.ts, les règles).
//
// La note de portée est la seule source du delta pour le relevé : écrite par l'orchestrateur d'après ce que l'hôte a établi (jamais
// d'après un agent), relue à l'acceptation. Une QA sans note de portée, ou de portée entière, ou dont la liste des fichiers n'est
// pas établie, n'a pas de delta : aucune ligne d'avant ne reste (le doute vaut le retrait).
import type { Comment } from "../../../../shared/src/ticket/model.ts";
import type { QaVerifiedLine } from "../../../../shared/src/container-api/qa-verified.ts";
import { VERIFIED_PATH } from "../../../../shared/src/container-api/qa-verified.ts";
import { hostLines, nextRecord, recordNote, recordOf, RECORD_MARK } from "../../../../shared/src/ticket/qa-record.ts";
import { VERDICT_AUTHOR, VERDICT_LINE } from "../../../../shared/src/ticket/verdicts.ts";
import { first, mine, type ScopedBranch } from "./replacement-qa.ts";
import { DELTA_MAX_FILES, type FixScope } from "./fix-qa-scope.ts";
import type { Connector } from "../tickets/connector.ts";

export const SCOPE_MARK = "[forge qa] scope ";

// Ce que la note dit : `full` (QA entière), `fix` (le delta d'un correctif ; `files` null quand la liste n'est pas établie),
// `replacement` (la QA d'un replacement : sa liste de fichiers n'est jamais établie ici, la base a bougé).
export type ScopeNote = { kind: "full" | "fix" | "replacement"; changed: string[]; files: string[] | null };

const filesOf = (branches: ScopedBranch[]): string[] =>
  [...new Set(branches.flatMap((b) => [...b.comparison.changed, ...b.comparison.reread].flatMap((x) => x.files).concat(b.comparison.shared)))].sort();

export function scopeNoteText(s: { kind: "full" } | { kind: "replacement"; changed: string[] } | Extract<FixScope, { kind: "fix" }>, changed: string[]): string {
  if (s.kind === "full") return `${SCOPE_MARK}full\n`;
  if (s.kind === "replacement") return `${SCOPE_MARK}replacement\nChanged: ${changed.join(" ")}\n`;
  const files = filesOf(s.branches);
  const known = !s.baseMoved && files.length <= DELTA_MAX_FILES && files.every((f) => VERIFIED_PATH.test(f));
  return `${SCOPE_MARK}fix\nChanged: ${changed.join(" ")}\n${known ? files.map((f) => `File: ${f}`).join("\n") + "\n" : "Files: unknown\n"}`;
}

// La dernière note de portée après le dernier verdict, ou null.
export function scopeNoteOf(comments: Comment[]): ScopeNote | null {
  const verdict = comments.reduce((n, c, i) => (mine(c) && VERDICT_LINE.test(first(c)) ? i : n), -1);
  for (let i = comments.length - 1; i > verdict; i--) {
    const c = comments[i]!;
    if (!mine(c) || !first(c).startsWith(SCOPE_MARK)) continue;
    const kind = first(c).slice(SCOPE_MARK.length);
    if (kind !== "full" && kind !== "fix" && kind !== "replacement") return null;
    const lines = c.text.split("\n");
    const changed = (lines.find((l) => l.startsWith("Changed:")) ?? "").slice("Changed:".length).split(" ").filter((x) => /^[A-Za-z0-9.-]{1,40}$/.test(x));
    const files = kind === "fix" && !lines.includes("Files: unknown") ? lines.filter((l) => l.startsWith("File: ")).map((l) => l.slice("File: ".length)) : null;
    return { kind, changed, files };
  }
  return null;
}

// Une note par départ de QA : la même note déjà la dernière depuis le verdict n'est pas réécrite.
export async function writeScopeNote(tickets: Connector, ticket: string, comments: Comment[], text: string): Promise<void> {
  const verdict = comments.reduce((n, c, i) => (mine(c) && VERDICT_LINE.test(first(c)) ? i : n), -1);
  const last = comments.slice(verdict + 1).filter((c) => mine(c) && first(c).startsWith(SCOPE_MARK)).at(-1);
  if (last?.text === text) return;
  await tickets.addComment({ ticket, author: VERDICT_AUTHOR, kind: "note", subtask: null, text });
}

// Le relevé d'après ce passage, écrit à l'acceptation du rapport, avant son verdict (un arrêt entre les deux se rejoue : un relevé
// déjà écrit pour cet évènement n'est pas réécrit). `branches` : celles de la pile, pour les lignes de CI de l'hôte.
export async function writeRecord(
  tickets: Connector, ticket: string, event: number, comments: Comment[], verified: QaVerifiedLine[] | undefined, branches: string[],
): Promise<void> {
  if (comments.some((c) => mine(c) && first(c) === `${RECORD_MARK}${event}`)) return;
  const scope = scopeNoteOf(comments);
  const delta = scope !== null && scope.kind === "fix" && scope.files !== null ? { files: scope.files } : null;
  const previous = recordOf(comments, ticket);
  const next = nextRecord({ previous, event, lines: verified ?? [], host: hostLines(comments, branches), delta });
  // Un passage sans une ligne, sur un ticket qui n'a jamais eu de relevé (un rapport d'avant, un hôte sans CI) : rien à dire.
  if (previous === null && next.lines.length === 0 && next.retired.length === 0) return;
  await tickets.addComment({ ticket, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: recordNote(ticket, next) });
}
