// Le relevé cumulé de ce que la QA a vérifié sur un ticket (T-148), gardé dans le ticket : une note `[forge record] <évènement>`
// de l'orchestrateur par passage de QA (accord ou refus), dont le corps est le JSON du relevé. Rien de neuf dans le connecteur :
// un adaptateur qui ne sait rien de cela la garde comme une note. La dernière note valable vaut ; elle porte le ticket qu'elle
// décrit, et celle d'un autre ticket n'est jamais lue.
//
// Les règles, que seul l'hôte applique (la QA ne dit jamais « inchangé ») :
// - les lignes du passage s'ajoutent ;
// - une ligne d'un passage d'avant reste, marquée « vérifié sur un commit d'avant, inchangé depuis », quand la zone qu'elle
//   couvre n'est touchée par aucun fichier du delta que l'hôte a établi pour ce passage ;
// - une ligne dont la zone a changé est retirée, jusqu'à ce que la QA la revérifie : elle reste dite « à revérifier » ;
// - dans le doute (pas de delta : QA entière, zone « repo » ou illisible), elle est retirée. Une commande de test couvre tout le
//   dépôt : elle tombe à chaque changement.
// Les lignes de CI viennent des notes de l'hôte (ci-notes.ts), jamais de la QA : à chaque passage elles sont relues, jamais gardées.
import { COVERS_REPO, VERIFIED_PATH, VERIFIED_RESULTS, type QaVerifiedLine } from "../container-api/qa-verified.ts";
import { ciEntries } from "./ci-notes.ts";
import type { Comment } from "./model.ts";
import { VERDICT_AUTHOR } from "./verdicts.ts";

export const RECORD_MARK = "[forge record] ";
// Les bornes du relevé d'un ticket : les lignes gardées et la liste « à revérifier ».
export const RECORD_LINES_MAX = 60;
export const RECORD_HOST_LINES_MAX = 20;
export const RECORD_RETIRED_MAX = 60;

export type RecordLine = QaVerifiedLine & { by: "qa" | "host"; event: number };
// Pourquoi une ligne n'a plus de ligne : `changed` (sa zone a changé), `unclear` (le delta ne se dit pas, ou la zone ne se dit pas),
// `record-full` (le relevé est plein : elle est la plus ancienne).
export const RETIRED_WHY = ["changed", "unclear", "record-full"] as const;
export type RetiredWhy = (typeof RETIRED_WHY)[number];
export type RetiredLine = { text: string; commit: string; why: RetiredWhy };
export type QaRecord = { event: number; lines: RecordLine[]; retired: RetiredLine[] };

const SHA = /^[0-9a-f]{40}$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function recordNote(ticket: string, r: QaRecord): string {
  return `${RECORD_MARK}${r.event}\nTicket: ${ticket}\n\n${JSON.stringify({ lines: r.lines, retired: r.retired }, null, 2)}\n`;
}

const coversOk = (c: unknown): c is QaVerifiedLine["covers"] =>
  c === COVERS_REPO || (Array.isArray(c) && c.length >= 1 && c.length <= 10 && c.every((p) => typeof p === "string" && VERIFIED_PATH.test(p)));

// Une note abîmée (éditée à la main) n'est pas un relevé : rien, jamais une ligne devinée.
function parse(event: number, json: string): QaRecord | null {
  let v: unknown;
  try { v = JSON.parse(json); } catch { return null; }
  if (!isObj(v) || !Array.isArray(v.lines) || !Array.isArray(v.retired)) return null;
  const lines: RecordLine[] = [];
  for (const x of v.lines as unknown[]) {
    if (!isObj(x) || typeof x.text !== "string" || typeof x.commit !== "string" || !SHA.test(x.commit) || !(VERIFIED_RESULTS as readonly unknown[]).includes(x.result)) return null;
    if (!coversOk(x.covers) || (x.by !== "qa" && x.by !== "host") || !Number.isInteger(x.event)) return null;
    lines.push({ text: x.text, result: x.result as RecordLine["result"], commit: x.commit, covers: x.covers, by: x.by, event: x.event as number });
  }
  const retired: RetiredLine[] = [];
  for (const x of v.retired as unknown[]) {
    if (!isObj(x) || typeof x.text !== "string" || typeof x.commit !== "string" || !(RETIRED_WHY as readonly unknown[]).includes(x.why)) return null;
    retired.push({ text: x.text, commit: x.commit, why: x.why as RetiredWhy });
  }
  return { event, lines, retired };
}

// Le dernier relevé de CE ticket, ou null (aucun, abîmé, ou d'un autre ticket).
export function recordOf(comments: Comment[], ticket: string): QaRecord | null {
  let found: QaRecord | null = null;
  for (const c of comments) {
    if (c.author !== VERDICT_AUTHOR || c.kind !== "note") continue;
    const lines = c.text.split("\n");
    const m = /^\[forge record\] ([1-9][0-9]{0,15})$/.exec(lines[0] ?? "");
    if (m === null || lines[1] !== `Ticket: ${ticket}`) continue;
    found = parse(Number(m[1]), lines.slice(2).join("\n"));
  }
  return found;
}

// Une ligne gardée « vaut » pour une zone que le delta ne touche pas. Un chemin de dossier finit par `/` ; un fichier couvre aussi
// ce qu'il y a dessous s'il est un dossier sans `/` final.
export function touches(covers: QaVerifiedLine["covers"], files: readonly string[]): boolean {
  if (covers === COVERS_REPO) return true;
  return covers.some((path) => {
    // Un chemin que le contrôle de l'hôte refuserait (`.`, `a//b`, une note éditée à la main) ne se dit pas : le doute, la zone est touchée.
    if (!VERIFIED_PATH.test(path)) return true;
    const dir = path.endsWith("/") ? path : `${path}/`;
    return files.some((f) => f === path || f.startsWith(dir));
  });
}

// Les lignes que l'hôte a établies depuis les notes de CI de l'orchestrateur (T-142) : la dernière note de chaque branche de la
// pile, sur le commit qu'elle nomme ; elle couvre tout le dépôt. Rien n'y vient de la QA.
export function hostLines(comments: Comment[], branches: readonly string[]): QaVerifiedLine[] {
  const entries = ciEntries(comments);
  const out: QaVerifiedLine[] = [];
  for (const b of branches) {
    const last = entries.filter((e) => e.branch === b && e.kind !== "held").at(-1);
    if (last === undefined || last.tip === null || !SHA.test(last.tip)) continue;
    if (last.kind !== "green" && last.kind !== "red" && last.kind !== "unverified") continue;
    const result = last.kind === "green" ? "pass" : last.kind === "red" ? "fail" : "not-run";
    out.push({ text: `The repository's CI command on ${b}`, result, commit: last.tip, covers: COVERS_REPO });
  }
  return out.slice(0, RECORD_HOST_LINES_MAX);
}

// Le relevé d'après un passage. `delta` : les fichiers que l'hôte a établis comme changés depuis la QA d'avant, ou null quand il
// ne l'a pas établi (QA entière, doute) : aucune ligne d'avant ne reste alors.
export function nextRecord(input: {
  previous: QaRecord | null; event: number; lines: readonly QaVerifiedLine[]; host: readonly QaVerifiedLine[]; delta: { files: readonly string[] } | null;
}): QaRecord {
  const { previous, event, delta } = input;
  const fresh: RecordLine[] = [];
  const seen = new Set<string>();
  // Les lignes de l'hôte d'abord : une ligne de la QA au même texte ne se fait jamais passer pour celle de l'hôte.
  for (const [by, list] of [["host", input.host], ["qa", input.lines]] as const) {
    for (const l of list) {
      if (seen.has(l.text)) continue;
      seen.add(l.text);
      fresh.push({ ...l, by, event });
    }
  }
  const kept: RecordLine[] = [];
  const retired: RetiredLine[] = [];
  for (const l of previous?.lines ?? []) {
    // Les lignes de l'hôte sont relues à chaque passage ; une ligne revérifiée par la QA remplace l'ancienne.
    if (l.by === "host" || seen.has(l.text)) continue;
    if (delta === null) retired.push({ text: l.text, commit: l.commit, why: "unclear" });
    else if (l.covers === COVERS_REPO) retired.push({ text: l.text, commit: l.commit, why: "changed" });
    else if (touches(l.covers, delta.files)) retired.push({ text: l.text, commit: l.commit, why: "changed" });
    else kept.push(l);
  }
  // Ce qui était « à revérifier » le reste, tant qu'aucune ligne n'a le même texte.
  const live = new Set([...fresh, ...kept].map((l) => l.text));
  const before = (previous?.retired ?? []).filter((r) => !live.has(r.text) && !retired.some((x) => x.text === r.text));
  const room = Math.max(0, RECORD_LINES_MAX - fresh.length);
  const over = kept.slice(0, Math.max(0, kept.length - room));
  const lines = [...fresh, ...kept.slice(over.length)].slice(0, RECORD_LINES_MAX);
  for (const l of over) retired.push({ text: l.text, commit: l.commit, why: "record-full" });
  return { event, lines, retired: [...before, ...retired].slice(-RECORD_RETIRED_MAX) };
}
