import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
    backlog, status: statuses[0], comments: [] as { id: string; body: string; deletedAt: null }[] });
  const items = [task(3), task(4)];
  const db = openMarkdownBase(dir, { studio: true });
  const draft = { title: "Task", description: "", repositories: [{ name: "demo", base: "trunk" }] };
  const ids = items.map(it => db.importStudioTicket({ ...settings, key: it.key, id: it.id }, draft));
  const calls: string[] = [];
  const fake = { failure: 0, lost: "", moved: false, large: false };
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
    const data = await req.json() as Record<string, string>;
    if (req.method === "PATCH") {
      const target = statuses.find(s => s.id === data.statusId);
      assert.ok(target);
      it.status = target;
      if (fake.lost === "patch") { fake.lost = ""; throw Error(secret); }
      return Response.json({ item: it });
    }
    assert.ok(url.pathname.endsWith("/comments") && req.method === "POST");
    assert.equal(data.body, data.body.trim());
    assert.ok(data.body.length <= 5000 && !data.body.includes(secret));
    assert.equal(req.headers.get("idempotency-key"), null);
    const comment = { id: randomUUID(), body: data.body, deletedAt: null };
    it.comments.push(comment);
    if (fake.lost === "comment") { fake.lost = ""; throw Error(secret); }
    return Response.json({ comment }, { status: 201 });
  };
  const publish = () => createStudioPublish(settings, openMarkdownBase(dir, { studio: true }), send)();
  return { dir, db, ids, items, statuses, calls, fake, draft, publish, secret, settings };
}

test("all offline transitions and Pilot answers reach Studio in order, once after restarts and racing publishers", async t => {
  const { db, ids: [id], items: [item], fake, draft, publish, calls, dir } = fixture(t);
  const local = await db.createTicket(draft);
  await db.setTicketStatus({ id: local.id, status: "dev" });
  await db.setTicketStatus({ id, status: "dev" });
  const q = await db.openRequest({ ticket: id, text: "  Quel fichier ?\n", context: "Choix du format", recommended: "docs/spec.md" });
  for (const text of ["  Premier choix.\n", "  Second choix.\n"]) await db.answerRequest({ ticket: id, id: q.id, text });
  await db.setTicketStatus({ id, status: "qa" });
  const sub = await db.createSubtask({ ticket: id, repository: "demo", position: 1, rank: 1, kind: "implementation", title: "Work", text: "" });
  await db.setSubtaskLinks({ id: sub.id, branch: "agent/" + sub.id, pr: "https://github.com/example/demo/pull/42" });
  await db.setTicketStatus({ id, status: "done" });
  fake.failure = 403;
  assert.match((await publish()).problems.join(" "), /access|permission|write/i);
  fake.failure = 0;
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
  assert.equal(calls.filter(c => c === "PATCH /api/v1/items/PLAN-3").length, 2);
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
    const db = openMarkdownBase(process.argv[1], { studio: true });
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
  await db.setTicketStatus({ id: ticket, status: "spec" });
  await db.openRequest({ ticket, text: "Faut-il conserver docs/spec.md ?" });
  await db.answerRequest({ ticket, id: "1", text: "Oui." });
  await db.setTicketStatus({ id: ticket, status: "human-review" });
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

test("a process killed between answer text and metadata recovers that revision before the following one", async t => {
  const { dir, db, ids: [ticket], items: [item], publish } = fixture(t);
  await db.openRequest({ ticket, text: "Quelle couleur ?" });
  await db.answerRequest({ ticket, id: "1", text: "Bleu" });
  const child = `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      rename(from, to);
      if (to.endsWith("/1.answer.md")) process.kill(process.pid, "SIGKILL");
    };
    syncBuiltinESMExports();
    const { openMarkdownBase } = await import("./cli/lib/tickets/markdown-base.ts");
    await openMarkdownBase(process.argv[1], { studio: true }).answerRequest({ ticket: process.argv[2], id: "1", text: "Vert" });
  `;
  await assert.rejects(promisify(execFile)(process.execPath, ["--input-type=module", "-e", child, dir, ticket]), { signal: "SIGKILL" });
  await db.answerRequest({ ticket, id: "1", text: "Violet" });
  assert.deepEqual((await publish()).problems, []);
  assert.deepEqual(item.comments.slice(2).map(c => c.body.split("\n\n").slice(0, 2).join(" ")), [
    "Forge · T-1 · Réponse à la demande 1 · version 1 Bleu",
    "Forge · T-1 · Réponse à la demande 1 · version 2 Vert",
    "Forge · T-1 · Réponse à la demande 1 · version 3 Violet",
  ]);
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
