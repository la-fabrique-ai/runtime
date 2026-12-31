import type { MockupRef } from "../../engine/contract.ts";
import type { MockupShown } from "./qa-viewer.ts";
// The boxes the human ticks on « À essayer par vous »: for the human alone, kept on this machine, by ticket and by dossier. They go nowhere else (no verb of the
// protocol carries them), decide no gesture and are no proof of a review. A new dossier (another commit, or other tests) is another key: its boxes start empty.
export type TestLine = { run: string; expect: string };

/** FNV-1a over the text of the tests: a changed test is a new dossier even when the host names the same commit. */
function fingerprint(tests: TestLine[]): string {
  let h = 0x811c9dc5;
  for (const ch of JSON.stringify(tests.map((t) => [t.run, t.expect]))) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16);
}

/** What names a dossier for its boxes: the commit it was written at (the tests', else the walkthrough's), and what the tests say. Null: no tests, no boxes. */
export function dossierKey(commit: string | null, tests: TestLine[] | null): string | null {
  return tests === null || tests.length === 0 ? null : `${commit ?? "-"}:${fingerprint(tests)}`;
}

/** What the page reads of the boxes. */
export type QaReads = { checked(ticket: string, dossier: string): ReadonlySet<number>; prOpen(id: string): boolean; /** The capture open in large for this ticket (T-233.1), or null. */ viewing(ticket: string): string | null; /** The mock-up of a capture, once read (T-233.2): null while it is read or when the host gives none. */ mockup(ticket: string, ref: MockupRef): MockupShown | null };
export const NO_QA_READS: QaReads = { checked: () => new Set(), prOpen: () => false, viewing: () => null, mockup: () => null };
