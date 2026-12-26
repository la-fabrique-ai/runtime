import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import { createStudioImport } from "../src/studio/bridge.ts";
import { AgentRunQueue, createAgentRunReport } from "../src/studio/agent-runs.ts";
import { withDocuments } from "./lib/studio-format.ts";

const origin = "https://studio.example";
const backlog = { key: "PLAN", id: randomUUID() };
const epic = { id: randomUUID(), key: "PLAN-2", type: "epic", backlog };
const item = (num: number) => ({ id: randomUUID(), key: "PLAN-" + num, backlog, parentId: epic.id, status: { category: "todo" }, type: "tache", kind: "feature",
  title: "Tâche " + num, priority: num % 5, description: "  Texte\n\nSuite\n" });
// Un Studio qui sert le format : `document` sur le détail et sur chaque ligne de liste.
const json = (value: unknown, status = 200) => Response.json(withDocuments(value), { status });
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
      assert.equal(request.redirect, "manual");
      assert.equal(request.method, "GET");
      assert.equal(request.headers.get("authorization"), "Bearer " + secret);
      const url = new URL(request.url);
      assert.equal(url.origin, origin);
      requests.push(url.pathname);
      return respond(url);
    });
  return { run, db, requests, dir, credential };
}

test("two passes of a paginated local Studio import eligible tasks once and report only identity or content errors", async t => {
  const good = Array.from({ length: 5 }, (_, i) => item(i + 3));
  const invalid = [ { ...item(8), parentId: randomUUID() }, item(9), item(10), item(11) ];
  const all = [...invalid, ...good];
  const cursor = "opaque/+?x=y";
  const { db, run, requests } = fixture(t, url => {
    if (url.searchParams.get("type") === "epic") return json({ items: [epic], nextCursor: null });
    if (url.pathname === "/api/v1/items") {
      assert.equal(url.searchParams.get("type"), "tache");
      assert.equal(url.searchParams.get("backlog"), "PLAN");
      const next = url.searchParams.get("cursor");
      if (!next) return json({ items: invalid, nextCursor: cursor });
      assert.equal(next, cursor);
      return json({ items: good, nextCursor: null });
    }
    const detail = all.find(x => url.pathname.endsWith("/" + x.key))!;
    if (detail.key === "PLAN-9") return json({ item: { ...detail, id: randomUUID() } });
    if (detail.key === "PLAN-10") return json({ item: { ...detail, description: "X".repeat(1024 * 1024 + 1) } });
    if (detail.key === "PLAN-11") return json({ error: "PRIVATE-BODY" }, 404);
    return json({ item: detail });
  });
  for (let pass = 0; pass < 2; pass++) {
    const p = (await run()).problems.join("\n");
    assert.doesNotMatch(p, /PLAN-8/);
    for (const bad of invalid.slice(1)) assert.ok(p.includes(bad.key), p);
    assert.ok(!p.includes("PRIVATE-BODY"));
  }
  assert.ok(!requests.includes("/api/v1/items/PLAN-8"));
  const { tickets } = await db.listTickets({});
  assert.equal(tickets.length, good.length);
  for (const g of good) {
    const found = tickets.find(x => x.title === g.title)!;
    assert.deepEqual([found.status, found.description, found.priority, found.repositories],
      ["todo", g.description, g.priority, [{ name: "demo", base: "trunk" }]]);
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
    if (quota && url.pathname.endsWith("PLAN-4")) {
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
  writeFileSync(config, JSON.stringify({ origin, backlog: "PLAN", epic: epic.key, repository: "demo", credential }));
  const stop = new AbortController();
  const { pollStudio } = await import("../src/studio/bridge.ts");
  const { handleChannel } = await import("../src/orchestrator/channel.ts");
  const { asProblem } = await import("../src/orchestrator/problems.ts");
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
  writeFileSync(config, JSON.stringify({ origin, backlog: "PLAN", epic: epic.key, repository: "demo", credential }));
  const db = openMarkdownBase(dir);
  const task = item(4);
  let visible = false;
  let passes = 0;
  let first!: () => void;
  const completed = new Promise<void>(resolve => { first = resolve; });
  const stop = new AbortController();
  t.after(() => stop.abort());
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const { pollStudio } = await import("../src/studio/bridge.ts");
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
  const id = db.importStudioTicket({ origin, id: task.id, key: task.key, backlog: "PLAN" },
    { title: task.title, description: task.description, repositories: [{ name: "demo", base: "trunk" }] });
  const path = join(dir, id, "ticket.md");
  writeFileSync(path, "unreadable");
  assert.match((await run()).problems.join(" "), /Studio receipt/);
  rmSync(path);
  const { problems } = await run();
  assert.doesNotMatch(problems.join(" "), /Studio receipt/);
  assert.equal((await db.getTicket({ id })).title, task.title);
});

test("tasks of every epic of the backlog are imported, from paginated epic summaries, without reading an epic's detail", async t => {
  const other = { ...epic, id: randomUUID(), key: "PLAN-20" };
  const task = item(3), sibling = { ...item(4), parentId: other.id }, orphan = { ...item(5), parentId: null };
  const { run, db, requests } = fixture(t, url => {
    if (url.pathname.endsWith("/" + epic.key)) return json({ item: { ...epic, comments: ["x".repeat(1_100_000)] } });
    if (url.searchParams.get("type") === "epic") {
      assert.equal(url.searchParams.get("q"), null);
      assert.equal(url.searchParams.get("backlog"), "PLAN");
      return url.searchParams.has("cursor") ? json({ items: [epic], nextCursor: null })
        : json({ items: [other], nextCursor: "more-epics" });
    }
    if (url.pathname.endsWith("/items")) return json({ items: [task, sibling, orphan], nextCursor: null });
    return json({ item: [task, sibling, orphan].find(x => url.pathname.endsWith("/" + x.key)) });
  });
  assert.deepEqual((await run()).problems, []);
  assert.deepEqual((await db.listTickets({})).tickets.map(x => x.title).sort(), ["Tâche 3", "Tâche 4"]);
  assert.ok(!requests.includes("/api/v1/items/" + epic.key));
});

test("the configured epic must be among the backlog's epics", async t => {
  const { run, db } = fixture(t, url => {
    if (url.searchParams.get("type") === "epic") return json({ items: [{ ...epic, id: randomUUID(), key: "PLAN-20" }], nextCursor: null });
    return json({ items: [item(3)], nextCursor: null });
  });
  assert.match((await run()).problems.join(" "), /epic not found in the configured backlog/);
  assert.equal((await db.listTickets({})).tickets.length, 0);
});

test("moving or completing a task after import leaves the forge ticket alone", async t => {
  const moved = item(3), completed = item(4);
  const done = { ...item(5), status: { category: "done" } };
  const changed = item(6), finished = item(7);
  const wrongBacklog = { ...item(8), parentId: null, backlog: { ...backlog, id: randomUUID() } };
  const tasks = [moved, completed, done, changed, finished, wrongBacklog];
  const { db, run, requests } = fixture(t, url => {
    if (url.searchParams.get("type") === "epic") return json({ items: [epic], nextCursor: null });
    if (url.pathname.endsWith("/items")) return json({ items: tasks, nextCursor: null });
    const task = tasks.find(x => url.pathname.endsWith("/" + x.key));
    if (task === changed) return json({ item: { ...changed, parentId: null } });
    if (task === finished) return json({ item: { ...finished, status: { category: "done" } } });
    return json({ item: task });
  });
  const first = await run();
  assert.equal(first.problems.length, 1);
  assert.match(first.problems[0]!, /PLAN-8.*identity/);
  // The runtime's own copy, its date included: what the Studio says of the task (the studio- lines) follows it beside.
  const own = async () => (await db.listTickets({})).tickets.map(({ studio: _studio, ...mine }) => mine);
  const original = await own();
  assert.deepEqual(original.map(x => x.title).sort(), [moved.title, completed.title]);
  moved.parentId = randomUUID();
  completed.status.category = "done";
  assert.deepEqual((await run()).problems, first.problems);
  assert.deepEqual(await own(), original);
  assert.equal((await db.listTickets({})).tickets.find(x => x.title === completed.title)!.studio!.status!.category, "done");
  assert.ok(!requests.includes("/api/v1/items/" + done.key));
});

test("a mixed-origin base stops every import before receipt repair and recovers when corrected", async t => {
  const task = item(5);
  const { db, run, requests, dir } = fixture(t, url => {
    if (url.searchParams.get("type") === "epic") return json({ items: [epic], nextCursor: null });
    if (url.pathname.endsWith("/items")) return json({ items: [task], nextCursor: null });
    return json({ item: task });
  });
  const draft = { title: "Existing", description: "", repositories: [] };
  const other = db.importStudioTicket({ origin: "https://old.example", backlog: backlog.key, id: randomUUID(), key: "PLAN-3" }, draft);
  rmSync(join(dir, ".studio-imports"), { recursive: true });
  // Copie d’un autre hôte, arrivée avec ses tickets des deux origines.
  const same = await db.createTicket(draft);
  const path = join(dir, same.id, "ticket.md");
  writeFileSync(path, readFileSync(path, "utf8").replace("\n---\n",
    `\nstudio-origin: ${origin}\nstudio-id: ${randomUUID()}\nstudio-backlog: ${backlog.key}\nstudio-key: PLAN-4\n---\n`));
  assert.match((await run()).problems.join(" "), /different Studio origin/i);
  assert.deepEqual(requests, []);
  assert.equal(existsSync(join(dir, ".studio-imports")), false);
  assert.equal((await db.listTickets({})).tickets.length, 2);
  rmSync(join(dir, other), { recursive: true });
  assert.deepEqual((await run()).problems, []);
  assert.equal((await db.listTickets({})).tickets.length, 2);
});

test("extreme Retry-After is capped at one hour and the quota remains visible", async t => {
  for (const seconds of ["999999999", "9".repeat(100)]) {
    const { run } = fixture(t, () => new Response(null, { status: 429, headers: { "Retry-After": seconds } }));
    const result = await run();
    assert.equal(result.retryAfterMs, 3_600_000);
    assert.match(result.problems.join(" "), /rate limit.*3600 seconds/i);
  }
});

test("the page budget spans poll iterations even if every cursor is distinct", async t => {
  let pages = 0;
  const { run } = fixture(t, () => json({ items: [], nextCursor: String(++pages) }));
  for (let i = 0; i < 30; i++) {
    const result = await run();
    if (result.problems.length) {
      assert.match(result.problems.join(" "), /page limit/i);
      return;
    }
  }
  assert.fail("unbounded pagination");
});

test("an HTTP redirect is diagnosed without requesting or exposing its destination", async t => {
  const { run, requests } = fixture(t, () => new Response(null, { status: 302, headers: { location: "https://private.example/" } }));
  const text = (await run()).problems.join(" ");
  assert.match(text, /redirect/i);
  assert.doesNotMatch(text, /private\.example/);
  assert.equal(requests.length, 1);
});

test("an unexpected publication error is logged, exposed, and retried by the Studio loop", async t => {
  const { db, dir, credential } = fixture(t, () => json({}));
  const config = join(dir, "studio.json");
  writeFileSync(config, JSON.stringify({ origin, backlog: backlog.key, epic: epic.key, repository: "demo", credential }));
  const { pollStudio } = await import("../src/studio/bridge.ts");
  const stop = new AbortController();
  t.after(() => stop.abort());
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const logs = t.mock.method(console, "error", () => {});
  const published: string[][] = [];
  let notify!: () => void;
  const notified = new Promise<void>(resolve => { notify = resolve; });
  const polling = pollStudio(config, db, async () => ({ present: true, base: "main" }), stop.signal, problems => {
    published.push(problems);
    if (published.length === 1) throw new Error("PRIVATE-DETAIL");
    if (published.length === 2) notify();
    else stop.abort();
  }, async input => json({ items: new URL(String(input)).searchParams.get("type") === "epic" ? [epic] : [], nextCursor: null }));
  await Promise.race([notified, polling]);
  assert.match(published[1]!.join(" "), /unexpected.*retry/i);
  assert.match(JSON.stringify(logs.mock.calls.map(c => c.arguments)), /unexpected.*retry/i);
  assert.doesNotMatch(JSON.stringify([published, logs.mock.calls.map(c => c.arguments)]), /PRIVATE-DETAIL/);
  t.mock.timers.tick(20_000);
  await polling;
  assert.deepEqual(published.at(-1), []);
});

test("a paused scan rechecks local provenance before resuming a rate-limited task", async t => {
  const task = item(9);
  let pause = true;
  const { run, db } = fixture(t, url => {
    if (url.searchParams.get("type") === "epic") return json({ items: [epic], nextCursor: null });
    if (url.pathname.endsWith("/items")) return json({ items: [task], nextCursor: null });
    if (pause) {
      pause = false;
      return new Response(null, { status: 429, headers: { "Retry-After": "30" } });
    }
    return json({ item: task });
  });
  assert.equal((await run()).retryAfterMs, 30_000);
  db.importStudioTicket({ origin: "https://other.example", backlog: backlog.key, key: task.key, id: task.id },
    { title: "Restored while paused", description: "", repositories: [] });
  assert.match((await run()).problems.join(" "), /different Studio origin/);
  assert.equal((await db.listTickets({})).tickets.length, 1);
});

test("tickets restored during a Studio detail request are checked at publication", async t => {
  for (const restoredOrigin of [origin, "https://old.example"]) {
    const task = item(3);
    const { db, run, dir } = fixture(t, url => {
      if (url.searchParams.get("type") === "epic") return json({ items: [epic], nextCursor: null });
      if (url.pathname.endsWith("/items")) return json({ items: [task], nextCursor: null });
      db.importStudioTicket({ origin: restoredOrigin, backlog: backlog.key, key: task.key, id: task.id },
        { title: "Local version", description: "", repositories: [] });
      rmSync(join(dir, ".studio-imports"), { recursive: true });
      return json({ item: task });
    });
    const { problems } = await run();
    if (restoredOrigin === origin) assert.deepEqual(problems, []);
    else assert.match(problems.join(" "), /different Studio origin/);
    assert.deepEqual((await db.listTickets({})).tickets.map(t => [t.id, t.title]), [["T-1", "Local version"]]);
  }
});

test("a receipt restored during a request cannot publish over a conflicting base", async t => {
  for (const restoredOrigin of [origin, "https://different.example"]) {
    const task = item(3);
    const { db, run, dir } = fixture(t, url => {
      if (url.searchParams.get("type") === "epic") return json({ items: [epic], nextCursor: null });
      if (!url.pathname.endsWith("/items")) return json({ item: task });
      const id = db.importStudioTicket({ origin, backlog: backlog.key, key: task.key, id: task.id },
        { title: "Pending", description: "", repositories: [] });
      const pending = join(dir, id, "ticket.md");
      const restored = readFileSync(pending, "utf8").replace("id: " + id, "id: T-2").replace(origin, restoredOrigin);
      rmSync(pending);
      mkdirSync(join(dir, "T-2"));
      writeFileSync(join(dir, "T-2", "ticket.md"), restored);
      return json({ items: [task], nextCursor: null });
    });
    const { problems } = await run();
    assert.equal(existsSync(join(dir, "T-1", "ticket.md")), false);
    assert.deepEqual((await db.listTickets({})).tickets.map(x => x.id), ["T-2"]);
    assert.match(problems.join(" "), restoredOrigin === origin ? /receipt/i : /different Studio origin/);
  }
});

test("a pass asked for (forge start) runs at once, without waiting for the poller's turn, and says when it is done", async t => {
  const dir = mkdtempSync(join(tmpdir(), "studio-demand-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const credential = join(dir, ".token");
  writeFileSync(credential, randomUUID(), { mode: 0o600 });
  const config = join(dir, "studio.json");
  writeFileSync(config, JSON.stringify({ origin, backlog: "PLAN", epic: epic.key, repository: "demo", credential }));
  const db = openMarkdownBase(dir);
  const task = item(4);
  let visible = false;
  let first!: () => void;
  const completed = new Promise<void>(resolve => { first = resolve; });
  const stop = new AbortController();
  t.after(() => stop.abort());
  const { pollStudio, StudioDemand } = await import("../src/studio/bridge.ts");
  const demand = new StudioDemand();
  const polling = pollStudio(config, db, async () => ({ present: true, base: "trunk" }), stop.signal, () => first(), async url => {
    if (new URL(String(url)).searchParams.get("type") === "epic") return json({ items: [epic], nextCursor: null });
    if (new URL(String(url)).pathname.endsWith("/items")) return json({ items: visible ? [task] : [], nextCursor: null });
    return json({ item: task });
  }, undefined, demand);
  await completed;
  visible = true;
  // The poller would come back in 20 seconds: the request is served well before.
  assert.deepEqual(await demand.request(5_000), { done: true, problems: [] });
  assert.equal((await db.listTickets({})).tickets[0]?.title, task.title);
  stop.abort();
  await polling;
});

test("the sprint and the rank follow the task at each pass, done or not, and empty lines say none", async t => {
  const sprint = { id: randomUUID(), name: "Sprint 12", state: "active" };
  let task: Record<string, unknown> = { ...item(3), sprint, rank: "0|hzzzzz:" };
  const old = item(4);
  const { db, run, dir } = fixture(t, url => {
    if (url.searchParams.get("type") === "epic") return json({ items: [epic], nextCursor: null });
    if (url.pathname === "/api/v1/items") return json({ items: [task, old], nextCursor: null });
    return json({ item: url.pathname.endsWith("/PLAN-3") ? task : old });
  });
  assert.deepEqual((await run()).problems, []);
  const find = async (title: string) => (await db.listTickets({})).tickets.find(x => x.title === title)!;
  const first = await find("Tâche 3");
  assert.deepEqual([first.sprint, first.rank], [{ name: "Sprint 12", state: "active" }, "0|hzzzzz:"]);
  const older = await find("Tâche 4");
  // The Studio writes every key, empty when it has nothing to say: outside a sprint and without a rank.
  assert.deepEqual([older.sprint, older.rank], [null, null]);

  // Moved out of the sprint and down the backlog, then closed: the ticket follows.
  task = { ...task, sprint: null, rank: "0|i00000:", status: { category: "done" } };
  assert.deepEqual((await run()).problems, []);
  const moved = await find("Tâche 3");
  assert.deepEqual([moved.sprint, moved.rank], [null, "0|i00000:"]);
  const file = join(dir, moved.id, "ticket.md");
  const before = readFileSync(file, "utf8");
  assert.match(before, /^studio-sprint: $/m);
  await run();
  assert.equal(readFileSync(file, "utf8"), before);

  // A sprint name that is not one line is a problem of that task, never written.
  task = { ...task, sprint: { ...sprint, name: "a\nb" } };
  assert.match((await run()).problems.join("\n"), /PLAN-3: invalid sprint or rank/);
  assert.equal(readFileSync(file, "utf8"), before);
});

test("a task seen again under another key (backlog renamed) updates the recorded key, and a pending send goes to the new key", async t => {
  let task: Record<string, unknown> = item(3);
  const { db, run, dir } = fixture(t, url => {
    if (url.searchParams.get("type") === "epic") return json({ items: [epic], nextCursor: null });
    if (url.pathname === "/api/v1/items") return json({ items: [task], nextCursor: null });
    return json({ item: task });
  });
  assert.deepEqual((await run()).problems, []);
  const [{ ticket, source }] = db.studioTargets(origin);
  assert.equal(source.key, "PLAN-3");

  task = { ...task, key: "PLAN-30" };
  assert.deepEqual((await run()).problems, []);
  const [after] = db.studioTargets(origin);
  assert.equal(after!.ticket, ticket);
  assert.equal(after!.source.key, "PLAN-30");
  assert.match(readFileSync(join(dir, ticket, "ticket.md"), "utf8"), /^studio-key: PLAN-30$/m);
  db.assertStudioTarget(ticket, after!.source);

  // A report that waited for the old key goes out to the new one.
  const queue = new AgentRunQueue(join(dir, "studio-agent-runs"));
  queue.add(ticket, { externalId: "r1" } as never, "1");
  const urls: string[] = [];
  const credential = join(dir, ".credential");
  const report = createAgentRunReport({ origin, backlog: "PLAN", epic: epic.key, repository: "demo", credential }, db, queue,
    (async (u: URL) => { urls.push(String(u)); return Response.json({ agentRun: { id: "r" }, replayed: false }, { status: 201 }); }) as typeof fetch, () => {});
  await report();
  assert.deepEqual(urls, [origin + "/api/v1/items/PLAN-30/agent-runs"]);
});
