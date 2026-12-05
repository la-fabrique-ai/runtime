import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { openMarkdownBase } from "../cli/lib/tickets/markdown-base.ts";
import { createStudioImport } from "../cli/lib/orchestrator/studio.ts";

const origin = "https://studio.example";
const backlog = { key: "DEMO", id: randomUUID() };
const epic = { id: randomUUID(), key: "DEMO-2", type: "epic", backlog };
const item = (num: number) => ({ id: randomUUID(), key: "DEMO-" + num, backlog, parentId: epic.id, type: "tache", kind: "feature",
  title: "Tâche " + num, priority: num % 5, description: "  Texte\n\nSuite\n" });
const json = (value: unknown, status = 200) => Response.json(value, { status });
function fixture(t: TestContext, respond: (url: URL) => Response, present = true) {
  const dir = mkdtempSync(join(tmpdir(), "fake-studio-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const credential = join(dir, ".credential");
  const secret = randomUUID();
  writeFileSync(credential, secret, { mode: 0o600 });
  const db = openMarkdownBase(dir);
  const requests: string[] = [];
  const run = createStudioImport({ origin, backlog: backlog.key, epic: epic.key, repository: "demo", credential }, db,
    async repo => { assert.equal(repo, "demo"); return { base: "trunk", present }; },
    async (input, init) => {
      const request = new Request(input, init);
      assert.equal(request.redirect, "error");
      assert.equal(request.method, "GET");
      assert.equal(request.headers.get("authorization"), "Bearer " + secret);
      const url = new URL(request.url);
      assert.equal(url.origin, origin);
      requests.push(url.pathname);
      return respond(url);
    });
  return { run, db, requests, dir };
}

test("two passes of a paginated local Studio import valid tasks once and report each skipped task", async t => {
  const good = Array.from({ length: 5 }, (_, i) => item(i + 3));
  const invalid = [ { ...item(8), parentId: randomUUID() }, item(9), item(10), item(11) ];
  const all = [...invalid, ...good];
  const cursor = "opaque/+?x=y";
  const { db, run, requests } = fixture(t, url => {
    if (url.searchParams.get("type") === "epic") return json({ items: [epic], nextCursor: null });
    if (url.pathname === "/api/v1/items") {
      assert.equal(url.searchParams.get("type"), "tache");
      assert.equal(url.searchParams.get("backlog"), "DEMO");
      const next = url.searchParams.get("cursor");
      if (!next) return json({ items: invalid, nextCursor: cursor });
      assert.equal(next, cursor);
      return json({ items: good, nextCursor: null });
    }
    const detail = all.find(x => url.pathname.endsWith("/" + x.key))!;
    if (detail.key === "DEMO-9") return json({ item: { ...detail, id: randomUUID() } });
    if (detail.key === "DEMO-10") return json({ item: { ...detail, description: "X".repeat(1024 * 1024 + 1) } });
    if (detail.key === "DEMO-11") return json({ error: "PRIVATE-BODY" }, 404);
    return json({ item: detail });
  });
  for (let pass = 0; pass < 2; pass++) {
    const p = (await run()).problems.join("\n");
    for (const bad of invalid) assert.ok(p.includes(bad.key), p);
    assert.ok(!p.includes("PRIVATE-BODY"));
  }
  const { tickets } = await db.listTickets({});
  assert.equal(tickets.length, good.length);
  for (const g of good) {
    const found = tickets.find(x => x.title === g.title)!;
    assert.deepEqual([found.status, found.description, found.priority, found.repositories],
      ["todo", g.description, g.priority === 0 ? 0 : 5 - g.priority, [{ name: "demo", base: "trunk" }]]);
    assert.equal(requests.filter(path => path.endsWith("/" + g.key)).length, 1);
  }
});

test("unreachable, denied, missing backlog and missing base leave a usable Markdown base", async t => {
  const task = item(3);
  for (const status of [0, 401, 403, 404, 503, 200]) {
    const { db, run } = fixture(t, url => {
      if (status === 0) throw new Error("PRIVATE-BODY");
      if (url.searchParams.get("type") === "epic") return json({ items: [epic], nextCursor: null });
      if (url.pathname.endsWith("/items")) return json({ items: [task], nextCursor: null }, status);
      return json({ item: task });
    }, status !== 200);
    const { problems } = await run();
    assert.ok(problems.length > 0 && !problems.join(" ").includes("PRIVATE-BODY"));
    assert.equal((await db.listTickets({})).tickets.length, 0);
  }
});

test("quota within a page resumes the same detail after Retry-After; a repeated cursor ends the pass", async t => {
  const tasks = [item(3), item(4)];
  let quota = true;
  const { db, run } = fixture(t, url => {
    if (url.searchParams.get("type") === "epic") return json({ items: [epic], nextCursor: null });
    if (url.pathname.endsWith("/items")) return json({ items: url.searchParams.has("cursor") ? [] : tasks, nextCursor: "again" });
    if (quota && url.pathname.endsWith("DEMO-4")) {
      quota = false;
      return new Response(null, { status: 429, headers: { "Retry-After": "30" } });
    }
    return json({ item: tasks.find(x => url.pathname.endsWith(x.key)) });
  });
  const first = await run();
  assert.equal(first.retryAfterMs, 30_000);
  assert.equal((await db.listTickets({})).tickets.length, 1);
  assert.match((await run()).problems.join(" "), /cursor|pagination/);
  assert.equal((await db.listTickets({})).tickets.length, 2);
});

test("automatic polling exposes the imported ticket and diagnostics on the forge tickets channel", async t => {
  const dir = mkdtempSync(join(tmpdir(), "studio-poll-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = openMarkdownBase(dir);
  const task = item(3);
  const config = join(dir, "studio.json");
  const credential = join(dir, ".token");
  writeFileSync(credential, randomUUID(), { mode: 0o600 });
  writeFileSync(config, JSON.stringify({ origin, backlog: "DEMO", epic: epic.key, repository: "demo", credential }));
  const stop = new AbortController();
  const { pollStudio } = await import("../cli/lib/orchestrator/studio.ts");
  const { handleChannel } = await import("../cli/lib/orchestrator/channel.ts");
  const { asProblem } = await import("../cli/lib/orchestrator/problems.ts");
  let list = "";
  await pollStudio(config, db, async () => ({ present: true, base: "trunk" }), stop.signal, problems => {
    list = problems.join("\n");
    stop.abort();
  }, async url => {
    const path = new URL(String(url)).pathname;
    if (new URL(String(url)).searchParams.get("type") === "epic") return json({ items: [epic], nextCursor: null });
    if (path.endsWith("/items")) return json({ items: [null, task], nextCursor: null });
    return json({ item: task });
  });
  const result = await handleChannel({ tickets: db, problems: () => [asProblem(list)], log: () => {} }, '{"op":"tickets"}');
  assert.equal(result.ok, true);
  assert.match(JSON.stringify(result.tickets), /Tâche 3/);
  assert.match(JSON.stringify(result.problems), /invalid Studio item/);
});

test("a new Studio task is picked up by the running poller within a minute", async t => {
  const dir = mkdtempSync(join(tmpdir(), "studio-running-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const credential = join(dir, ".token");
  writeFileSync(credential, randomUUID(), { mode: 0o600 });
  const config = join(dir, "studio.json");
  writeFileSync(config, JSON.stringify({ origin, backlog: "DEMO", epic: epic.key, repository: "demo", credential }));
  const db = openMarkdownBase(dir);
  const task = item(4);
  let visible = false;
  let passes = 0;
  let first!: () => void;
  const completed = new Promise<void>(resolve => { first = resolve; });
  const stop = new AbortController();
  t.after(() => stop.abort());
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const { pollStudio } = await import("../cli/lib/orchestrator/studio.ts");
  const polling = pollStudio(config, db, async () => ({ present: true, base: "trunk" }), stop.signal, problems => {
    assert.deepEqual(problems, []);
    if (++passes === 1) first();
    else stop.abort();
  }, async url => {
    const path = new URL(String(url)).pathname;
    if (new URL(String(url)).searchParams.get("type") === "epic") return json({ items: [epic], nextCursor: null });
    if (path.endsWith("/items")) return json({ items: visible ? [task] : [], nextCursor: null });
    return json({ item: task });
  });
  await completed;
  assert.equal((await db.listTickets({})).tickets.length, 0);
  visible = true;
  t.mock.timers.tick(20_000);
  await polling;
  assert.equal((await db.listTickets({})).tickets[0]?.title, task.title);
});

test("repairing a local receipt clears the problem and finishes publication even while Studio is offline", async t => {
  const { run, db, dir } = fixture(t, () => { throw new Error("offline"); });
  const task = item(4);
  const id = db.importStudioTicket({ origin, id: task.id, key: task.key, backlog: "DEMO" },
    { title: task.title, description: task.description, repositories: [{ name: "demo", base: "trunk" }] });
  const path = join(dir, id, "ticket.md");
  writeFileSync(path, "unreadable");
  assert.match((await run()).problems.join(" "), /Studio receipt/);
  rmSync(path);
  const { problems } = await run();
  assert.doesNotMatch(problems.join(" "), /Studio receipt/);
  assert.equal((await db.getTicket({ id })).title, task.title);
});

test("a large epic detail is unnecessary; paginated epic summaries resolve the exact key", async t => {
  const task = item(3);
  const { run, db, requests } = fixture(t, url => {
    if (url.pathname.endsWith("/" + epic.key)) return json({ item: { ...epic, comments: ["x".repeat(1_100_000)] } });
    if (url.searchParams.get("type") === "epic") {
      assert.equal(url.searchParams.get("q"), epic.key);
      assert.equal(url.searchParams.get("backlog"), "DEMO");
      return url.searchParams.has("cursor") ? json({ items: [epic], nextCursor: null })
        : json({ items: [{ ...epic, id: randomUUID(), key: "DEMO-20" }], nextCursor: "more-epics" });
    }
    if (url.pathname.endsWith("/items")) return json({ items: [task], nextCursor: null });
    return json({ item: task });
  });
  assert.deepEqual((await run()).problems, []);
  assert.equal((await db.listTickets({})).tickets.length, 1);
  assert.ok(!requests.includes("/api/v1/items/" + epic.key));
});
