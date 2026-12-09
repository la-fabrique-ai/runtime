import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";

const source = { origin: "https://studio.example", id: "12345678-abcd-4123-8123-123456789abc", key: "PLAN-3", backlog: "PLAN" };
const draft = { title: "Une tâche", description: "Première ligne.\n\nSuite.\n", priority: 1 as const, repositories: [{ name: "demo", base: "trunk" }] };

test("parallel processes and normal creations share one allocation; losing a reply preserves the ticket", async t => {
  const dir = mkdtempSync(join(tmpdir(), "studio-race-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const code = `import { openMarkdownBase } from ${JSON.stringify(new URL("../src/tickets/markdown-base.ts", import.meta.url).href)};
    const db = openMarkdownBase(process.argv[1]);
    if (process.argv[2] === "studio") db.importStudioTicket(${JSON.stringify(source)}, ${JSON.stringify(draft)});
    else await db.createTicket(${JSON.stringify(draft)});`;
  await Promise.all(["studio", "studio", "normal", "studio", "normal", "studio"].map(mode =>
    promisify(execFile)(process.execPath, ["--input-type=module", "-e", code, dir, mode])));
  const db = openMarkdownBase(dir);
  const { tickets, problems } = await db.listTickets({});
  assert.equal(tickets.length, 3);
  assert.deepEqual(problems, []);
  const id = db.importStudioTicket(source, draft);
  const path = join(dir, id, "ticket.md");
  const raw = readFileSync(path, "utf8");
  assert.ok(raw.includes("studio-id: " + source.id) && raw.includes("studio-key: PLAN-3") && raw.includes("studio-origin: " + source.origin));
  await db.setTicketStatus({ id, status: "dev" });
  writeFileSync(path, readFileSync(path, "utf8").replace(draft.title, "Locally edited"));
  assert.equal(db.importStudioTicket({ ...source, key: "PLAN-88" }, draft), id);
  assert.equal((await db.getTicket({ id })).title, "Locally edited");
  assert.equal((await db.getTicket({ id })).status, "dev");
});

test("an interrupted publication resumes offline from an independent receipt, and a conflict stays visible", async t => {
  const dir = mkdtempSync(join(tmpdir(), "studio-replay-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = openMarkdownBase(dir);
  const id = db.importStudioTicket(source, draft);
  const path = join(dir, id, "ticket.md");
  writeFileSync(path, readFileSync(path, "utf8").replace(source.id, "another-source"));
  assert.ok(db.recoverStudioImports(source.origin).length);
  rmSync(path);
  assert.deepEqual(openMarkdownBase(dir).recoverStudioImports(source.origin), []);
  assert.equal((await db.getTicket({ id })).description, draft.description);
  assert.ok(readFileSync(path, "utf8").includes(source.id));
  assert.equal((await db.listTickets({})).tickets.length, 1);
});

test("a restored Markdown ticket repairs its missing receipt before another number or detail is needed", async t => {
  const dir = mkdtempSync(join(tmpdir(), "studio-restore-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = openMarkdownBase(dir);
  const first = db.importStudioTicket(source, draft);
  await db.setTicketStatus({ id: first, status: "dev" });
  const path = join(dir, first, "ticket.md");
  const edited = readFileSync(path, "utf8").replace(draft.title, "Locally edited");
  writeFileSync(path, edited);
  rmSync(join(dir, ".studio-imports"), { recursive: true });
  const restored = openMarkdownBase(dir, { prefix: "NEW" });
  assert.equal(restored.importStudioTicket({ ...source, key: "PLAN-88" }, draft), first);
  assert.deepEqual((await restored.listTickets({})).tickets.map(t => t.id), [first]);
  rmSync(path);
  assert.deepEqual(restored.recoverStudioImports(source.origin), []);
  assert.equal(readFileSync(path, "utf8"), edited);
});

test("two restored tickets with the same UUID do not elect a receipt owner", async t => {
  const dir = mkdtempSync(join(tmpdir(), "studio-ambiguous-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = openMarkdownBase(dir);
  const first = db.importStudioTicket(source, draft);
  const other = await db.createTicket(draft);
  const path = join(dir, first, "ticket.md");
  writeFileSync(join(dir, other.id, "ticket.md"), readFileSync(path, "utf8").replace("id: " + first, "id: " + other.id));
  rmSync(join(dir, ".studio-imports"), { recursive: true });
  assert.throws(() => openMarkdownBase(dir).importStudioTicket(source, draft), /same Studio identity/);
  assert.equal((await db.listTickets({})).tickets.length, 2);
});
