// The approval as the button in two parts, wherever the page offers it (« Suivi », « Spec », « Plan »): the plan's « Approuver et donner le départ », the
// spec's « Approuver la spec », and the menu at its right (T-216). One place for the labels and the entries, so the three places draw the same button. The
// main part is as wide as the longest label it can carry on any step, so the button does not change width from the spec to the plan.
import type { FocusHandle } from "gpui-kit";
import { div } from "gpui-kit";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { splitButton } from "./split-button.ts";

/** What the page knows of the menu (drawn) and what a click or a key does (the handlers); the ticket page makes one. */
export type ChainBinding = {
  open: boolean; index: number; focus: FocusHandle | null;
  /** What is done and what is left after a chain stopped on its second gesture; null when nothing is left. */
  line: string | null;
  onMain(file: "spec" | "split", revision: number): void;
  onArrow(): void;
  onChoose(file: "spec" | "split", revision: number, id: string): void;
  onClose(): void;
  onKey(file: "spec" | "split", revision: number, keystroke: string): void;
};

const LABELS = [WORDS.chain.plan, WORDS.chain.spec, WORDS.chain.start];

export function approveSplit(id: string, file: "spec" | "split", revision: number, busy: string | null, chain: ChainBinding) {
  const entries = file === "split" ? [{ id: "only", label: WORDS.chain.only }] : [{ id: "auto", label: WORDS.chain.auto }];
  return splitButton(id, {
    label: file === "split" ? WORDS.chain.plan : WORDS.chain.spec, labels: LABELS, more: WORDS.chain.more, entries,
    open: chain.open, index: chain.index, busy: busy !== null, focus: chain.focus,
  }, { onMain: () => chain.onMain(file, revision), onArrow: () => chain.onArrow(), onChoose: (entry) => chain.onChoose(file, revision, entry), onClose: () => chain.onClose(), onKey: (k) => chain.onKey(file, revision, k) });
}

/** The line of what is done and what is left, under the text of the page, or nothing. */
export const chainLine = (chain: ChainBinding) => (chain.line === null ? [] : [div().text_size(13).text_color(COLORS.warning).child(chain.line)]);
