import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { openMarkdownBase } from "../cli/lib/tickets/markdown-base.ts";

const source = { origin: "https://studio.example", id: "12345678-abcd-4123-8123-123456789abc", key: "DEMO-3", backlog: "DEMO" };
const draft = { title: "Une tâche", description: "Première ligne.\n\nSuite.\n", priority: 1 as const, repositories: [{ name: "demo", base: "trunk" }] };

test("parallel processes and normal creations share one allocation; losing a reply preserves the ticket", async t => {
  const dir = mkdtempSync(join(tmpdir(), "studio-race-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const code = `import { openMarkdownBase } from "./cli/lib/tickets/markdown-base.ts";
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
  assert.ok(raw.includes("studio-id: " + source.id) && raw.includes("studio-key: DEMO-3") && raw.includes("studio-origin: " + source.origin));
  await db.setTicketStatus({ id, status: "dev" });
  writeFileSync(path, readFileSync(path, "utf8").replace(draft.title, "Locally edited"));
  assert.equal(db.importStudioTicket({ ...source, key: "DEMO-88" }, draft), id);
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
