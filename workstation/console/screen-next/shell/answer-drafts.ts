// What is typed as the answer to each open question: one draft per question (kind and id), for « Suivi »'s head and the « Questions » tab alike, so a question
// never has two fields. A proposal clicked fills the field and sends nothing; only « Envoyer » sends, and only the field of the question sent is emptied.
// The tab keeps the order its questions were first shown in, so an answer going down never moves the field being typed in. No Herdr here: the field is any
// object with a value.
import { keepOrder } from "../state/stable-order.ts";
import { plain } from "../ticket/document.ts";
import type { HeadQuestion } from "../ticket/head-block.ts";

export type DraftField = { value(): string; set_value(text: string): void };
type Asked = Pick<HeadQuestion, "kind" | "id">;
const keyOf = (q: Asked): string => `${q.kind}\u0000${q.id}`;

export class AnswerDrafts<F extends DraftField> {
  private fields = new Map<string, F>();
  private shown: string[] = [];
  private forTicket: string | null = null;
  /** The option picked on the tab, by question: a proposal's index or "other". Plain data, set by a click, never by a drawing. */
  private picks = new Map<string, number | "other">();
  private foldOpen = false;
  private make: () => F;
  private answer: (question: HeadQuestion, text: string) => Promise<boolean>;

  constructor(make: () => F, answer: (question: HeadQuestion, text: string) => Promise<boolean>) { this.make = make; this.answer = answer; }

  /** The field of a question, or nothing when `ensure` has not made it yet. It never creates one: drawing calls it, and Herdr App refuses a state created while drawing. */
  field(q: Asked): F | undefined { return this.fields.get(keyOf(q)); }

  /** Makes the fields the questions lack, and only those. Called from an event handler (a reading arriving, a timer's beat), never from a drawing. */
  ensure(questions: readonly Asked[]): void {
    for (const q of questions) { const key = keyOf(q); if (!this.fields.has(key)) this.fields.set(key, this.make()); }
  }

  /** What a handler calls when the open ticket or its questions may have changed: another ticket (or none) empties the drafts first, then the fields the questions lack are made, so the next drawing finds them. */
  prepare(ticketKey: string | null, questions: readonly Asked[]): void {
    if (ticketKey !== this.forTicket) { this.forTicket = ticketKey; this.clear(); }
    this.ensure(questions);
  }

  /** A proposal: the text goes into the field, nothing is sent. */
  choose(q: Asked, text: string): void { this.field(q)?.set_value(text); }

  /** What the tab shows as picked: the recommended answer (the first proposal) until the human picks, « Autre réponse » when the question has no proposal. */
  picked(q: Pick<HeadQuestion, "kind" | "id" | "choices">): number | "other" {
    const p = this.picks.get(keyOf(q));
    return p !== undefined && (p === "other" || p < q.choices.length) ? p : q.choices.length > 0 ? 0 : "other";
  }
  pick(q: Asked, which: number | "other"): void { this.picks.set(keyOf(q), which); }
  /** « Répondre » on the tab: the picked proposal goes as the tab shows it (its plain words: what is read is what is sent); « Autre réponse » goes as the field says. The same gesture and guards as `send`; the field is kept when a proposal went. */
  sendPicked(q: HeadQuestion): Promise<boolean> {
    const p = this.picked(q);
    return p === "other" ? this.send(q) : this.answer(q, plain(q.choices[p]!));
  }
  /** The answered questions, folded until asked. */
  answeredOpen(): boolean { return this.foldOpen; }
  toggleAnswered(): void { this.foldOpen = !this.foldOpen; }

  /** « Envoyer »: the store's own gesture, with its guards; the field is emptied only when the answer went. */
  send(q: HeadQuestion): Promise<boolean> {
    const f = this.field(q);
    if (f === undefined) return Promise.resolve(false);
    return this.answer(q, f.value()).then((done) => { if (done) f.set_value(""); return done; });
  }

  /** The questions in the order they were first shown; one that left is dropped, a new one comes last. */
  order<Q extends Asked>(questions: readonly Q[]): Q[] {
    this.shown = keepOrder(this.shown, questions.map(keyOf));
    const by = new Map(questions.map((q) => [keyOf(q), q]));
    return this.shown.map((key) => by.get(key)!);
  }

  /** Another ticket opened (or none): nothing typed for one is kept for another. */
  clear(): void { for (const f of this.fields.values()) f.set_value(""); this.fields.clear(); this.shown = []; this.picks.clear(); this.foldOpen = false; }
}
