import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
// Ce qui ne tient qu'à la base Markdown : le format de ses fichiers, sa
// numérotation, ses chemins, ses tailles. Le contrat du connecteur est dans
// la suite de conformité (tests/tickets-conformance.test.ts).
import { ConnectorError } from "../../../shared/src/ticket/model.ts";

function put(base: string, rel: string, text: string): void {
  const path = join(base, rel);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

function ticket(base: string, id: string, priority: number, status = "todo", repos = "api:main"): void {
  put(base, `${id}/ticket.md`, `id: ${id}\ntitle: Titre ${id}\nstatus: ${status}\npriority: ${priority}\nrepositories: ${repos}\n\nDescription ${id}\n`);
}

function fixture(): string {
  const base = mkdtempSync(join(tmpdir(), "tickets-"));
  ticket(base, "T-1", 3);
  ticket(base, "T-2", 1, "dev", "api:main, web:stack:T-1");
  ticket(base, "T-3", 0);
  mkdirSync(join(base, ".git"));
  return base;
}

test("getTicket refuse un identifiant piégé et un ticket absent", async () => {
  const c = openMarkdownBase(fixture());
  await assert.rejects(c.getTicket({ id: "../x" }), ConnectorError);
  await assert.rejects(c.getTicket({ id: "T-1/../T-2" }), ConnectorError);
  await assert.rejects(c.getTicket({ id: "T-9" }), /T-9/);
});

test("un ticket invalide ou trop gros est un problème, les autres restent listés", async () => {
  const base = fixture();
  ticket(base, "T-4", 2, "bogus");
  put(base, "T-5/ticket.md", `id: T-5\ntitle: x\nstatus: todo\npriority: 1\nrepositories: \n\n${"a".repeat(1024 * 1024 + 1)}`);
  const { tickets, problems } = await openMarkdownBase(base).listTickets({});
  assert.deepEqual(tickets.map((t) => t.id), ["T-2", "T-1", "T-3"]);
  assert.deepEqual(problems.map((p) => p.id).sort(), ["T-4", "T-5"]);
});

test("un id d'en-tête qui ne correspond pas à l'emplacement est refusé", async () => {
  const base = fixture();
  put(base, "T-6/ticket.md", "id: T-2\ntitle: x\nstatus: todo\npriority: 1\nrepositories: \n\nd\n");
  put(base, "T-1/subtasks/3.md", "id: T-2.3\nrepository: api\nposition: 1\nrank: 1\nstatus: ready\nkind: implementation\nfixes:\nreason:\nbranch:\npr:\n\nt\n");
  const c = openMarkdownBase(base);
  const { tickets, problems } = await c.listTickets({});
  assert.deepEqual(tickets.map((t) => t.id), ["T-2", "T-1", "T-3"]);
  assert.deepEqual(problems.map((p) => p.id), ["T-6"]);
  await assert.rejects(c.getTicket({ id: "T-6" }), ConnectorError);
  await assert.rejects(c.listSubtasks({ ticket: "T-1" }), ConnectorError);
});

test("un fichier de mission trop gros est refusé", async () => {
  const base = fixture();
  put(base, "T-1/spec.md", "a".repeat(1024 * 1024 + 1));
  await assert.rejects(openMarkdownBase(base).readMission({ ticket: "T-1" }), /1 MiB/);
});

// --- écriture ---

const NEW = { description: "Corps", repositories: [{ name: "api", base: "main" }] };

test("createTicket puis getTicket rend le ticket en todo", async () => {
  const base = mkdtempSync(join(tmpdir(), "tickets-"));
  const c = openMarkdownBase(base, { prefix: "T" });
  const t = await c.createTicket({ title: "Un titre", priority: 2, ...NEW });
  assert.equal(t.id, "T-1");
  assert.equal(t.status, "todo");
  assert.deepEqual(await c.getTicket({ id: "T-1" }), t);
  assert.equal((await c.createTicket({ title: "Deux", ...NEW })).id, "T-2");
});

test("createTicket refuse un titre piégé ou un dépôt invalide, sans créer de dossier", async () => {
  const base = mkdtempSync(join(tmpdir(), "tickets-"));
  const c = openMarkdownBase(base, { prefix: "T" });
  await assert.rejects(c.createTicket({ title: "x\nstatus: done", ...NEW }), ConnectorError);
  await assert.rejects(c.createTicket({ title: "", ...NEW }), ConnectorError);
  await assert.rejects(c.createTicket({ title: "ok", description: "", repositories: [{ name: "../a", base: "main" }] }), ConnectorError);
  await assert.rejects(c.createTicket({ title: "ok", description: "", repositories: [{ name: "a", base: "-x" }] }), ConnectorError);
  assert.deepEqual(readdirSync(base), []);
});

async function withTicket(parent: string = tmpdir()): Promise<{ base: string; c: ReturnType<typeof openMarkdownBase> }> {
  const base = mkdtempSync(join(parent, "tickets-"));
  const c = openMarkdownBase(base, { prefix: "T", now: () => new Date("2026-01-02T03:04:05.000Z") });
  await c.createTicket({ title: "t", ...NEW });
  return { base, c };
}
const SUB = { ticket: "T-1", repository: "api", position: 1, rank: 1, kind: "implementation" as const, title: "Faire", text: "Faire" };

test("dix createSubtask lancés ensemble donnent dix ids distincts", async () => {
  const { c } = await withTicket();
  const subs = await Promise.all(Array.from({ length: 10 }, () => c.createSubtask(SUB)));
  assert.deepEqual(subs.map((s) => s.id).sort(), Array.from({ length: 10 }, (_, i) => `T-1.${i + 1}`).sort());
  assert.equal((await c.listSubtasks({ ticket: "T-1" })).length, 10);
  assert.equal(subs[0].status, "ready");
});

test("addComment numérote sur six chiffres et le curseur ne rend que le suivant", async () => {
  const { c } = await withTicket();
  const a = await c.addComment({ ticket: "T-1", author: "bot", kind: "note", text: "un" });
  const b = await c.addComment({ ticket: "T-1", author: "bot", kind: "note", text: "deux" });
  assert.deepEqual([a.id, b.id], ["000001", "000002"]);
  assert.equal(a.at, "2026-01-02T03:04:05.000Z");
  const { comments } = await c.listComments({ ticket: "T-1", after: "000001" });
  assert.deepEqual(comments.map((x) => x.id), ["000002"]);
});

test("writeMission écrit le fichier, relu par readMission, sans reste temporaire", async () => {
  const { base, c } = await withTicket();
  const m = await c.writeMission({ ticket: "T-1", file: "spec", text: "La spec\n" });
  assert.equal(m.spec, "La spec\n");
  assert.equal((await c.readMission({ ticket: "T-1" })).spec, "La spec\n");
  await c.writeMission({ ticket: "T-1", file: "spec", text: "v2" });
  assert.deepEqual(readdirSync(join(base, "T-1")).filter((n) => n.startsWith(".tmp-")), []);
});

test("setTicketStatus refuse un id piégé sans toucher hors de la base", async () => {
  // un parent à ce test : « ../x » y atterrit, pas dans le dossier temporaire partagé
  const parent = mkdtempSync(join(tmpdir(), "tickets-parent-"));
  const { c } = await withTicket(parent);
  const outside = join(parent, "x");
  await assert.rejects(c.setTicketStatus({ id: "../x", status: "dev" }), ConnectorError);
  assert.equal(existsSync(outside), false);
  assert.equal((await c.setTicketStatus({ id: "T-1", status: "dev" })).status, "dev");
});

test("createSubtask saute un numéro déjà pris à la main (reprise sur EEXIST)", async () => {
  const { base, c } = await withTicket();
  put(base, "T-1/subtasks/2.md", "id: T-1.2\nrepository: api\nposition: 1\nrank: 1\nstatus: ready\nkind: implementation\nfixes:\nreason:\nbranch:\npr:\n\nA la main\n");
  assert.equal((await c.createSubtask(SUB)).id, "T-1.3");
});

test("un préfixe invalide est refusé avant tout dossier", () => {
  const base = mkdtempSync(join(tmpdir(), "tickets-"));
  assert.throws(() => openMarkdownBase(base, { prefix: "../x" }), ConnectorError);
  assert.deepEqual(readdirSync(base), []);
});

test("une priorité hors bornes est refusée sans dossier créé", async () => {
  const base = mkdtempSync(join(tmpdir(), "tickets-"));
  const c = openMarkdownBase(base, { prefix: "T" });
  await assert.rejects(c.createTicket({ title: "t", priority: 9 as 1, ...NEW }), ConnectorError);
  assert.deepEqual(readdirSync(base), []);
});

test("une ligne d'en-tête ajoutée à la main survit aux changements de statut et de liens", async () => {
  const { base, c } = await withTicket();
  const tPath = join(base, "T-1", "ticket.md");
  writeFileSync(tPath, readFileSync(tPath, "utf8").replace("status: todo\n", "status: todo\nnotes: keep me\n"));
  await c.setTicketStatus({ id: "T-1", status: "dev" });
  const t = readFileSync(tPath, "utf8");
  assert.match(t, /^---\nid: T-1\ntitle: t\nstatus: dev\nnotes: keep me\n/);
  const s = await c.createSubtask(SUB);
  const sPath = join(base, "T-1", "subtasks", "1.md");
  writeFileSync(sPath, readFileSync(sPath, "utf8").replace("status: ready\n", "status: ready\nsize: 3\n"));
  await c.setSubtaskStatus({ id: s.id, status: "in-dev" });
  assert.match(readFileSync(sPath, "utf8"), /status: in-dev\nsize: 3\n/);
  await c.setSubtaskLinks({ id: s.id, branch: "agent/x", pr: "la-fabrique-ai/runtime#1" });
  const after = readFileSync(sPath, "utf8");
  assert.match(after, /size: 3\n/);
  assert.match(after, /branch: agent\/x\n/);
  assert.match(after, /\n---\nFaire$/);
});

test("un contenu de plus de 1 MiB est refusé à l'écriture, sans rien casser", async () => {
  const { base, c } = await withTicket();
  await c.writeMission({ ticket: "T-1", file: "spec", text: "avant" });
  const huge = "x".repeat(1024 * 1024 + 1);
  await assert.rejects(c.writeMission({ ticket: "T-1", file: "spec", text: huge }), /1 MiB/);
  assert.equal((await c.readMission({ ticket: "T-1" })).spec, "avant");
  const before = readdirSync(base).sort();
  await assert.rejects(c.createTicket({ title: "gros", description: huge, repositories: [{ name: "api", base: "main" }] }), /1 MiB/);
  assert.deepEqual(readdirSync(base).sort(), before);
  assert.deepEqual(readdirSync(join(base, "T-1")).filter((n) => n.startsWith(".tmp-")), []);
});

test("ouvrir une base absente ou qui n'est pas un dossier est refusé", () => {
  const base = mkdtempSync(join(tmpdir(), "tickets-"));
  assert.throws(() => openMarkdownBase(join(base, "absent")), ConnectorError);
  writeFileSync(join(base, "f"), "x");
  assert.throws(() => openMarkdownBase(join(base, "f")), /not a folder/);
});

// #240, lot 3 (décision 80) : une base d'avant se lit sans changement à la main.
test("a base written before lot 3 is read as it is: no title, the request's file time, no comment sub-task, no run", async () => {
  const base = fixture();
  put(base, "T-2/subtasks/1.md", "id: T-2.1\nrepository: api\nposition: 1\nrank: 1\nstatus: in-dev\nkind: implementation\nfixes:\nreason:\nbranch:\npr:\n\nThe API\n");
  put(base, "T-2/requests/1.md", "id: 1\nsubtask: T-2.1\nrecommended:\n\nWhich limit?\n");
  put(base, "T-2/comments/000001.md", "id: 000001\nauthor: agent-executor-1\nkind: note\nat: 2026-11-29T10:00:00.000Z\n\nDid it.\n");
  const opened = new Date("2026-11-30T09:00:00.000Z");
  utimesSync(join(base, "T-2/requests/1.md"), opened, opened);
  const c = openMarkdownBase(base);
  assert.equal((await c.listSubtasks({ ticket: "T-2" }))[0].title, null);
  assert.equal((await c.listRequests({ ticket: "T-2" }))[0].at, opened.toISOString());
  assert.equal((await c.listComments({ ticket: "T-2" })).comments[0].subtask, null);
  assert.deepEqual(await c.listRuns({ ticket: "T-2" }), []);
  // updatedAt: the latest of the ticket's files, those of its folders included.
  const late = new Date(Math.ceil(Date.now() / 1000) * 1000 + 3_600_000);
  utimesSync(join(base, "T-2/comments/000001.md"), late, late);
  assert.equal((await c.getTicket({ id: "T-2" })).updatedAt, late.toISOString());
});

test("a link to nowhere in a ticket's folder does not break reading it", async () => {
  const base = fixture();
  symlinkSync(join(base, "nowhere"), join(base, "T-1", "dangling.md"));
  assert.equal((await openMarkdownBase(base).getTicket({ id: "T-1" })).id, "T-1");
});

// #240, lot 4 (décision 80) : une base d'avant se lit encore sans changement à la main.
test("a base written before lot 4 is read as it is: requests answered by hand, comments without gesture, no preparation, no version", async () => {
  const base = fixture();
  put(base, "T-2/subtasks/1.md", "id: T-2.1\nrepository: api\nposition: 1\nrank: 1\nstatus: in-dev\nkind: implementation\nfixes:\nreason:\nbranch:\npr:\ntitle: The API\n\nThe API\n");
  put(base, "T-2/requests/1.md", "id: 1\nsubtask: T-2.1\nrecommended:\nat: 2026-12-03T09:00:00.000Z\n\nWhich limit?\n");
  put(base, "T-2/requests/1.answer.md", "50, written by hand\n");
  put(base, "T-2/requests/2.md", "id: 2\nsubtask: T-2.1\nrecommended:\nat: 2026-12-03T09:00:00.000Z\n\nAnd the order?\n");
  put(base, "T-2/comments/000001.md", "id: 000001\nauthor: pilot\nkind: note\nsubtask:\nat: 2026-12-03T10:00:00.000Z\n\nA note.\n");
  const c = openMarkdownBase(base);
  const [answered, open] = await c.listRequests({ ticket: "T-2" });
  assert.deepEqual([answered!.answer, answered!.context, answered!.revision, answered!.answeredAt, answered!.answeredBy], ["50, written by hand\n", null, 1, null, null]);
  assert.deepEqual([open!.answer, open!.context, open!.revision, open!.answeredAt, open!.answeredBy], [null, null, 0, null, null]);
  const [comment] = (await c.listComments({ ticket: "T-2" })).comments;
  assert.deepEqual([comment!.gesture, comment!.by], [null, null]);
  assert.equal(await c.getPreparation({ ticket: "T-2" }), null);
  assert.deepEqual(await c.listRevisions({ ticket: "T-2" }), []);
  // The developer's request answered by hand is still answered once.
  await assert.rejects(c.answerRequest({ ticket: "T-2", id: "1", text: "100" }), /already answered/);
});

test("a version of a split is a file a human reads: the note, then each sub-task with its header", async () => {
  const base = fixture();
  const c = openMarkdownBase(base);
  await c.addRevision({ ticket: "T-1", file: "split", note: "One sub-task.", items: [{ repository: "api", title: "The API", text: "Do it.\n", covers: ["Paginate"] }] });
  const written = readFileSync(join(base, "T-1/revisions/split-1.md"), "utf8");
  assert.match(written, /^---\nrevision: 1\nat: \S+\n---\nOne sub-task\.\n\n=== item 1\nrepository: api\ntitle: The API\ncover: Paginate\n\nDo it\.\n\n$/);
});
