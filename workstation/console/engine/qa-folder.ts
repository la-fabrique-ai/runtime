// T-180.1: the QA's folder as the page's « QA » tab draws it, from what `ticket.read` already gives (the dossier, the walkthrough, the QA's passes):
// no new field is asked of the host. Every text is an agent's, cleaned here (the screen cleans nothing) and bounded; nothing in it decides a gesture,
// a label, a colour or the sensitivity: the verdict of a pass is its own `verdict` field, and the sensitivity is the host's own word (`sensitivity` of the issue).
import { printableText } from "../../../shared/src/safe-text/printable.ts";
import { INVISIBLE } from "../../../shared/src/safe-text/title.ts";
import { isNothingMark } from "../../../shared/src/container-api/qa-dossier.ts";
import type { QaFolderView, VisitStepView, VisitView } from "./contract.ts";
import type { TicketWhole } from "./forge.ts";

const MAX_TEXT = 2_000;
const MAX_ITEMS = 20;
const MAX_PASSES = 12;
const MAX_DEFECTS = 8;
const MAX_STEPS = 60;
const MAX_STEP_FILES = 40;
const SENSITIVITIES = ["high", "normal", "low"] as const;

const clean = (text: unknown, max = MAX_TEXT): string => {
  const t = printableText(String(text ?? "")).replace(INVISIBLE, "").trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
};
/** A written text, or null: the QA wrote nothing, or wrote the mark that says there is nothing (`Nothing.`). */
const written = (text: unknown): string | null => {
  const t = clean(text);
  return t === "" || isNothingMark(t) ? null : t;
};

type Pass = NonNullable<TicketWhole["qa"]>[number];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The walkthrough's steps as the « Revue » tab reads them: every text cleaned, the sensitivity kept only when it is one of the host's three words, a step that is no object dropped. */
function visitOf(tour: Record<string, unknown> | null): VisitView | null {
  if (tour === null) return null;
  const raw = list(tour.steps);
  const steps = raw.slice(0, MAX_STEPS).filter(isObj).map((step): VisitStepView => ({
    title: clean(step.title, 200), text: clean(step.text, 1_100), reason: clean(step.reason, 320),
    sensitivity: (SENSITIVITIES as readonly unknown[]).includes(step.sensitivity) ? step.sensitivity as VisitStepView["sensitivity"] : null,
    files: list(step.files).slice(0, MAX_STEP_FILES).filter(isObj).flatMap((f) => (typeof f.path === "string" && f.path.length <= 500 ? [f.path] : [])),
    subtasks: list(step.subtasks).filter((s): s is string => typeof s === "string" && /^[A-Za-z0-9._-]{1,40}$/.test(s)),
    generated: step.generated === true,
  }));
  return { commit: String(tour.commit), complete: tour.complete !== false, steps, omittedSteps: Math.max(0, raw.length - steps.length) };
}

// The engine does not go through the CLI's checks of the reading (`reading.ts`): a field of a shape it does not know is read as absent, never guessed at.
export function qaFolderOf(whole: Pick<TicketWhole, "dossier" | "tour" | "qa" | "subtasks">): QaFolderView | undefined {
  const dossier = isObj(whole.dossier) ? whole.dossier : null;
  const tour = isObj(whole.tour) && typeof whole.tour.commit === "string" ? whole.tour : null;
  const passes = list(whole.qa).filter((p): p is Pass =>
    isObj(p) && (p.verdict === "ok" || p.verdict === "ko") && Number.isSafeInteger(p.event) && typeof p.at === "string" && Array.isArray(p.defects) && Array.isArray(p.fixes));
  if (!dossier && !tour && passes.length === 0) return undefined;
  const live = list(whole.subtasks).filter((s): s is TicketWhole["subtasks"][number] => isObj(s) && s.status !== "cancelled");
  const files = new Set<string>();
  for (const step of list(tour?.steps)) for (const f of list(isObj(step) ? step.files : undefined)) if (isObj(f) && typeof f.path === "string") files.add(f.path);
  const tests = list(dossier?.humanTests).slice(0, MAX_ITEMS).filter(isObj).map((t) => ({ run: clean(t.run), expect: clean(t.expect) })).filter((t) => t.run !== "");
  const notes = list(dossier?.deliveryNotes).slice(0, MAX_ITEMS).filter(isObj).map((n) => ({ kind: clean(n.kind, 40), text: clean(n.text) })).filter((n) => n.text !== "");
  const writtenAt = isObj(dossier?.written) && typeof dossier.written.humanTests === "string" ? dossier.written.humanTests : null;
  const view: QaFolderView = {
    commit: tour === null ? null : String(tour.commit),
    testsCommit: writtenAt,
    tests: tests.length === 0 ? null : tests,
    notes: notes.length === 0 ? null : notes,
    frameGap: written(dossier?.frameGap),
    subtasks: live.length,
    repositories: new Set(live.map((s) => s.repository)).size,
    tour: tour === null ? null : { steps: list(tour.steps).length, files: files.size, complete: tour.complete !== false },
    passes: passes.slice(-MAX_PASSES).map((p) => ({
      event: p.event, verdict: p.verdict, at: clean(p.at, 40),
      defects: p.defects.slice(0, MAX_DEFECTS).filter(isObj).map((d) => ({ subtask: typeof d.subtask === "string" ? clean(d.subtask, 40) : null, text: clean(d.text, 600) })),
      omitted: Math.max(0, p.defects.length - MAX_DEFECTS),
      fixes: p.fixes.slice(0, MAX_ITEMS).filter((f): f is string => typeof f === "string").map((f) => clean(f, 40)),
    })),
    passCount: passes.length,
    visit: visitOf(tour),
  };
  return view;
}
