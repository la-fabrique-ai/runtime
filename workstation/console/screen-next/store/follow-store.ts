// What « Suivi » does on the spot: approve the version shown, answer a question, comment, retry, start, and which reports are open. No Herdr here. Every
// gesture goes through the ticket store's one-at-a-time writer, for the ticket and the version the screen shows: the ticket is read again first and a
// gesture the host no longer offers, or a version that is no longer the one named, sends nothing and the screen has the new reading.
import { threadText } from "../../../../shared/src/safe-text/thread-text.ts";
import type { IssueDetail } from "../../engine/contract.ts";
import type { HeadQuestion } from "../ticket/head-block.ts";
import { WORDS } from "../words.ts";
import type { TicketStore } from "./ticket-store.ts";

let counter = 0;

export class FollowStore {
  /** The reports the human opened (a sub-task's id): kept while the ticket is open. */
  private opened = new Set<string>();
  private t: TicketStore;
  private now: () => number;

  constructor(ticket: TicketStore, now: () => number) { this.t = ticket; this.now = now; }

  reportOpen(id: string): boolean { return this.opened.has(id); }
  /** « Compte rendu » on a card of « Suivi »: the report is open when « Développement » is shown. */
  openReport(id: string): void { this.opened.add(id); this.t.changed(); }
  toggleReport(id: string): void { if (!this.opened.delete(id)) this.opened.add(id); this.t.changed(); }

  /** « Approuver » names the version on its button: it goes with that version, and the host's refusal (the version changed) is said while the screen reads again. */
  approve(file: "spec" | "split", shown: number, held?: string): Promise<boolean> {
    const what = WORDS.ticket.options[file]!;
    return this.t.runGesture("approve", (fresh: IssueDetail, at) => {
      const offered = fresh.mission?.gestures?.approve?.[file];
      if (offered !== shown) return "changed";
      return {
        action: file === "spec" ? "spec.validate" : "plan.launch", payload: { host: at.host, issueKey: at.key, revision: shown },
        happened: (d) => d.mission?.gestures?.approve?.[file] !== shown, done: WORDS.follow.approve.done(`${what} v${shown}`),
      };
    }, WORDS.follow.approve.stale, held);
  }

  /** The answer to the open question (the Pilot's, with its revision) or to an executor's request, if the host still offers it and the question is still open. */
  answer(question: HeadQuestion, text: string): Promise<boolean> {
    if (text.trim() === "") return Promise.resolve(false);
    return this.t.runGesture("answer", (fresh, at) => {
      const m = fresh.mission;
      if (m?.gestures?.answer !== true) return "changed";
      const base = { host: at.host, issueKey: at.key };
      if (question.kind === "question") {
        const q = m.questions.find((x) => x.id === question.id);
        if (q === undefined || q.answer !== undefined || q.revision !== question.revision) return "changed";
        return { action: "questions.reply", payload: { ...base, questionId: q.id, text, revision: q.revision, quick: true }, happened: (d) => d.mission?.questions.find((x) => x.id === q.id)?.answer !== undefined, done: WORDS.follow.answerDone,
          certain: (d) => d.mission === undefined ? d : { ...d, mission: { ...d.mission, questions: d.mission.questions.map((x) => x.id === q.id ? { ...x, answer: text } : x) } } };
      }
      const r = (m.development?.requests ?? []).find((x) => x.id === question.id);
      if (r === undefined || r.answer !== undefined) return "changed";
      return { action: "requests.answer", payload: { ...base, requestId: r.id, text, quick: true }, happened: (d) => (d.mission?.development?.requests ?? []).find((x) => x.id === r.id)?.answer !== undefined, done: WORDS.follow.answerDone,
        certain: (d) => d.mission?.development === undefined ? d : { ...d, mission: { ...d.mission, development: { ...d.mission.development, requests: d.mission.development.requests.map((x) => x.id === r.id ? { ...x, answer: text } : x) } } } };
    }, WORDS.follow.answerStale);
  }

  retry(): Promise<boolean> {
    return this.t.runGesture("retry", (fresh, at) => fresh.mission?.gestures?.retry === true
      ? { action: "tickets.retry", payload: { host: at.host, issueKey: at.key }, happened: (d) => d.mission?.gestures?.retry !== true, done: WORDS.follow.retryDone } : "changed");
  }

  /** « Donner le départ »: the host's `ticket.launch`, offered once the spec and the plan are approved. */
  start(held?: string): Promise<boolean> {
    return this.t.runGesture("start", (fresh, at) => fresh.mission?.gestures?.launch === true
      ? { action: "plan.start", payload: { host: at.host, issueKey: at.key }, happened: (d) => d.mission?.gestures?.launch !== true, done: WORDS.follow.startDone } : "changed", undefined, held);
  }

  /** A free text for the agent's next mission: nothing stops. Sent once (the id is made for this send); empty is not sent. */
  comment(text: string): Promise<boolean> {
    const typed = text.trim();
    if (typed === "") { this.t.notice(WORDS.follow.comment.empty, "info"); return Promise.resolve(false); }
    const gesture = `c${this.now().toString(36)}${(counter++).toString(36)}`;
    return this.t.runGesture("comment", (fresh, at) => fresh.mission?.gestures?.comment === true
      ? { action: "tickets.comment", payload: { host: at.host, issueKey: at.key, text: typed, gesture, quick: true },
        happened: (d) => (d.mission?.comments ?? []).some((c) => c.text === threadText(typed)), done: WORDS.follow.comment.sent,
        certain: (d) => d.mission === undefined ? d : { ...d, mission: { ...d.mission, comments: [...(d.mission.comments ?? []), { id: gesture, author: "human", at: new Date(this.now()).toISOString(), text: threadText(typed) }] } } } : "changed");
  }
}
