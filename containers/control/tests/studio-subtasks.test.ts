// Les sous-tâches d'un ticket du Studio deviennent des `soustache` de sa tâche :
// une fois, avec leur catégorie, qui n'avance que vers l'avant ; un journal
// perdu retrouve les items déjà créés.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { openMarkdownBase } from "../cli/lib/tickets/markdown-base.ts";
import { createStudioPublish } from "../cli/lib/orchestrator/studio-publish.ts";

type Item = { id: string; key: string; type: string; parentId: string; title: string; status: { id: string; category: string };
  kind?: string; idem: string | null; comments: { id: string; body: string }[] };

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "studio-subtasks-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const credential = join(dir, ".token");
  writeFileSync(credential, randomUUID(), { mode: 0o600 });
  const settings = { origin: "https://studio.example", backlog: "PLAN", epic: "PLAN-2", repository: "demo", credential };
  const backlog = { key: "PLAN", id: randomUUID() };
  const epic = { id: randomUUID(), key: "PLAN-2" };
  const statuses = ["todo", "in_progress", "done"].map((category, order) => ({ category, order, id: randomUUID() }));
  const task = { id: randomUUID(), key: "PLAN-3", type: "tache", parentId: epic.id, parent: epic, backlog, status: statuses[1],
    comments: [] as { id: string; body: string }[] };
  const children: Item[] = [];
  const posts: { key: string | null; body: Record<string, unknown> }[] = [];
  const fake = { lostCreate: false };
  const db = openMarkdownBase(dir);
  const id = db.importStudioTicket({ ...settings, key: task.key, id: task.id },
    { title: "Vue semaine", description: "", repositories: [{ name: "demo", base: "trunk" }] });
  const send: typeof fetch = async (input, init) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (url.pathname.endsWith("/statuses")) return Response.json({ statuses });
    if (req.method === "POST" && url.pathname === "/api/v1/items") {
      const body = await req.json() as Record<string, unknown>;
      const key = req.headers.get("idempotency-key");
      posts.push({ key, body });
      assert.equal(body.parentKey, task.key);
      let child = children.find(c => c.idem === key);
      const replayed = !!child;
      if (!child) {
        const status = statuses.find(s => s.id === body.statusId) ?? statuses[0];
        child = { id: randomUUID(), key: "PLAN-" + (50 + children.length), type: String(body.type), parentId: task.id,
          title: String(body.title), status, kind: body.kind as string | undefined, idem: key, comments: [] };
        children.push(child);
      }
      if (fake.lostCreate) { fake.lostCreate = false; throw new Error("connection reset"); }
      return Response.json({ item: child, replayed }, { status: replayed ? 200 : 201 });
    }
    const key = url.pathname.split("/")[4];
    if (key === task.key && req.method === "GET") {
      return Response.json({ item: { ...task, children: children.map(c => ({ id: c.id, key: c.key, title: c.title, statusId: c.status.id })) } });
    }
    if (key === task.key && url.pathname.endsWith("/comments")) {
      const comment = { id: randomUUID(), body: (await req.json() as { body: string }).body };
      task.comments.push(comment);
      return Response.json({ comment }, { status: 201 });
    }
    const child = children.find(c => c.key === key);
    if (!child) return Response.json({}, { status: 404 });
    if (req.method === "GET") return Response.json({ item: child });
    const data = await req.json() as Record<string, string>;
    if (req.method === "PATCH") {
      child.status = statuses.find(s => s.id === data.statusId)!;
      return Response.json({ item: child });
    }
    const comment = { id: randomUUID(), body: data.body };
    child.comments.push(comment);
    return Response.json({ comment }, { status: 201 });
  };
  const run = createStudioPublish(settings, db, send);
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const publish = async () => { now += 3_600_000; const pass = await run(); pass.afterReport?.(); return pass; };
  const split = async () => {
    const sub = (n: number, title: string) => db.createSubtask({ ticket: id, repository: "demo", position: n, rank: 0,
      kind: "implementation", title, text: "Étape " + n });
    const subs = [await sub(1, "Fonctions pures"), await sub(2, "Bascule"), await sub(3, "Navigation")];
    await db.setSubtaskStatus({ id: subs[1].id, status: "in-dev" });
    await db.setSubtaskStatus({ id: subs[2].id, status: "done" });
    return subs;
  };
  const categories = () => children.map(c => c.title + " " + c.status.category);
  return { dir, db, id, children, posts, fake, publish, split, categories };
}

test("each sub-task of a Studio ticket becomes one soustache with its category, once", async t => {
  const { db, id, children, posts, publish, split, categories } = fixture(t);
  await db.setTicketStatus({ id, status: "dev" });
  const [first] = await split();
  for (let pass = 0; pass < 2; pass++) assert.deepEqual((await publish()).problems, []);
  assert.equal(posts.length, 3);
  assert.ok(children.every(c => c.type === "soustache"));
  assert.match(posts[0].key ?? "", /^runtime-[0-9a-f-]{36}$/);
  assert.deepEqual(categories(), ["T-1.1 · Fonctions pures todo", "T-1.2 · Bascule in_progress", "T-1.3 · Navigation done"]);
  // Forward only: a sub-task sent back ready stays where the Studio has it; done advances it.
  await db.setSubtaskStatus({ id: first.id, status: "in-dev" });
  await publish();
  await db.setSubtaskStatus({ id: first.id, status: "ready" });
  await publish();
  assert.equal(children[0].status.category, "in_progress");
  await db.setSubtaskStatus({ id: first.id, status: "done" });
  await publish();
  assert.equal(children[0].status.category, "done");
  assert.equal(posts.length, 3);
});

test("a lost answer replays the same command, and a lost journal adopts the existing items", async t => {
  const { dir, db, id, children, posts, fake, publish, split } = fixture(t);
  await db.setTicketStatus({ id, status: "dev" });
  await split();
  fake.lostCreate = true;
  assert.match((await publish()).problems.join("\n"), /T-1\.1/);
  await publish();
  assert.equal(children.length, 3);
  assert.deepEqual(posts[1], posts[0]);
  rmSync(join(dir, ".studio-outbox"), { recursive: true, force: true });
  const fix = await db.createSubtask({ ticket: id, repository: "demo", position: 4, rank: 0, kind: "fix", fixes: "T-1.3",
    title: "Corriger le filtre", text: "Le filtre se perd." });
  assert.deepEqual((await publish()).problems, []);
  assert.equal(children.length, 4);
  assert.equal(children[3].title, fix.id + " · Corriger le filtre");
  assert.equal(children[3].kind, "bug");
});

test("a cancelled sub-task already in the Studio is closed and commented once; a closed ticket creates nothing", async t => {
  const { db, id, children, publish, split } = fixture(t);
  await db.setTicketStatus({ id, status: "dev" });
  const [first] = await split();
  await publish();
  await db.setSubtaskStatus({ id: first.id, status: "cancelled" });
  await publish();
  await publish();
  assert.equal(children[0].status.category, "done");
  assert.equal(children[0].comments.length, 1);
  assert.match(children[0].comments[0].body, /^Forge · T-1\.1 · Annulée dans forge/);
  await db.setTicketStatus({ id, status: "done" });
  await db.createSubtask({ ticket: id, repository: "demo", position: 5, rank: 0, kind: "implementation", title: "Tard", text: "" });
  await publish();
  assert.equal(children.length, 3);
});

test("a ticket already closed when the bridge first sees it keeps its sub-tasks local", async t => {
  const { dir, db, id, children, publish, split } = fixture(t);
  await split();
  const file = join(dir, id, "ticket.md");
  writeFileSync(file, readFileSync(file, "utf8").replace(/^status: \w+$/m, "status: done"));
  await publish();
  assert.equal(children.length, 0);
});
