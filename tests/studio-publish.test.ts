import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, statSync, utimesSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { openMarkdownBase } from "../cli/lib/tickets/markdown-base.ts";
import { createStudioPublish } from "../cli/lib/orchestrator/studio-publish.ts";

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "forge-publish-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const credential = join(dir, ".token");
  const secret = randomUUID();
  writeFileSync(credential, secret, { mode: 0o600 });
  const settings = { origin: "https://studio.example", backlog: "PLAN", epic: "PLAN-2", repository: "demo", credential };
  const backlog = { key: "PLAN", id: randomUUID() };
  const epic = { id: randomUUID(), key: settings.epic, backlog, type: "epic" };
  const statuses = ["todo", "in_progress", "done"].map((category, order) => ({ category, order, id: randomUUID() }));
  const task = (n: number) => ({ id: randomUUID(), key: "PLAN-" + n, type: "tache", parentId: epic.id, parent: epic,
    backlog, status: statuses[0], activities: [] as string[], comments: [] as { id: string; body: string; deletedAt: null }[] });
  const items = [task(3), task(4)];
  const db = openMarkdownBase(dir);
  const draft = { title: "Task", description: "", repositories: [{ name: "demo", base: "trunk" }] };
  const ids = items.map(it => db.importStudioTicket({ ...settings, key: it.key, id: it.id }, draft));
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const calls: string[] = [];
  const fake = { failure: 0, lost: "", moved: false, large: false, writeFailure: 0, delayed: "" };
  const send: typeof fetch = async (input, init) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    assert.equal(url.origin, settings.origin);
    assert.equal(req.redirect, "manual");
    assert.equal(req.headers.get("authorization"), "Bearer " + secret);
    assert.ok(!url.href.includes(secret));
    calls.push(req.method + " " + url.pathname);
    if (fake.failure === -1) throw Error(secret);
    if (fake.failure === 302) return new Response(null, { status: 302, headers: { location: "https://elsewhere.example/" } });
    if (fake.failure) return new Response(secret, { status: fake.failure, headers: { "Retry-After": "3600" } });
    if (url.pathname.endsWith("/statuses")) return Response.json({ statuses });
    if (url.pathname.endsWith("/items") && req.method === "GET") return Response.json({ items: [epic], nextCursor: null });
    const it = items.find(it => url.pathname.split("/").includes(it.key));
    if (!it) return Response.json({}, { status: 404 });
    if (req.method === "GET") return Response.json({ item: { ...it, parentId: fake.moved && it === items[0] ? randomUUID() : it.parentId,
      description: fake.large ? "x".repeat(1_100_000) : "" } });
    if (fake.writeFailure) return new Response(null, { status: fake.writeFailure });
    const data = await req.json() as Record<string, string>;
    if (req.method === "PATCH") {
      const target = statuses.find(s => s.id === data.statusId);
      assert.ok(target);
      it.status = target;
      it.activities.push(target.category);
      if (fake.lost === "patch") { fake.lost = ""; throw Error(secret); }
      return Response.json({ item: it });
    }
    assert.ok(url.pathname.endsWith("/comments") && req.method === "POST");
    assert.equal(data.body, data.body.trim());
    assert.ok(data.body.length <= 5000 && !data.body.includes(secret));
    assert.equal(req.headers.get("idempotency-key"), null);
    const comment = { id: randomUUID(), body: data.body.trim(), deletedAt: null };
    if (it === items[0] && fake.lost === "delayed") { fake.lost = ""; fake.delayed = comment.body; throw Error(secret); }
    it.comments.push(comment);
    if (fake.lost === "comment") { fake.lost = ""; throw Error(secret); }
    return Response.json({ comment }, { status: 201 });
  };
  const run = createStudioPublish(settings, db, send);
  const publish = (advance = 3_600_001) => { now += advance; return run(); };
  return { dir, db, ids, items, statuses, calls, fake, draft, publish, secret, settings, send };
}

test("all observed transitions and Pilot answers reach Studio in order, once after restarts and racing publishers", async t => {
  const { db, ids: [id], items: [item], fake, draft, publish, calls, dir } = fixture(t);
  const local = await db.createTicket(draft);
  await db.setTicketStatus({ id: local.id, status: "dev" });
  await publish();
  fake.writeFailure = 403;
  await db.setTicketStatus({ id, status: "dev" });
  const q = await db.openRequest({ ticket: id, text: "  Quel fichier ?\n", context: "Choix du format", recommended: "docs/spec.md" });
  for (const text of ["  Premier choix.\n", "  Second choix.\n"]) {
    await db.answerRequest({ ticket: id, id: q.id, text });
    await publish();
  }
  await db.setTicketStatus({ id, status: "qa" });
  await publish();
  const sub = await db.createSubtask({ ticket: id, repository: "demo", position: 1, rank: 1, kind: "implementation", title: "Work", text: "" });
  await db.setSubtaskLinks({ id: sub.id, branch: "agent/" + sub.id, pr: "https://github.com/example/demo/pull/42" });
  await db.setTicketStatus({ id, status: "done" });
  assert.match((await publish()).problems.join(" "), /access|permission|write/i);
  fake.writeFailure = 0;
  fake.lost = "comment";
  assert.ok((await publish()).problems.length);
  fake.lost = "patch";
  await Promise.all([publish(), publish()]);
  for (let i = 0; i < 4; i++) await publish();
  const history = item.comments.map(c => c.body);
  assert.equal(history.length, 7);
  assert.ok(history[2].includes("  Quel fichier ?\n") && history[2].includes("Choix du format") && history[2].includes("docs/spec.md"));
  assert.ok(history[3].includes("  Premier choix.\n") && history[4].includes("  Second choix.\n"));
  assert.ok(history[5].includes("qa") && history[6].includes("agent/" + sub.id) && history[6].includes("/pull/42"));
  assert.equal(item.status?.category, "done");
  assert.deepEqual(item.activities, ["in_progress", "done"]);
  assert.equal(readFileSync(join(dir, id, "requests/1.answer.md"), "utf8"), "  Second choix.\n");
});

test("outages, rate limits and unreadable receipts keep work pending without disclosing data", async t => {
  const { db, ids: [id], items: [it], publish, fake, secret } = fixture(t);
  const long = "😀".repeat(2600);
  await db.openRequest({ ticket: id, text: long });
  await db.openRequest({ ticket: id, text: "Authorization: Bearer " + secret });
  await db.openRequest({ ticket: id, text: "Voir /private/example/on-host.txt" });
  for (const failure of [-1, 401, 403, 429, 502, 302]) {
    fake.failure = failure;
    const result = await publish();
    assert.ok(result.problems.length && !JSON.stringify(result).includes(secret));
    if (failure === 429) assert.equal(result.retryAfterMs, 3_600_000);
  }
  fake.failure = 0;
  fake.large = true;
  assert.ok((await publish()).problems.length);
  assert.equal(it.comments.length, 0);
  fake.large = false;
  await publish();
  assert.equal(it.comments.length, 4);
  assert.ok(it.comments[1].body.includes("😀") && !it.comments[1].body.includes("�"));
  assert.match(it.comments[1].body, /extrait|tronqu|suite|abrégé/i);
  assert.doesNotMatch(JSON.stringify(it.comments), /private\/example|Authorization/);
  assert.equal((await db.listRequests({ ticket: id }))[0].text, long);
});

test("one moved, deleted or replaced task does not prevent cancellation reaching another task", async t => {
  const { db, ids, items, publish, fake } = fixture(t);
  await db.setTicketStatus({ id: ids[1], status: "cancelled" });
  fake.moved = true;
  let issues = (await publish()).problems.join(" ");
  assert.ok(issues.includes(ids[0]));
  assert.equal(items[0].comments.length, 0);
  assert.match(items[1].comments.at(-1)!.body, /abandonné/i);
  fake.moved = false;
  const [removed] = items.splice(0, 1);
  assert.ok((await publish()).problems.length);
  items.unshift({ ...removed, id: randomUUID() });
  assert.ok((await publish()).problems.length);
  assert.equal(removed.comments.length, 0);
});

test("a disabled Markdown base creates no publication state even for an imported ticket", async t => {
  const { dir, ids: [id] } = fixture(t);
  const plain = openMarkdownBase(dir);
  await plain.setTicketStatus({ id, status: "qa" });
  assert.equal(existsSync(join(dir, ".studio-outbox")), false);
});

test("a killed publisher releases its lock and simultaneous processes recover the remote receipt", async t => {
  const { dir, items, db, ids: [ticket], settings } = fixture(t);
  await db.openRequest({ ticket, text: "Publier la demande ?" });
  const state = join(dir, "fake-studio.json");
  writeFileSync(state, JSON.stringify(items[0]));
  const worker = `
    import { openMarkdownBase } from "./cli/lib/tickets/markdown-base.ts";
    import { createStudioPublish } from "./cli/lib/orchestrator/studio-publish.ts";
    import { readFileSync, writeFileSync } from "node:fs";
    import { randomUUID } from "node:crypto";
    import { setTimeout } from "node:timers/promises";
    const db = openMarkdownBase(process.argv[1]);
    const run = createStudioPublish(JSON.parse(process.argv[2]), db, async (input, init) => {
      const path = new URL(input).pathname;
      const item = JSON.parse(readFileSync(process.argv[3], "utf8"));
      if (!path.split("/").includes(item.key)) return Response.json({}, {status:404});
      if (init.method !== "POST") return Response.json({ item });
      await setTimeout(25);
      const comment = {id: randomUUID(), body: JSON.parse(init.body).body, deletedAt: null};
      item.comments.push(comment);
      writeFileSync(process.argv[3], JSON.stringify(item));
      if (process.argv[4] === "kill") process.kill(process.pid, "SIGKILL");
      return Response.json({comment}, {status:201});
    });
    await run();
  `;
  const start = (mode: string) => promisify(execFile)(process.execPath,
    ["--input-type=module", "-e", worker, dir, JSON.stringify(settings), state, mode]);
  await assert.rejects(start("kill"), { signal: "SIGKILL" });
  await Promise.all([start("recover"), start("recover")]);
  const result = JSON.parse(readFileSync(state, "utf8")).comments as { body: string }[];
  assert.equal(result.length, 2);
  assert.match(result[0].body, /todo/);
  assert.match(result[1].body, /Publier la demande/);
});

test("missing status category preserves the exact phase and a stand-alone answer quotes its question", async t => {
  const { db, ids: [ticket], items: [item], statuses, publish } = fixture(t);
  statuses.splice(1, 1);
  await publish();
  await db.setTicketStatus({ id: ticket, status: "spec" });
  await db.openRequest({ ticket, text: "Faut-il conserver docs/spec.md ?" });
  await db.answerRequest({ ticket, id: "1", text: "Oui." });
  await publish();
  await db.setTicketStatus({ id: ticket, status: "human-review" });
  await publish();
  await db.setTicketStatus({ id: ticket, status: "pr-review" });
  assert.deepEqual((await publish()).problems, []);
  assert.deepEqual(item.status?.category, "todo");
  assert.match(item.comments[3].body, /Oui\.[\s\S]*Faut-il conserver docs\/spec.md/);
  assert.match(item.comments[5].body, /pr-review/);
});

test("the orchestrator tries to publish a legacy ticket and reports missing write access in forge tickets", async t => {
  const { db, dir, settings, items: [item], ids: [ticket] } = fixture(t);
  const legacy = openMarkdownBase(dir);
  await legacy.setTicketStatus({ id: ticket, status: "dev" });
  await legacy.openRequest({ ticket, text: "Une demande historique" });
  const config = join(dir, "settings.json");
  writeFileSync(config, JSON.stringify(settings));
  const { pollStudio } = await import("../cli/lib/orchestrator/studio.ts");
  const { handleChannel } = await import("../cli/lib/orchestrator/channel.ts");
  const { asProblem } = await import("../cli/lib/orchestrator/problems.ts");
  const stop = new AbortController();
  let issues: string[] = [];
  await pollStudio(config, db, async () => ({ base: "main", present: true }), stop.signal, lines => {
    issues = lines;
    stop.abort();
  }, async (input, init) => {
    const url = new URL(String(input));
    if (url.searchParams.get("type") === "epic") return Response.json({ items: [], nextCursor: null });
    if (url.pathname.endsWith("/statuses")) return Response.json({ statuses: [] });
    if (url.pathname.split("/").includes(item.key) && init?.method !== "POST") return Response.json({ item });
    return new Response(null, { status: 403 });
  });
  const result = await handleChannel({ tickets: db, problems: () => issues.map(line => asProblem(line, "studio-import")), log: () => {} },
    '{"op":"tickets"}');
  assert.match(JSON.stringify(result), /Studio publication.*write scope/);
  assert.ok(JSON.stringify(result).includes("studio-import"));
});

test("a foreign-origin ticket restored during a GET suspends outbound writes", async t => {
  const { db, dir, ids: [ticket], draft, settings, items: [item] } = fixture(t);
  await db.openRequest({ ticket, text: "Demande en attente" });
  let writes = 0;
  const publish = createStudioPublish(settings, db, async (input, init) => {
    if (init?.method === "POST") {
      writes++;
      const { body } = JSON.parse(String(init.body));
      return Response.json({ comment: { id: randomUUID(), body } }, { status: 201 });
    }
    const local = await db.createTicket(draft);
    const path = join(dir, local.id, "ticket.md");
    writeFileSync(path, readFileSync(path, "utf8").replace("\n\n", "\nstudio-origin: https://other.example\n\n"));
    return Response.json({ item });
  });
  assert.ok((await publish()).problems.length);
  assert.equal(writes, 0);
});

test("private question fields are withheld as a whole before truncation, while repository-relative paths remain readable", async t => {
  const { db, ids: [ticket], items: [item], publish } = fixture(t);
  for (const text of [
    JSON.stringify({ token: randomUUID() }), "Données de test " + "a".repeat(5200) + " password=private-value",
    "Exporter ?\nDEBUG payload follows", "Lire $HOME/.config/demo", "Commande --input=/opt/demo/private.log",
    "Consulter les fichiers src/parser.ts et ./test/demo.ts.",
  ]) await db.openRequest({ ticket, text });
  await publish();
  for (const c of item.comments.slice(1, 6)) assert.match(c.body, /données privées/);
  assert.match(item.comments[6].body, /src\/parser.ts et .\/test\/demo.ts/);
});

function journals(dir: string) {
  const root = join(dir, ".studio-outbox");
  return readdirSync(root, { recursive: true, encoding: "utf8" }).filter(p => p.endsWith("events.sqlite")).sort().map(p => join(root, p));
}

test("a corrupt or busy publication database leaves forge writes and other tickets available", async t => {
  const { dir, db, ids, publish } = fixture(t);
  await publish();
  const [first, second] = journals(dir);
  writeFileSync(first, "invalid sqlite database");
  const lock = new DatabaseSync(second);
  lock.exec("BEGIN IMMEDIATE");
  try {
    const start = performance.now();
    for (const id of ids) {
      await db.setTicketStatus({ id, status: "dev" });
      const q = await db.openRequest({ ticket: id, text: "Quel format ?" });
      await db.answerRequest({ ticket: id, id: q.id, text: "Texte" });
    }
    assert.ok((await publish()).problems.length >= 2);
    assert.ok(performance.now() - start < 1500);
    assert.ok(journals(dir).every(path => ids.some(id => path.split("/").includes(id))));
    for (const path of journals(dir)) {
      const parent = join(path, "..");
      assert.equal(statSync(parent).mode & 0o050, 0o050);
    }
  } finally { lock.close(); }
});

test("initial observation and a human closure never move a Studio task backwards", async t => {
  const { db, ids, items, statuses, calls, publish } = fixture(t);
  items[0].status = statuses[1];
  await db.setTicketStatus({ id: ids[1], status: "done" });
  await publish();
  assert.equal(calls.filter(c => c.startsWith("PATCH")).length, 0);
  items[0].status = statuses[2];
  await db.setTicketStatus({ id: ids[0], status: "dev" });
  await publish();
  assert.equal(items[0].status.category, "done");
  assert.match(items[0].comments.at(-1)!.body, /dev/);
});

test("ambiguous POST waits a pass and rereads the exact receipt before advancing", async t => {
  const { db, ids: [id], items: [item], fake, calls, publish } = fixture(t);
  await db.openRequest({ ticket: id, text: "Quel chemin ?" });
  fake.lost = "delayed";
  await publish();
  const posts = () => calls.filter(c => c === "POST /api/v1/items/PLAN-3/comments").length;
  assert.equal(posts(), 1);
  const saved = fake.delayed;
  const marker = saved.split("\n").at(-1)!;
  item.comments.push({ id: randomUUID(), body: "Copie de marqueur\n\n" + marker, deletedAt: null });
  await publish();
  assert.equal(posts(), 1);
  item.comments.push({ id: randomUUID(), body: saved, deletedAt: null });
  await publish();
  assert.equal(posts(), 2);
  assert.match(item.comments.at(-1)!.body, /Quel chemin/);
});

test("missing remote receipts are retried only after a confirmation pass", async t => {
  const { fake, items: [item], publish } = fixture(t);
  fake.lost = "delayed";
  await publish();
  await publish();
  assert.equal(item.comments.length, 0);
  await publish();
  assert.equal(item.comments[0].body, fake.delayed);
});

test("write access denial stops the pass and a missing ticket backs off independently", async t => {
  const { fake, calls, publish, items } = fixture(t);
  fake.writeFailure = 403;
  await publish();
  assert.equal(calls.filter(c => c.startsWith("POST")).length, 1);
  const before = calls.length;
  await publish(1000);
  assert.equal(calls.length, before);
  fake.writeFailure = 0;
  items.splice(0, 1);
  await publish();
  const gets = calls.filter(c => c.endsWith("/PLAN-3")).length;
  await publish(10_000);
  assert.equal(calls.filter(c => c.endsWith("/PLAN-3")).length, gets);
  assert.ok(items[0].comments.length);
});

test("a permanently rejected event or oversized detail is abandoned with a visible durable diagnostic", async t => {
  for (const kind of ["oversize", "rejected"]) {
    const { fake, items, db, settings, send, publish } = fixture(t);
    fake.large = kind === "oversize";
    fake.writeFailure = kind === "rejected" ? 400 : 0;
    let issues: string[] = [];
    for (let i = 0; i < 4; i++) issues = (await publish()).problems;
    assert.match(issues.join(" "), /abandon|skipped/i);
    fake.large = false;
    fake.writeFailure = 0;
    assert.match((await createStudioPublish(settings, db, send)()).problems.join(" "), /abandon|skipped/i);
    assert.equal(items[0].comments.length, 0);
    await db.openRequest({ ticket: "T-1", text: "Événement suivant" });
    await publish();
    assert.match(items[0].comments[0].body, /Événement suivant/);
  }
});

test("manual answer files are published in modification-time order", async t => {
  const { dir, db, ids: [ticket], items: [item], publish } = fixture(t);
  for (const text of ["Une ?", "Deux ?"]) await db.openRequest({ ticket, text });
  await publish();
  for (const [id, delay] of [["1", 2], ["2", 1]] as const) {
    const path = join(dir, ticket, "requests", id + ".answer.md");
    writeFileSync(path, "Réponse " + id);
    utimesSync(path, new Date(Date.now() + delay * 1000), new Date(Date.now() + delay * 1000));
  }
  await publish();
  assert.match(item.comments.at(-2)!.body, /Réponse à la demande 2/);
  assert.match(item.comments.at(-1)!.body, /Réponse à la demande 1/);
});

test("privacy examples from review distinguish private values from team design questions", async t => {
  const { db, ids: [id], items: [item], publish } = fixture(t);
  const cases = [
    ["AWS_SECRET_ACCESS_KEY=private-value", true], ["STRIPE_SECRET_KEY=sk_live_abcdefgh12345", true],
    ["eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJkZW1vIn0.abcdefgh12345", true], ["glpat-abcdefgh12345", true],
    ["private_key: example-value", true], ["pwd=example-value", true], ["Cookie: session=example-value", true],
    ["dossier:/home/demo/x", true], ["[/tmp/demo]", true], ["</etc/demo>", true], ["«/Users/demo/.config»", true],
    ["npm ERR! build failed", true], ["fatal: repository missing", true],
    ["garder la route /login ?", false], ["/api/v1/items", false], ["Error handling in the client", false],
    ["Info sur la version", false], ["Quel token: JWT ou opaque ?", false], ["Mot de passe : 8 ou 12 caractères ?", false],
    ["basic auth pour l'instant", false], ["2026-01-01T10:00:00Z date prévue", false],
  ] as const;
  for (const [text] of cases) await db.openRequest({ ticket: id, text });
  for (let i = 0; i < 4; i++) await publish();
  for (const [index, [text, hide]] of cases.entries()) {
    const body = item.comments[index + 1].body;
    assert.equal(body.includes(text), !hide, text);
    assert.equal(body.includes("données privées"), hide, text);
  }
});

test("empty queues share the time budget and the next pass resumes at another ticket", async t => {
  const { db, settings, send, publish } = fixture(t);
  await publish();
  let ms = Date.now();
  t.mock.method(Date, "now", () => ms);
  const seen: string[] = [];
  const original = db.studioOutbox.bind(db);
  t.mock.method(db, "studioOutbox", (...[ticket, source]: Parameters<typeof db.studioOutbox>) => {
    seen.push(ticket);
    ms += 11_000;
    return original(ticket, source);
  });
  const run = createStudioPublish(settings, db, send);
  await run();
  assert.equal(seen.length, 1);
  await run();
  assert.deepEqual(seen, ["T-1", "T-2"]);
});

test("duplicate restored UUIDs cannot mix the local ticket histories", async t => {
  const { dir, db, ids: [ticket], items: [item], draft, publish } = fixture(t);
  const other = await db.createTicket(draft);
  const file = join(dir, other.id, "ticket.md");
  writeFileSync(file, readFileSync(join(dir, ticket, "ticket.md"), "utf8").replace("id: " + ticket, "id: " + other.id));
  await db.openRequest({ ticket: other.id, text: "Texte du doublon" });
  await db.openRequest({ ticket, text: "Question légitime" });
  assert.ok((await publish()).problems.length);
  rmSync(join(dir, other.id), { recursive: true });
  await publish();
  assert.match(item.comments.at(-1)!.body, /Question légitime/);
  assert.doesNotMatch(JSON.stringify(item.comments), /Texte du doublon/);
});

test("two writes between observations expose only the last phase and answer", async t => {
  const { db, ids: [id], items: [item], publish } = fixture(t);
  await publish();
  await db.setTicketStatus({ id, status: "dev" });
  await db.setTicketStatus({ id, status: "qa" });
  const q = await db.openRequest({ ticket: id, text: "Quel format ?" });
  await db.answerRequest({ ticket: id, id: q.id, text: "Premier" });
  await db.answerRequest({ ticket: id, id: q.id, text: "Dernier" });
  await publish();
  const text = item.comments.map(c => c.body).join("\n");
  assert.match(text, /Dernier/);
  assert.match(text, /\(qa\)/);
  assert.doesNotMatch(text, /Premier|\(dev\)/);
});
