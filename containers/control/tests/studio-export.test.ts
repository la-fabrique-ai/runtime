// L'export vers le Studio : un ticket local du dépôt du pont devient une tâche
// de l'epic, sans doublon après une réponse perdue, et l'import ne le reprend
// pas comme une nouvelle tâche.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import { createStudioImport } from "../src/studio/bridge.ts";
import { withDocuments } from "./lib/studio-format.ts";

const origin = "https://studio.example";
const backlog = { key: "PLAN", id: randomUUID() };
const epic = { id: randomUUID(), key: "PLAN-2", type: "epic", backlog };
const statuses = [
  { id: randomUUID(), name: "À faire", category: "todo", order: 1 },
  { id: randomUUID(), name: "En cours", category: "in_progress", order: 2 },
];
// Un Studio qui sert le format : `document` sur le détail et sur chaque ligne de liste.
const json = (value: unknown, status = 200) => Response.json(withDocuments(value), { status });

type Post = { key: string | null; body: Record<string, unknown> };
function fixture(t: TestContext, onPost: (post: Post, n: number) => Response) {
  const dir = mkdtempSync(join(tmpdir(), "studio-export-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const credential = join(dir, ".credential");
  const secret = randomUUID();
  writeFileSync(credential, secret, { mode: 0o600 });
  const db = openMarkdownBase(dir);
  const posts: Post[] = [];
  const created: Record<string, unknown>[] = [];
  const run = createStudioImport({ origin, backlog: backlog.key, epic: epic.key, repository: "demo", credential }, db,
    async () => ({ base: "trunk", present: true }),
    async (input, init) => {
      const request = new Request(input, init);
      assert.equal(request.headers.get("authorization"), "Bearer " + secret);
      const url = new URL(request.url);
      if (request.method === "POST") {
        assert.equal(url.pathname, "/api/v1/items");
        const post = { key: request.headers.get("idempotency-key"), body: await request.json() as Record<string, unknown> };
        posts.push(post);
        const answer = onPost(post, posts.length);
        if (answer.ok) created.push((await answer.clone().json() as { item: Record<string, unknown> }).item);
        return answer;
      }
      if (url.pathname === "/api/v1/backlogs/PLAN/statuses") return json({ statuses });
      if (url.searchParams.get("type") === "epic") return json({ items: [epic], nextCursor: null });
      // The epic's tasks: the items the export created, under the epic.
      if (url.pathname === "/api/v1/items") return json({ items: created, nextCursor: null });
      const detail = created.find((c) => url.pathname === `/api/v1/items/${c.key}`);
      if (detail !== undefined) return json({ item: { ...detail, description: "", priority: 4 } });
      return json({ error: "unexpected" }, 404);
    });
  return { run, db, posts, dir, created };
}
const item = (key: string) => ({ id: randomUUID(), key, backlog, parentId: epic.id, status: { category: "in_progress" }, type: "tache", title: "x", priority: 4 });

// A ticket of the bridge's repository moved to dev, one of another repository, one done.
async function localTickets(db: ReturnType<typeof openMarkdownBase>, dir: string) {
  const mine = await db.createTicket({ title: "Écran de présence", description: "Le détail", priority: 1, repositories: [{ name: "demo", base: "trunk" }] });
  await db.createTicket({ title: "Ailleurs", description: "", repositories: [{ name: "other", base: "main" }] });
  const done = await db.createTicket({ title: "Fini", description: "", repositories: [{ name: "demo", base: "trunk" }] });
  for (const [id, status] of [[mine.id, "dev"], [done.id, "done"]]) {
    const file = join(dir, id, "ticket.md");
    writeFileSync(file, readFileSync(file, "utf8").replace("status: todo", `status: ${status}`));
  }
  return mine.id;
}

test("a local ticket of the bridge's repository becomes a task of the epic, once, and the import does not take it back", async t => {
  const created = item("PLAN-40");
  const { run, db, posts, dir } = fixture(t, () => json({ item: created, replayed: false }, 201));
  const id = await localTickets(db, dir);
  for (let pass = 0; pass < 2; pass++) assert.deepEqual((await run()).problems, []);
  assert.equal(posts.length, 1);
  assert.match(posts[0].key ?? "", /^runtime-[0-9a-f-]{36}$/);
  assert.deepEqual(posts[0].body, {
    backlogKey: "PLAN", type: "tache", parentKey: "PLAN-2", title: "Écran de présence", description: "Le détail",
    priority: 1, statusId: statuses[1].id,
  });
  const ticket = readFileSync(join(dir, id, "ticket.md"), "utf8");
  assert.match(ticket, new RegExp(`studio-id: ${created.id}\\n`));
  assert.match(ticket, /studio-key: PLAN-40\n/);
  // No new ticket for the task the export created; it is now a publication target; no pending export stays.
  assert.equal((await db.listTickets({})).tickets.length, 3);
  assert.deepEqual(db.studioTargets(origin).map((x) => x.ticket), [id]);
  assert.deepEqual(db.pendingStudioExports(origin), []);
});

test("after a lost answer the same command is sent again, the import waits, and one task results", async t => {
  const created = item("PLAN-41");
  const { run, db, posts, dir } = fixture(t, (_post, n) => {
    if (n === 1) throw new Error("connection reset");
    return json({ item: created, replayed: true }, 200);
  });
  await localTickets(db, dir);
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const first = await run();
  assert.match(first.problems.join("\n"), /Studio export of T-1/);
  assert.equal(db.pendingStudioExports(origin).length, 1);
  t.mock.timers.tick(20_000);
  assert.deepEqual((await run()).problems, []);
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[1], posts[0]);
  assert.equal((await db.listTickets({})).tickets.length, 3);
  assert.deepEqual(db.pendingStudioExports(origin), []);
});

test("a definite refusal creates nothing: the pending command goes and the import still runs", async t => {
  const { run, db, dir } = fixture(t, () => json({ type: "about:blank" }, 422));
  await localTickets(db, dir);
  const { problems } = await run();
  assert.match(problems.join("\n"), /Studio export of T-1/);
  assert.deepEqual(db.pendingStudioExports(origin), []);
  assert.deepEqual(db.studioTargets(origin), []);
});

test("a 500 on creation backs off up to an hour, keeps its command, and the rest of the import goes on", async t => {
  const existing = item("PLAN-7");
  const { run, db, posts, dir, created } = fixture(t, () => json({ error: "boom" }, 500));
  const id = await localTickets(db, dir);
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  // The epic's other task is still read while the creation waits.
  created.push(existing);
  const first = await run();
  assert.match(first.problems.join("\n"), new RegExp(`Studio export of ${id}`));
  for (let pass = 0; pass < 3; pass++) await run();
  assert.equal(posts.length, 1);
  assert.equal(db.pendingStudioExports(origin).length, 1);
  assert.equal((await db.listTickets({})).tickets.length, 4);
  // Inside the delay: no new POST, no new problem.
  t.mock.timers.tick(19_000);
  assert.deepEqual((await run()).problems, []);
  assert.equal(posts.length, 1);
  // Each failure doubles the delay: 20 s, 40 s, ... capped at an hour.
  t.mock.timers.tick(1_000);
  await run();
  assert.equal(posts.length, 2);
  t.mock.timers.tick(39_000);
  await run();
  assert.equal(posts.length, 2);
  t.mock.timers.tick(1_000);
  await run();
  assert.equal(posts.length, 3);
  for (let i = 0; i < 12; i++) { t.mock.timers.tick(3_600_000); await run(); }
  const before = posts.length;
  t.mock.timers.tick(3_599_000);
  await run();
  assert.equal(posts.length, before);
  t.mock.timers.tick(1_000);
  await run();
  assert.equal(posts.length, before + 1);
  assert.equal(db.pendingStudioExports(origin).length, 1);
});
