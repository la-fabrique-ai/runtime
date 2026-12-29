// « Questions »: every question of the ticket with its answer, the Pilot's and the executors'. The engine gives the text, the context, the proposals and the
// answer; it does not give a date, an author, a type or the step of a question (said on the tab), so none is shown. Open ones come first; the open one is
// also at the head of « Suivi ». A text of a question decides nothing here.
import type { IssueDetail } from "../../engine/contract.ts";
import { clip, type HeadQuestion } from "./head-block.ts";

/** The tab reads a question whole: the bound is only a guard on a hostile size, far above any question (the head of « Suivi » keeps its own, shorter one). */
const WHOLE = 20000;

/** A `HeadQuestion` (what « Suivi » answers: kind, id, revision, `canAnswer`) with what the tab also says. The texts are bounded as the head's are. */
export type QuestionItem = HeadQuestion & {
  /** Who asked, as the engine knows it: the Pilot, or an executor's request (and the sub-task it is about). */
  from: "pilot" | "executor";
  subtask: string | null;
  answer: string | null;
  /** The type (functional, technical, security) and the step of the question, only when the host gives them. It gives neither today (`ticket.read` carries no such field), so both stay absent and the tab draws no pill for them. */
  type?: string;
  step?: string;
};
export type QuestionsModel = { open: QuestionItem[]; answered: QuestionItem[]; reading: boolean };

export function questionsModel(detail: IssueDetail | undefined): QuestionsModel {
  const m = detail?.mission;
  const offered = m?.gestures?.answer === true;
  const bound = (choices: string[]) => choices.slice(0, 6).map((c) => clip(c, 2000));
  // The choices come as the host gives them: the recommended one first (`Question.proposals`, `Request.choices`); no other field names it.
  const items: QuestionItem[] = [
    ...(m?.questions ?? []).map((q): QuestionItem => ({ kind: "question", id: q.id, revision: q.revision ?? null, from: "pilot", subtask: null, text: clip(q.text, WHOLE), context: clip(q.context, WHOLE), choices: bound(q.proposals),
      answer: q.answer ?? null, canAnswer: q.answer === undefined && offered && q.revision !== undefined })),
    ...(m?.development?.requests ?? []).map((r): QuestionItem => ({ kind: "request", id: r.id, revision: null, from: "executor", subtask: r.ticketId ?? null, text: clip(r.text, WHOLE), context: clip(r.context, WHOLE), choices: bound(r.choices),
      answer: r.answer ?? null, canAnswer: r.answer === undefined && offered })),
  ];
  return { open: items.filter((i) => i.answer === null), answered: items.filter((i) => i.answer !== null), reading: detail === undefined };
}
