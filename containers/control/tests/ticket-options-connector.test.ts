// Les options d'un ticket et l'approbation d'une version dans le connecteur (T-133) : ce que la base Markdown garde,
// ce que l'adaptateur protocole rend, ce qu'un adaptateur qui ne connaît pas l'opération donne (règle 2), et le compte
// rendu de relecture, qui dit en clair ce qu'une option laisse passer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execAdapter, serveLine } from "../src/tickets/adapter-protocol.ts";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import { AUTO_APPROVER, approvalLine } from "../../../shared/src/ticket/approval.ts";
import { assembleReview } from "../../../shared/src/ticket/review.ts";
import { fakeContext } from "../../../tests/lib/fake-context.ts";

const open = async () => {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-options-base-")));
  await tickets.createTicket({ title: "t", description: "d", repositories: [{ name: "web", base: "main" }] });
  return tickets;
};
const OPTIONS = { launch: { by: "alice", at: "2026-12-23T08:00:00.000Z" } };

test("the options of a ticket are kept whole, replaced whole, and read back through the adapter protocol", async () => {
  const tickets = await open();
  assert.equal((await tickets.getTicket({ id: "T-1" })).options, undefined);
  assert.deepEqual((await tickets.setTicketOptions!({ id: "T-1", options: OPTIONS })).options, OPTIONS);
  const ctx = fakeContext();
  ctx.exec = async (_argv, o) => ({ code: 0, stdout: `${await serveLine(tickets, o!.input!.trim())}\n`, stderr: "" });
  const client = execAdapter(ctx, { argv: ["adapter"] });
  assert.deepEqual((await client.getTicket({ id: "T-1" })).options, OPTIONS);
  assert.equal((await client.setTicketOptions!({ id: "T-1", options: {} })).options, undefined);
  await assert.rejects(client.setTicketOptions!({ id: "T-1", options: { teleport: { by: "x", at: "2026-12-23T08:00:00.000Z" } } as never }), /unknown option/);
});

test("who ticked the option is kept with the approval, and an approval by a gesture keeps no such line", async () => {
  const tickets = await open();
  await tickets.addRevision({ ticket: "T-1", file: "spec", text: "s", note: "n" });
  await tickets.addRevision({ ticket: "T-1", file: "spec", text: "s2", note: "n" });
  const auto = await tickets.approveRevision({ ticket: "T-1", file: "spec", revision: 1, by: AUTO_APPROVER, optionBy: "alice" });
  assert.deepEqual([auto.approvedBy, auto.optionBy], [AUTO_APPROVER, "alice"]);
  const hand = await tickets.approveRevision({ ticket: "T-1", file: "spec", revision: 2, by: "bob" });
  assert.deepEqual([hand.approvedBy, hand.optionBy], ["bob", null]);
});

test("an adapter that does not know the options answers unknown op, read as no option", async () => {
  const ctx = fakeContext();
  ctx.exec = async () => ({ code: 0, stdout: '{"ok":false,"error":"unknown op \\"setTicketOptions\\""}\n', stderr: "" });
  assert.equal(await execAdapter(ctx, { argv: ["adapter"] }).setTicketOptions!({ id: "T-1", options: OPTIONS }), undefined);
});

test("the review report says in the attention section that an option let a text of an agent through unread", async () => {
  const tickets = await open();
  const v = await tickets.addRevision({ ticket: "T-1", file: "split", items: [{ repository: "web", title: "t", text: "x", covers: [] }], note: "n" });
  const approved = await tickets.approveRevision({ ticket: "T-1", file: "split", revision: v.revision, by: AUTO_APPROVER, optionBy: "alice" });
  const report = assembleReview({ ticket: "T-1", subtasks: [], comments: [], qa: null, notes: [], approvals: [approvalLine("split", 1, approved)!] });
  const attention = report.split("\n## ")[1]!;
  assert.match(attention, /^Needs your attention/);
  assert.match(attention, /split 1: approved automatically by an option the human ticked.*no person read it.*option ticked by alice/);
});
