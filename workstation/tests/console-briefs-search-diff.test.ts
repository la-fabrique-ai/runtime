// T-196, rule 7: the search of the page « Briefs » (order and counts by tab, the text typed taken as plain text) and the engine's difference by lines.
import assert from "node:assert/strict";
import { test } from "node:test";
import { summaryOf } from "../../shared/src/console-engine/brief-summary.ts";
import type { DepositedBrief } from "../console/engine/contract.ts";
import { searchBriefs } from "../console/engine/briefs-search.ts";
import { diffLines, LINE_LIMIT } from "../console/engine/line-diff.ts";

const brief = (name: string, title: string, tickets: { key: string; title: string; status: string; state?: string }[]): DepositedBrief => ({
  key: `notes/${name}`, set: "notes", name, kind: "file", files: 1, title, version: 1, tickets: tickets.map(({ key, title: x, status }) => ({ key, title: x, status })),
  summary: summaryOf(tickets.map((x) => ({ key: x.key, status: x.status, phase: x.status, ...(x.state ? { ticketState: x.state } : {}) }))),
});
const DEPOSITED = [
  brief("checkout.md", "Checkout in two steps", [{ key: "T-5", title: "Pay by card", status: "pr-review", state: "you" }]),
  brief("export.md", "Export a report", [{ key: "T-9", title: "CSV", status: "dev", state: "running" }]),
  brief("old.md", "Catalogue", [{ key: "T-2", title: "Sorting", status: "done" }]),
  brief("idea.md", "Ideas", []),
];
const LOCAL = { host: "h", status: "ok" as const, folder: "f", set: "notes", current: 0, entries: [{ name: "pricing.md", kind: "file" as const, files: 1, title: "Pricing page", state: "new" as const, seen: null, host: null }] };

test("a typed word finds a brief by title, name or ticket, with the counts of each tab over what was found", () => {
  const r = searchBriefs(LOCAL, DEPOSITED, { text: "chekout" });
  assert.deepEqual(r.deposited, ["notes/checkout.md"]);
  assert.deepEqual(searchBriefs(LOCAL, DEPOSITED, { text: "T-9" }).deposited, ["notes/export.md"]);
  assert.deepEqual(searchBriefs(LOCAL, DEPOSITED, { text: "pricing" }).local, ["pricing.md"]);
  const all = searchBriefs(LOCAL, DEPOSITED, { text: "" });
  assert.deepEqual(all.counts, { all: 5, toSend: 1, awaits: 1, running: 1, done: 1, none: 1 });
});

test("the text typed is a plain pattern: operators are letters, a long text is cut", () => {
  assert.deepEqual(searchBriefs(null, DEPOSITED, { text: "!^'|export" }).deposited, searchBriefs(null, DEPOSITED, { text: "export" }).deposited);
  assert.equal(searchBriefs(null, DEPOSITED, { text: "x".repeat(500) }).text.length, 80);
});

test("the difference by lines: hunks with context, and a text over the bound is not compared", () => {
  const d = diffLines("a\nb\nc\nd\n", "a\nB\nc\nd\ne\n");
  assert.ok("hunks" in d);
  assert.deepEqual([d.added, d.removed], [2, 1]);
  assert.deepEqual(diffLines("same", "same"), { hunks: [], added: 0, removed: 0 });
  assert.ok("tooLarge" in diffLines("x\n".repeat(LINE_LIMIT + 1), ""));
});
