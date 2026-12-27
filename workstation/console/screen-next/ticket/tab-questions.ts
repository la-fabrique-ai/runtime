// « Questions »: every question of the ticket with its answer, the Pilot's and the executors'. The engine gives the text, the context, the proposals and the
// answer; it does not give a date, an author, a type or the step of a question (said on the tab), so none is shown. Open ones come first; the open one is
// also at the head of « Suivi ». A text of a question decides nothing here.
import type { IssueDetail } from "../../engine/contract.ts";
import { clip, type HeadQuestion } from "./head-block.ts";

/** A `HeadQuestion` (what « Suivi » answers: kind, id, revision, `canAnswer`) with what the tab also says. The texts are bounded as the head's are. */
export type QuestionItem = HeadQuestion & {
  /** Who asked, as the engine knows it: the Pilot, or an executor's request (and the sub-task it is about). */
  from: "pilot" | "executor";
  subtask: string | null;
  answer: string | null;
};
export type QuestionsModel = { open: QuestionItem[]; answered: QuestionItem[]; reading: boolean };

export function questionsModel(detail: IssueDetail | undefined): QuestionsModel {
  const m = detail?.mission;
  const offered = m?.gestures?.answer === true;
  const bound = (choices: string[]) => choices.slice(0, 6).map((c) => clip(c, 200));
  // The choices come as the host gives them: the recommended one first (`Question.proposals`, `Request.choices`); no other field names it.
  const items: QuestionItem[] = [
    ...(m?.questions ?? []).map((q): QuestionItem => ({ kind: "question", id: q.id, revision: q.revision ?? null, from: "pilot", subtask: null, text: clip(q.text), context: clip(q.context), choices: bound(q.proposals),
      answer: q.answer ?? null, canAnswer: q.answer === undefined && offered && q.revision !== undefined })),
    ...(m?.development?.requests ?? []).map((r): QuestionItem => ({ kind: "request", id: r.id, revision: null, from: "executor", subtask: r.ticketId ?? null, text: clip(r.text), context: clip(r.context), choices: bound(r.choices),
      answer: r.answer ?? null, canAnswer: r.answer === undefined && offered })),
  ];
  return { open: items.filter((i) => i.answer === null), answered: items.filter((i) => i.answer !== null), reading: detail === undefined };
}
