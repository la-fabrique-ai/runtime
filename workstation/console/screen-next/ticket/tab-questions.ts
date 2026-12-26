// « Questions »: every question of the ticket with its answer, the Pilot's and the executors'. The engine gives the text, the context, the proposals and the
// answer; it does not give a date, an author, a type or the step of a question (said on the tab), so none is shown. Open ones come first; the open one is
// also at the head of « Suivi ». A text of a question decides nothing here.
import type { IssueDetail } from "../../engine/contract.ts";

export type QuestionItem = {
  id: string;
  /** Who asked, as the engine knows it: the Pilot, or an executor's request (and the sub-task it is about). */
  from: "pilot" | "executor";
  subtask: string | null;
  text: string;
  context: string;
  choices: string[];
  answer: string | null;
};
export type QuestionsModel = { open: QuestionItem[]; answered: QuestionItem[]; reading: boolean };

export function questionsModel(detail: IssueDetail | undefined): QuestionsModel {
  const m = detail?.mission;
  const items: QuestionItem[] = [
    ...(m?.questions ?? []).map((q): QuestionItem => ({ id: q.id, from: "pilot", subtask: null, text: q.text, context: q.context, choices: q.proposals, answer: q.answer ?? null })),
    ...(m?.development?.requests ?? []).map((r): QuestionItem => ({ id: r.id, from: "executor", subtask: r.ticketId ?? null, text: r.text, context: r.context, choices: r.choices, answer: r.answer ?? null })),
  ];
  return { open: items.filter((i) => i.answer === null), answered: items.filter((i) => i.answer !== null), reading: detail === undefined };
}
