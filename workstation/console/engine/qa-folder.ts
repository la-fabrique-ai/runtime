// T-180.1: the QA's folder as the page's « QA » tab draws it, from what `ticket.read` already gives (the dossier, the walkthrough, the QA's passes):
// no new field is asked of the host. Every text is an agent's, cleaned here (the screen cleans nothing) and bounded; nothing in it decides a gesture,
// a label, a colour or the sensitivity: the verdict of a pass is its own `verdict` field, and the sensitivity is the host's own word (`sensitivity` of the issue).
import { printableText } from "../../../shared/src/safe-text/printable.ts";
import { INVISIBLE } from "../../../shared/src/safe-text/title.ts";
import { isNothingMark } from "../../../shared/src/container-api/qa-dossier.ts";
import type { QaFolderView } from "./contract.ts";
import type { TicketWhole } from "./forge.ts";

const MAX_TEXT = 2_000;
const MAX_ITEMS = 20;
const MAX_PASSES = 12;
const MAX_DEFECTS = 8;

const clean = (text: unknown, max = MAX_TEXT): string => {
  const t = printableText(String(text ?? "")).replace(INVISIBLE, "").trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
};
/** A written text, or null: the QA wrote nothing, or wrote the mark that says there is nothing (`Nothing.`). */
const written = (text: unknown): string | null => {
  const t = clean(text);
  return t === "" || isNothingMark(t) ? null : t;
};

export function qaFolderOf(whole: Pick<TicketWhole, "dossier" | "tour" | "qa" | "subtasks">): QaFolderView | undefined {
  const { dossier, tour } = whole;
  const passes = whole.qa ?? [];
  if (!dossier && !tour && passes.length === 0) return undefined;
  const live = whole.subtasks.filter((s) => s.status !== "cancelled");
  const files = new Set<string>();
  for (const step of tour?.steps ?? []) for (const f of step.files) files.add(f.path);
  const tests = dossier?.humanTests == null ? null : dossier.humanTests.slice(0, MAX_ITEMS).map((t) => ({ run: clean(t.run), expect: clean(t.expect) })).filter((t) => t.run !== "");
  const notes = dossier?.deliveryNotes == null ? null : dossier.deliveryNotes.slice(0, MAX_ITEMS).map((n) => ({ kind: clean(n.kind, 40), text: clean(n.text) })).filter((n) => n.text !== "");
  const view: QaFolderView = {
    commit: tour === null || tour === undefined ? null : tour.commit,
    testsCommit: dossier?.written?.humanTests ?? null,
    tests: tests === null || tests.length === 0 ? null : tests,
    notes: notes === null || notes.length === 0 ? null : notes,
    frameGap: written(dossier?.frameGap),
    subtasks: live.length,
    repositories: new Set(live.map((s) => s.repository)).size,
    tour: tour === null || tour === undefined ? null : { steps: tour.steps.length, files: files.size, complete: tour.complete },
    passes: passes.slice(-MAX_PASSES).map((p) => ({
      event: p.event, verdict: p.verdict, at: p.at,
      defects: p.defects.slice(0, MAX_DEFECTS).map((d) => ({ subtask: d.subtask, text: clean(d.text, 600) })),
      omitted: Math.max(0, p.defects.length - MAX_DEFECTS),
      fixes: p.fixes.slice(0, MAX_ITEMS),
    })),
    passCount: passes.length,
  };
  return view;
}
