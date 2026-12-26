// The code of the sample tickets, as `code.fetch` and `code.read` answer it (T-180.3): a few invented unified diffs cut by the real `parsePatch`, so the « Revue » tab of the test console shows files with
// added, removed and context lines. Neutral, invented: no name, no address. T-2's branches are « in the clone »; T-10 has no clone set (the tab says so).
import { parsePatch, type CodeFetchReply, type CodeReadReply, type FileView } from "../../../shared/src/console-engine/code-diff.ts";

type Raw = { path: string; before: string[] | null; after: string[]; at?: number };

/** A diff of one file as git writes it: a new file (before null) or the lines from `at` replaced by `after`'s changes, with two lines of context. */
function patchOf(f: Raw): string {
  if (f.before === null) {
    return [`diff --git a/${f.path} b/${f.path}`, "new file mode 100644", "--- /dev/null", `+++ b/${f.path}`, `@@ -0,0 +1,${f.after.length} @@`, ...f.after.map((l) => `+${l}`)].join("\n") + "\n";
  }
  const at = f.at ?? 1;
  const ctxBefore = f.before.slice(Math.max(0, at - 3), at - 1);
  const removed = f.before.slice(at - 1), added = f.after;
  const start = Math.max(1, at - ctxBefore.length);
  return [`diff --git a/${f.path} b/${f.path}`, `--- a/${f.path}`, `+++ b/${f.path}`, `@@ -${start},${ctxBefore.length + removed.length} +${start},${ctxBefore.length + added.length} @@`,
    ...ctxBefore.map((l) => ` ${l}`), ...removed.map((l) => `-${l}`), ...added.map((l) => `+${l}`)].join("\n") + "\n";
}

const COLUMNS = [
  "export type Column = { label: string; read(o: Order): string };", "", "export const COLUMNS: Column[] = [", "  { label: \"Reference\", read: (o) => o.ref },", "  { label: \"Customer\", read: (o) => o.customer },",
  "  { label: \"Total\", read: (o) => o.total.toFixed(2) },", "  { label: \"Date\", read: (o) => o.placedAt.slice(0, 10) },", "];",
];
const WRITE_BEFORE = ["export function toCsv(orders: Order[]): string {", "  return orders.map((o) => Object.values(o).join(\",\")).join(\"\\n\");", "}"];
const WRITE_AFTER = [
  "  const head = COLUMNS.map((c) => c.label).join(\";\");", "  const rows = orders.map((o) => COLUMNS.map((c) => cell(c.read(o))).join(\";\"));", "  return [head, ...rows].join(\"\\r\\n\");", "}", "",
  "function cell(value: string): string {", "  const text = value.replaceAll('\"', '\"\"');", "  return /[;\"\\n]/.test(text) ? `\"${text}\"` : text;", "}",
];
const BUTTON = ["export function exportButton(can: boolean) {", "  if (!can) return null;", "  return { label: \"Export\", href: \"/orders.csv\" };", "}"];
const RIGHT_BEFORE = ["export function canExport(user: User): boolean {", "  return true;", "}"];
const RIGHT_AFTER = ["export function canExport(user: User): boolean {", "  return user.roles.includes(\"exporter\");", "}"];
const TEST = ["test(\"a value with a separator is quoted\", () => {", "  assert.equal(toCsv([order(\"a;b\")]).split(\"\\r\\n\")[1], '\"a;b\"');", "});"];
const DOC = ["# Exporting orders", "", "The list page offers the orders as a file, one line per order.", "A value that holds a semicolon is put between quotes."];

const RAW: Record<string, Raw[]> = {
  "T-2.1": [
    { path: "boutique-api/src/exports/csv.ts", before: WRITE_BEFORE, after: WRITE_AFTER, at: 2 },
    { path: "boutique-api/src/exports/columns.ts", before: null, after: COLUMNS },
    { path: "boutique-api/tests/exports/csv.test.ts", before: null, after: TEST },
  ],
  "T-2.2": [
    { path: "boutique-web/src/list/button.ts", before: null, after: BUTTON },
    { path: "boutique-api/src/auth/can-export.ts", before: RIGHT_BEFORE, after: RIGHT_AFTER, at: 2 },
    { path: "docs/exporting.md", before: null, after: DOC },
  ],
};
const PARSED = Object.fromEntries(Object.entries(RAW).map(([id, files]) => [id, files.map((f) => ({ path: f.path, parsed: parsePatch(patchOf(f))[0]! }))]));

/** The files of the sample sub-tasks, by sub-task: what the tour's steps name. */
export const SAMPLE_FILES = Object.fromEntries(Object.entries(RAW).map(([id, files]) => [id, files.map((f) => f.path)]));
const TOUR_COMMIT = "4af1c2e9d0b3a7c5e8f61a2b3c4d5e6f70819a2b";
const LIMITS = { files: 60, lines: 6_000, fileLines: 2_000, lineChars: 2_000 };

export function sampleFetch(key: string, repository: string): CodeFetchReply {
  if (key !== "T-2") return { state: "no-clone", why: "not-set", repository };
  return { state: "fetched", repository, fetchError: null, branches: [{ subtask: "T-2.1", branch: "agent/T-2.1", present: true }, { subtask: "T-2.2", branch: "agent/T-2.2", present: true }], tourCommit: TOUR_COMMIT, atTour: true };
}

export function sampleRead(key: string, repository: string, subtask: string, only: readonly string[] | undefined): CodeReadReply {
  if (key !== "T-2") return { state: "no-clone", why: "not-set", repository };
  const files = PARSED[subtask];
  if (files === undefined) return { state: "not-fetched", repository, subtask, missing: "branch" };
  const views: FileView[] = files.filter((f) => only === undefined || only.includes(f.path)).map(({ path, parsed }) => ({
    path, oldPath: null, status: parsed.status, added: parsed.lines.filter((l) => l.kind === "add").length, removed: parsed.lines.filter((l) => l.kind === "del").length, state: "shown", lines: parsed.lines,
  }));
  return {
    state: "read", repository, subtask, branch: `agent/${subtask}`, below: subtask === "T-2.1" ? "origin/main" : "agent/T-2.1", atTour: true, tourCommit: TOUR_COMMIT, files: views,
    totals: { files: views.length, added: views.reduce((n, f) => n + (f.added ?? 0), 0), removed: views.reduce((n, f) => n + (f.removed ?? 0), 0) }, hit: [], limits: LIMITS,
  };
}
