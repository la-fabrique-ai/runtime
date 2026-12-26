// La forme des fichiers à en-tête de la base Markdown (spec 2026-12-25-studio-exchange-format-design.md, D3),
// règle 2 : un format de fichier que d'autres programmes et des personnes lisent. L'ancienne forme se lit
// toujours ; tout ce qui s'écrit sort dans l'enveloppe ; rien n'est réécrit qui n'a pas changé.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { formatDocument, parseDocument } from "../src/tickets/header.ts";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import { ConnectorError } from "../../../shared/src/ticket/model.ts";

const OLD_TICKET = "id: T-1\ntitle: Old\nstatus: todo\npriority: 2\nnotes: by hand\nrepositories: api:main\n\nThe description.\n\n---\nwith a rule\n";
const OLD_SUBTASK = "id: T-1.1\nrepository: api\nposition: 1\nrank: 1\nstatus: ready\nkind: implementation\nfixes:\nreason:\nbranch:\npr:\ntitle: The API\n\nDo it.\n";

function oldBase(): string {
  const base = mkdtempSync(join(tmpdir(), "tickets-form-"));
  mkdirSync(join(base, "T-1", "subtasks"), { recursive: true });
  writeFileSync(join(base, "T-1", "ticket.md"), OLD_TICKET);
  writeFileSync(join(base, "T-1", "subtasks", "1.md"), OLD_SUBTASK);
  return base;
}

test("an old file keeps its bytes until it is written; then it is an envelope with the same lines and body", async () => {
  const base = oldBase();
  const c = openMarkdownBase(base);
  const before = await c.getTicket({ id: "T-1" });
  assert.equal(before.description, "The description.\n\n---\nwith a rule\n");
  await c.listSubtasks({ ticket: "T-1" });
  assert.equal(readFileSync(join(base, "T-1", "ticket.md"), "utf8"), OLD_TICKET, "reading rewrites nothing");

  await c.setTicketStatus({ id: "T-1", status: "dev" });
  assert.equal(readFileSync(join(base, "T-1", "ticket.md"), "utf8"),
    "---\nid: T-1\ntitle: Old\nstatus: dev\npriority: 2\nnotes: by hand\nrepositories: api:main\n---\nThe description.\n\n---\nwith a rule\n");
  assert.equal(readFileSync(join(base, "T-1", "subtasks", "1.md"), "utf8"), OLD_SUBTASK, "a file nobody wrote keeps its form");
  const { status, updatedAt: _a, ...rest } = await c.getTicket({ id: "T-1" });
  const { status: _s, updatedAt: _b, ...old } = before;
  assert.equal(status, "dev");
  assert.deepEqual(rest, old);
});

test("every record the base creates is an envelope", async () => {
  const base = oldBase();
  const c = openMarkdownBase(base);
  const t = await c.createTicket({ title: "New", description: "d\n", repositories: [{ name: "api", base: "main" }] });
  const s = await c.createSubtask({ ticket: t.id, repository: "api", position: 1, rank: 1, kind: "implementation", title: "A", text: "x\n" });
  const r = await c.openRequest({ ticket: t.id, subtask: s.id, text: "Which?" });
  await c.answerRequest({ ticket: t.id, id: r.id, text: "This." });
  await c.addComment({ ticket: t.id, author: "pilot", kind: "note", text: "n" });
  await c.openRun({ ticket: t.id, subtask: s.id, executor: "agent-executor-1", kind: "dev" });
  await c.setPreparation({ ticket: t.id, phase: "interview" });
  await c.addRevision({ ticket: t.id, file: "spec", note: "n", text: "# Spec\n" });
  const files = ["ticket.md", "subtasks/1.md", "requests/1.md", "requests/1.answered.md", "comments/000001.md", "runs/1.md", "preparation.md", "revisions/spec-1.md"];
  for (const f of files) assert.ok(readFileSync(join(base, t.id, f), "utf8").startsWith("---\n"), f);
  // La réponse reste le texte brut, sans en-tête.
  assert.equal(readFileSync(join(base, t.id, "requests/1.answer.md"), "utf8"), "This.");
  assert.deepEqual(readdirSync(join(base, t.id, "requests")).sort(), ["1.answer.md", "1.answered.md", "1.md"]);
});

test("in a ticket file a key stays lower-case letters and dashes, under both forms", () => {
  assert.throws(() => parseDocument("---\nDate de constat: 2026-11-12\n---\n"), ConnectorError);
  assert.throws(() => parseDocument("---\nid: T-1\n"), ConnectorError, "an envelope without its closing line is refused, not read as the old form");
  assert.deepEqual(parseDocument("---\nid: T-1\nstudio-future-thing: x\n---\nBody"), { fields: { id: "T-1", "studio-future-thing": "x" }, body: "Body" });
  assert.equal(formatDocument({ id: "T-1", branch: "" }, "Body"), "---\nid: T-1\nbranch: \n---\nBody");
});
