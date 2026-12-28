// The helpers every row of the Hosts page is made with.
import type { HostGesture, HostRow, HostTone } from "./types.ts";

export type RowFacts = Partial<Pick<HostRow, "mono" | "tone" | "mark" | "dot" | "detail" | "detailTone" | "command" | "gestures" | "old">>;

export const row = (id: string, label: string, value: string, facts: RowFacts = {}): HostRow => ({
  id, label, value, mono: false, tone: "normal", mark: null, dot: null, detail: null, detailTone: "quiet", command: null, gestures: [], old: false, ...facts,
});

/** A row being read: grey shapes in its place. */
export const readingRow = (id: string, label: string): HostRow => ({ ...row(id, label, ""), reading: true });

export const mark = (text: string, tone: HostTone): { text: string; tone: HostTone } => ({ text, tone });
export const terminal = (id: Extract<HostGesture, { kind: "terminal" }>["id"], label: string, argv: string[] | undefined): HostGesture[] => (argv === undefined ? [] : [{ kind: "terminal", id, label, argv }]);
