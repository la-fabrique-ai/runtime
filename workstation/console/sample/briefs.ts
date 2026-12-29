// The briefs of the test console (T-196): a briefs folder of this machine with a new brief, a folder, a modified one that tickets cite, a brief the host holds a newer version of,
// and the briefs the host holds, with what became of them. The numbers and the states come from the sample tickets (data.ts) through the real engine's pure functions; nothing is read.
import { summaryOf } from "../../../shared/src/console-engine/brief-summary.ts";
import type { BriefFileChange, BriefsLocal, DepositedBrief, Results } from "../engine/contract.ts";
import { issueOf } from "../engine/from-runtime.ts";
import { HOST, LINES } from "./data.ts";

const DAY = 86_400_000;
const NOW = Date.parse("2026-01-02T12:00:00Z");

const ticket = (key: string) => {
  const line = LINES.find((l) => l.id === key)!;
  const i = issueOf(line);
  return { key, title: i.title, status: line.status, ticketStage: i.ticketStage, ticketState: i.ticketState, waits: i.waits, problems: i.problems?.length ?? 0, phase: line.status };
};
const refs = (...keys: string[]) => keys.map((k) => { const t = ticket(k); return { key: t.key, title: t.title, status: t.status }; });

const deposited = (name: string, kind: "file" | "folder", files: number, title: string, version: number, modified: number | undefined, keys: string[], more: Pick<DepositedBrief, "request" | "citedBy"> = {}, set = "notes"): DepositedBrief => ({
  key: `${set}/${name}`, set, name, kind, files, title, version, ...(modified === undefined ? {} : { modified }), tickets: refs(...keys), summary: summaryOf(keys.map(ticket)), ...more,
});
const by = (...names: string[]) => ({ citedBy: { count: names.length, by: names.map((n) => `notes/${n}`) } });

export const DEPOSITED: DepositedBrief[] = [
  // T-215.2: one brief to show each tab of the list. « À traiter »: invoices.md and legacy.md (no ticket, nobody cites them; a request that ended changes nothing), and the briefs a ticket of
  // which waits. « En cours »: search.md and alerts.md (a request queued, a request running). « Références »: ideas.md and glossary.md (cited by other briefs of the set). A brief that
  // is cited and carries tickets (checkout.md) follows its tickets.
  deposited("checkout.md", "file", 1, "Checkout in two steps", 4, NOW - 1 * DAY, ["T-5", "T-6"], by("payments.md")),
  deposited("exports", "folder", 5, "Export a report as a file", 2, NOW - 3 * DAY, ["T-10", "T-41", "T-42"]),
  deposited("catalogue", "folder", 5, "Catalogue sorting and filters", 3, NOW - 9 * DAY, ["T-11"]),
  deposited("payments.md", "file", 1, "Card payments", 1, NOW - 14 * DAY, ["T-7"]),
  deposited("ideas.md", "file", 1, "Ideas for later", 1, NOW - 20 * DAY, [], by("checkout.md", "payments.md", "exports")),
  deposited("glossary.md", "file", 1, "Words of the shop", 1, NOW - 12 * DAY, [], by("checkout.md", "payments.md")),
  // T-214: one brief per state of the request « Créer les tickets » (the state is in briefs-page.ts): queued, running, done without ticket, tickets made, and a host too old.
  deposited("search.md", "file", 1, "Search inside an order", 1, NOW - 1 * DAY, [], { request: { state: "queued", rank: 2 } }),
  deposited("alerts.md", "file", 1, "Alerts when a payment fails", 1, NOW - 2 * DAY, [], { request: { state: "running" } }),
  deposited("invoices.md", "file", 1, "Invoices as a file", 1, NOW - 4 * DAY, []),
  deposited("refunds.md", "file", 1, "Refund a payment", 1, NOW - 5 * DAY, ["T-41", "T-42"]),
  deposited("legacy.md", "file", 1, "Old notes of the first version", 1, NOW - 30 * DAY, []),
];

export const LOCAL: BriefsLocal = {
  host: HOST, status: "ok", folder: "briefs", set: "notes", current: 8,
  entries: [
    { name: "pricing.md", kind: "file", files: 1, title: "Pricing page", state: "new", seen: null, host: null },
    { name: "onboarding", kind: "folder", files: 4, title: "Onboarding of a new account", state: "new", seen: null, host: null },
    { name: "exports", kind: "folder", files: 5, title: "Export a report as a file", state: "modified", seen: 2, host: 2, retains: refs("T-10") },
    { name: "checkout.md", kind: "file", files: 1, title: "Checkout in two steps", state: "behind", why: "host-newer", seen: 3, host: 4 },
  ],
};

export const DIFF: Results["briefs.diff"] = {
  host: HOST, set: "notes", brief: "exports", more: 0,
  files: [{
    path: "exports/brief.md", side: "both", kind: "text", added: 2, removed: 1,
    hunks: [{ oldStart: 3, newStart: 3, lines: [
      { op: " ", text: "The person chooses the columns." },
      { op: "-", text: "The file is a CSV." },
      { op: "+", text: "The file is a CSV or a spreadsheet." },
      { op: "+", text: "The dates keep the person's own format." },
      { op: " ", text: "The name says what the file holds." },
    ] }],
  } satisfies BriefFileChange],
};
