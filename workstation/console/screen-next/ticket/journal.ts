// « Vos gestes et l’équipe »: what happened on the ticket, newest first, built only from what the engine can date (the versions the host recorded and
// approved, the options with who and when, the pause, the change asked, the « pass now », the QA passes, the reports and the comments). A line with no
// readable date is not written. What it cannot say (a priority changed, the moment of the launch, an answer, a replacement) is said once under the list.
import type { IssueDetail } from "../../engine/contract.ts";
import { WORDS } from "../words.ts";
import { approvalWords } from "./approval.ts";

export type JournalLine = { at: number; who: "you" | "team" | "forge"; text: string; /** A text an agent or a peer wrote: shown apart, as data. */ quoted: string | null };
export const JOURNAL_MAX = 40;

const dated = (iso: string | undefined | null): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
};
const snippet = (text: string): string => { const one = text.replace(/\s+/g, " ").trim(); return one.length > 140 ? `${one.slice(0, 140)}…` : one; };

export function journalOf(detail: IssueDetail | undefined): JournalLine[] {
  const m = detail?.mission;
  if (m === undefined) return [];
  const j = WORDS.follow.journal;
  const out: JournalLine[] = [];
  const add = (iso: string | undefined | null, who: JournalLine["who"], text: string, quoted: string | null = null) => {
    const at = dated(iso);
    if (at !== null) out.push({ at, who, text, quoted });
  };
  for (const file of ["spec", "plan"] as const) {
    const v = m.versions?.[file];
    if (v === undefined) continue;
    const what = file === "spec" ? "Spec" : "Plan";
    add(v.writtenAt, "team", j.written(`${what} v${v.version}`));
    if (v.approval !== undefined) add(v.approval.at, v.approval.kind === "automatic" ? "forge" : "you", j.approved(`${what} v${v.version}`, approvalWords(v.approval)!));
  }
  for (const o of m.options ?? []) add(o.at, "you", j.option(WORDS.ticket.options[o.option === "approve-spec" ? "spec" : o.option === "approve-plan" ? "split" : "launch"]!, o.by));
  if (m.chain !== undefined) add(m.chain.at, "you", j.chain(m.chain.by));
  if (m.marks?.parked) add(m.marks.parked.at, "you", j.paused(m.marks.parked.by));
  if (m.marks?.changing) add(m.marks.changing.at, "you", j.change(m.marks.changing.file === "spec" ? "la spec" : m.marks.changing.file === "split" ? "le plan" : "le brief", m.marks.changing.revision, m.marks.changing.by));
  if (m.marks?.pass) add(m.marks.pass.at, "you", j.pass(m.marks.pass.by));
  for (const q of m.qaRuns ?? []) add(q.at, "team", q.verdict === "ok" ? j.qaOk : q.verdict === "ko" ? j.qaKo : j.qaReport);
  for (const s of m.subtaskLines ?? []) if (s.report !== undefined) add(s.report.at, "team", j.report(s.id));
  for (const c of m.comments ?? []) add(c.at, c.author === "human" ? "you" : "team", j.comment(c.author), snippet(c.text));
  return out.sort((a, b) => b.at - a.at).slice(0, JOURNAL_MAX);
}
