// The block at the head of « Suivi »: one per reason the host calculates (`stateReason`), with the gestures it carries on the spot. The reason is a closed
// code: it alone chooses the title, the colour and the gestures (the table of `you/reasons.ts` for what is known, the sentences of `words.ts`). A gesture
// is there only when the host offers it (`MissionDetail.gestures`). What an agent or the host wrote (a question, the note of a version, a problem's
// sentence, the forge's own phrase of a reason this table does not know) is carried apart in `quoted`: shown as a quote, deciding nothing.
import { stateOf } from "../../../../shared/src/console-engine/ticket-state.ts";
import type { IssueDetail, IssueSummary, MissionDetail } from "../../engine/contract.ts";
import { ageMs, ageWords } from "../state/since.ts";
import type { Tone } from "../theme.ts";
import { reasonInfo } from "../you/reasons.ts";
import { WORDS } from "../words.ts";
import { approvalWords, versionName } from "./approval.ts";
import { stageOf } from "./stages.ts";
import type { Tab } from "./tabs.ts";

export type HeadGestureId = "answer" | "talk" | "read" | "approve" | "change" | "start" | "resume" | "retry" | "withdraw" | "brief";
/** `file` and `revision`: the version the gesture goes with, as the host named it when the block was drawn. */
export type HeadGesture = { id: HeadGestureId; label: string; primary: boolean; tab?: Tab; file?: "spec" | "split"; revision?: number; chain?: boolean };
export type HeadQuestion = { kind: "question" | "request"; id: string; revision: number | null; text: string; context: string; choices: string[]; canAnswer: boolean };
export type HeadBlock = {
  /** The host's code, or null when none was given. */
  code: string | null;
  known: boolean;
  /** « question », « validate »…: a colour of meaning, chosen by the code only. `neutral` when nothing asks. */
  tone: Tone;
  asking: boolean;
  title: string;
  /** The screen's own sentences. */
  lines: string[];
  /** Texts of agents and of the host, shown as quotes. */
  quoted: string[];
  question: HeadQuestion | null;
  gestures: HeadGesture[];
  /** « depuis 3 h », when the host dates it. */
  since: string | null;
};

const NOT_ASKING = new Set(["ticket", "mirror", "executor-free", "executor-paused", "by-program", "by-agent"]);
const SIDE_LINES = 600;
export const clip = (text: string, max = SIDE_LINES): string => (text.length > max ? `${text.slice(0, max)}…` : text);

const one = (id: HeadGestureId, label: string, primary: boolean, more: Partial<HeadGesture> = {}): HeadGesture => ({ id, label, primary, ...more });

function optionLines(mission: MissionDetail | undefined): string[] {
  const set = (mission?.options ?? []).filter((o) => o.option === "approve-spec" || o.option === "approve-plan");
  if (set.length === 0) return [];
  return [...set.map((o) => WORDS.follow.optionSet(WORDS.ticket.options[o.option === "approve-spec" ? "spec" : "split"]!, o.by)), WORDS.follow.optionNote];
}

function approvalBlock(file: "spec" | "split", detail: IssueDetail | undefined, base: Omit<HeadBlock, "title" | "lines" | "quoted" | "gestures">): HeadBlock {
  const mission = detail?.mission;
  const g = mission?.gestures;
  const revision = g?.approve?.[file];
  const version = revision ?? mission?.versions?.[file === "spec" ? "spec" : "plan"]?.version ?? null;
  const what = file === "spec" ? WORDS.follow.head.specApproval(version) : WORDS.follow.head.splitApproval(version);
  const note = file === "spec" ? mission?.spec?.note : mission?.plan?.note;
  const change = file === "split" ? mission?.planChange : undefined;
  const lines = [...optionLines(mission)];
  const quoted = change === undefined ? [typeof note === "string" && note.trim() !== "" ? clip(note.trim()) : WORDS.follow.head.nothingProposed] : [];
  let title = what;
  if (change !== undefined) {
    // A plan changed after the start: what changes (forge's own sentences), what happens while the human reads, what the agreement stops. The Pilot's note is a quote.
    const w = WORDS.follow.planChange;
    title = w.title(change.version);
    lines.unshift(...change.summary.map((x) => clip(x, 300)), w.during, (change.stopped ?? []).length > 0 ? w.stops(change.stopped!) : w.stopsNone);
    if (change.confirm) lines.push(WORDS.follow.head.changedPlanConfirm);
    if (typeof note === "string" && note.trim() !== "") { lines.push(w.why); quoted.push(clip(note.trim())); }
  }
  const gestures: HeadGesture[] = [one("read", file === "spec" ? WORDS.follow.gestures.readSpec : WORDS.follow.gestures.readPlan, false, { tab: file === "spec" ? "spec" : "plan" })];
  if (revision !== undefined) gestures.push(one("approve", WORDS.follow.gestures.approve(WORDS.ticket.options[file]!, revision), true, { file, revision, chain: change === undefined && mission?.plan?.launched !== true }));
  // « Demander un changement » is not offered while a change is open: the host offers « retirer » then, and the page says why.
  if (g?.change?.[file] !== undefined) gestures.push(one("change", WORDS.follow.gestures.change, false, { file }));
  else if (g?.withdrawChange === true) { gestures.push(one("withdraw", WORDS.follow.gestures.withdraw, false)); lines.push(WORDS.follow.head.changeNoMore); }
  if (change !== undefined) gestures.push(one("talk", WORDS.follow.gestures.talk, false));
  return { ...base, title, lines, quoted, gestures };
}

function openQuestion(mission: MissionDetail | undefined, code: string): HeadQuestion | null {
  if (mission === undefined) return null;
  const canAnswer = mission.gestures?.answer === true;
  if (code === "question") {
    const q = mission.questions.find((x) => x.answer === undefined);
    return q === undefined ? null : { kind: "question", id: q.id, revision: q.revision ?? null, text: clip(q.text), context: clip(q.context), choices: q.proposals.slice(0, 6).map((p) => clip(p, 200)), canAnswer: canAnswer && q.revision !== undefined };
  }
  const r = (mission.development?.requests ?? []).find((x) => x.answer === undefined);
  return r === undefined ? null : { kind: "request", id: r.id, revision: null, text: clip(r.text), context: clip(r.context), choices: r.choices.slice(0, 6).map((p) => clip(p, 200)), canAnswer };
}

const problemTexts = (summary: IssueSummary, mission: MissionDetail | undefined): string[] =>
  [...(mission?.problems ?? summary.problems ?? [])].map((p) => clip(p.text, 300)).slice(0, 4);

/** What the forge does when nothing waits for the human, from the host's stage, state and reason (a closed code), never from a text. */
function nothingBlock(summary: IssueSummary, detail: IssueDetail | undefined, base: Omit<HeadBlock, "title" | "lines" | "quoted" | "gestures">): HeadBlock {
  const n = WORDS.follow.nothing;
  const stage = stageOf(summary);
  const code = stateOf(summary).reason?.code ?? null;
  const waiting = (summary.dependsOn ?? []).filter((d) => !d.satisfied).length;
  const working = (summary.working ?? []).map((w) => (w.executor === null ? w.subtask : `${w.subtask} (${w.executor})`)).slice(0, 4);
  const lines: string[] = [];
  if (stage === "done") lines.push(n.done);
  else if (stage === "cancelled") lines.push(n.cancelled);
  else if (code === "ticket" || (stateOf(summary).state === "waiting" && waiting > 0)) lines.push(n.waitsTickets(Math.max(waiting, 1)));
  else if (code === "executor-free") lines.push(n.waitsExecutor);
  else if (code === "executor-paused") lines.push(n.waitsPaused);
  else if (code === "mirror") lines.push(n.waitsMirror);
  else if (code === "by-program" || code === "by-agent" || stateOf(summary).state === "replacement") lines.push(n.replacement);
  else if (working.length > 0) lines.push(n.workingOn(working));
  else if (stateOf(summary).state === "running") lines.push(stage === "qa" ? n.qa : stage === "need" || stage === "spec" || stage === "plan" ? n.pilot : n.running);
  else lines.push(detail === undefined ? n.reading : n.unknown);
  return { ...base, asking: false, tone: "neutral", title: n.title, lines, quoted: [], gestures: [] };
}

/** The block at the head of « Suivi »; null while the list does not hold the ticket. `now`: for « depuis 3 h ». */
export function headBlockOf(summary: IssueSummary | undefined, detail: IssueDetail | undefined, now: number): HeadBlock | null {
  if (summary === undefined) return null;
  const mission = detail?.mission;
  const g = mission?.gestures;
  const reason = stateOf(summary).reason ?? null;
  const code = reason?.code ?? null;
  const age = ageMs(stateOf(summary).since, now);
  const { info, known } = reasonInfo(reason);
  const base = { code, known, tone: info.tone, asking: true, question: null as HeadQuestion | null, since: age === null ? null : WORDS.follow.head.since(ageWords(age)) };
  const h = WORDS.follow.head;
  if (code === null || NOT_ASKING.has(code) || (stateOf(summary).state !== "you" && !known)) return nothingBlock(summary, detail, { ...base, question: null });
  const talk = one("talk", WORDS.follow.gestures.talk, false);
  switch (code) {
    case "question": case "answer": {
      const question = openQuestion(mission, code);
      return { ...base, title: code === "question" ? WORDS.follow.head.question : WORDS.follow.head.answer, lines: [], quoted: [], question, gestures: [talk] };
    }
    case "spec-approval": return approvalBlock("spec", detail, base);
    case "split-approval": return approvalBlock("split", detail, base);
    case "launch": {
      const spec = mission?.versions?.spec, plan = mission?.versions?.plan;
      const named = [spec === undefined ? null : versionName("spec", spec.version), plan === undefined ? null : versionName("split", plan.version)];
      const said = [spec === undefined ? null : approvalWords(spec.approval), plan === undefined ? null : approvalWords(plan.approval)];
      const parts = named.flatMap((name, i) => (name === null ? [] : [said[i] === null ? name : `${name} (${said[i]})`]));
      return { ...base, title: h.launch, lines: [parts.length === 0 ? h.launchNothing : h.launchLine(parts.join(" · "))], quoted: [], gestures: g?.launch === true ? [one("start", WORDS.follow.gestures.start, true)] : [] };
    }
    case "paused": {
      const at = age ?? ageMs(mission?.marks?.parked?.at, now);
      const lines = [...(at === null ? [] : [h.pausedSince(ageWords(at))]), ...(mission?.marks?.parked ? [h.pausedBy(mission.marks.parked.by)] : []), h.pausedKept];
      return { ...base, title: h.paused, lines, quoted: [], gestures: g?.resume === true ? [one("resume", WORDS.follow.gestures.resume, true)] : [] };
    }
    case "review": {
      const a = mission?.acceptedRefusal;
      const when = a === undefined ? null : ageMs(a.at, now);
      return { ...base, title: a === undefined ? h.review : h.acceptedTitle, lines: [a === undefined ? h.reviewLine : h.acceptedLine(a.by, when === null ? null : ageWords(when), a.defects)], quoted: [], gestures: mission?.reviewReport !== undefined ? [one("read", WORDS.follow.gestures.readReview, true, { tab: "review" })] : [] };
    }
    case "merge": return { ...base, title: h.merge, lines: [h.mergeLine], quoted: [], gestures: [] };
    case "held": case "refused-review": {
      const round = mission?.lastRound !== undefined && mission.lastRound !== "unread" ? mission.lastRound.last : undefined;
      const count = round === undefined ? 0 : round.defects.length + round.omitted;
      const lines = [code === "held" ? (count > 0 ? h.heldLine(count) : h.heldNone) : h.refusedLine];
      return { ...base, title: code === "held" ? h.held : h.refused, lines, quoted: (round?.defects ?? []).slice(0, 3).map((d) => clip(d.text, 300)), gestures: [one("read", WORDS.follow.gestures.readQa, false, { tab: "qa" }), talk] };
    }
    case "problem": {
      const texts = problemTexts(summary, mission);
      return { ...base, title: h.problem, lines: texts.length === 0 ? [h.problemNone] : [], quoted: texts, gestures: [...(g?.retry === true ? [one("retry", WORDS.follow.gestures.retry, true)] : []), talk] };
    }
    case "change": {
      const c = mission?.marks?.changing;
      const when = c === undefined ? null : ageMs(c.at, now);
      const gestures = [...(g?.withdrawChange === true ? [one("withdraw", WORDS.follow.gestures.withdraw, true)] : []), ...(g?.decideBrief === true ? [one("brief", WORDS.follow.gestures.brief, false)] : []), talk];
      return { ...base, title: h.change, lines: [...(c === undefined ? [] : [h.changeLine(c.file, c.revision, c.by, when === null ? null : ageWords(when))]), h.changeNoMore], quoted: [], gestures };
    }
    case "pilot-silent": case "pilot-stuck": return { ...base, title: code === "pilot-silent" ? h.pilotSilent : h.pilotStuck, lines: [h.pilotLine], quoted: [], gestures: [talk] };
    default: {
      // A reason this table does not know (a newer host): the forge's own phrase, no gesture of ours.
      const said = [summary.waits, ...problemTexts(summary, mission)].flatMap((t) => (typeof t === "string" && t.trim() !== "" ? [clip(t.trim(), 300)] : []));
      return { ...base, known: false, tone: "neutral", title: h.unknown, lines: [said.length === 0 ? h.unknownNone : h.unknownLine], quoted: said.slice(0, 3), gestures: [] };
    }
  }
}
