// What the « QA » tab keeps on this machine: the boxes ticked by the human (by ticket, for the dossier they were ticked on: a new dossier starts empty) and which
// pull-request texts are unfolded. The boxes are the human's own notes: they leave this machine nowhere, are no proof of a review and no gesture depends on them.
// No Herdr here: what is kept goes out through `keep`, which the module writes in its own shared key.
import type { BriefPageFileRead, MockupRef } from "../../engine/contract.ts";
import type { QaReads } from "../ticket/qa-checks.ts";
import type { MockupShown } from "../ticket/qa-viewer.ts";
import type { Reader } from "./shell-store.ts";

export type QaKept = Record<string, { dossier: string; done: number[] }>;
export type KeepQa = (kept: QaKept) => void;

const MAX_TICKETS = 200;
const MAX_TESTS = 100;
const MAX_MOCKUPS = 24;

const read = (value: unknown): QaKept => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const out: QaKept = {};
  for (const [k, v] of Object.entries(value)) {
    const e = v as { dossier?: unknown; done?: unknown } | null;
    if (k.length > 120 || typeof e !== "object" || e === null || typeof e.dossier !== "string" || e.dossier.length > 120 || !Array.isArray(e.done)) continue;
    out[k] = { dossier: e.dossier, done: e.done.filter((n): n is number => Number.isSafeInteger(n) && n >= 0 && n < MAX_TESTS) };
  }
  return out;
};

// The ticket is kept as `<host>/<key>` (the key has no slash).
const hostOf = (ticket: string): string => ticket.slice(0, Math.max(0, ticket.lastIndexOf("/")));
const mockupKey = (host: string, ref: MockupRef): string => `${host}\u0000${ref.set}/${ref.path}`;

export class QaStore implements QaReads {
  private kept: QaKept;
  private opened = new Set<string>();
  private keep: KeepQa;
  private changed: () => void;
  private reader: Reader | null;
  /** The mock-ups read (T-233.2), by host and brief file: the image of the cache, in memory only. A read that failed is not kept, so the next opening asks again. */
  private mockups = new Map<string, MockupShown>();
  private loading = new Set<string>();

  constructor(kept: unknown, keep: KeepQa, changed: () => void, reader: Reader | null = null) { this.kept = read(kept); this.keep = keep; this.changed = changed; this.reader = reader; }

  checked(ticket: string, dossier: string): ReadonlySet<number> {
    const e = this.kept[ticket];
    return e !== undefined && e.dossier === dossier ? new Set(e.done) : new Set();
  }

  /** Tick or untick one test of the dossier shown. Another dossier than the one kept replaces it (the old boxes are gone). */
  toggle(ticket: string, dossier: string, index: number): void {
    const now = new Set(this.checked(ticket, dossier));
    if (!now.delete(index)) now.add(index);
    delete this.kept[ticket]; // re-inserted last: the oldest tickets are the ones dropped past the bound
    this.kept[ticket] = { dossier, done: [...now].sort((a, b) => a - b) };
    for (const old of Object.keys(this.kept).slice(0, Math.max(0, Object.keys(this.kept).length - MAX_TICKETS))) delete this.kept[old];
    this.keep(this.kept);
    this.changed();
  }

  /** The capture open in large (T-233.1): one at a time, in memory only. Opening another one is the same gesture as stepping; closing changes nothing of the ticket. */
  private viewed: { ticket: string; id: string } | null = null;
  viewing(ticket: string): string | null { return this.viewed !== null && this.viewed.ticket === ticket ? this.viewed.id : null; }
  openCapture(ticket: string, id: string, mockup?: MockupRef): void {
    this.viewed = { ticket, id };
    // The mock-up is read here, on the gesture, never while the screen is drawn: with the action that already reads a brief file (`briefs.pageFile`), and nothing else.
    if (mockup !== undefined) void this.loadMockup(hostOf(ticket), mockup);
    this.changed();
  }
  mockup(ticket: string, ref: MockupRef): MockupShown | null { return this.mockups.get(mockupKey(hostOf(ticket), ref)) ?? null; }
  private async loadMockup(host: string, ref: MockupRef): Promise<void> {
    const key = mockupKey(host, ref);
    if (this.reader === null || this.mockups.has(key) || this.loading.has(key)) return;
    this.loading.add(key);
    try {
      const reply = await this.reader("briefs.pageFile", { host, set: ref.set, entry: ref.entry, path: ref.path });
      const file = "data" in reply ? (reply.data as BriefPageFileRead) : null;
      if (file !== null && file.kind === "image" && file.image !== null) {
        this.mockups.set(key, { image: file.image, width: file.width, height: file.height });
        for (const old of [...this.mockups.keys()].slice(0, Math.max(0, this.mockups.size - MAX_MOCKUPS))) this.mockups.delete(old);
      }
    } catch { /* the capture stays alone */ } finally { this.loading.delete(key); }
    this.changed();
  }
  closeCapture(): void { if (this.viewed === null) return; this.viewed = null; this.changed(); }

  prOpen(id: string): boolean { return this.opened.has(id); }
  togglePr(id: string): void { if (!this.opened.delete(id)) this.opened.add(id); this.changed(); }
}
