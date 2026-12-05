import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, statSync, utimesSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { studioText } from "../cli/lib/tickets/studio-outbox.ts";
import { openMarkdownBase } from "../cli/lib/tickets/markdown-base.ts";
import { createStudioPublish } from "../cli/lib/orchestrator/studio-publish.ts";

function fixture(t: TestContext, size = 2) {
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
  const items = Array.from({ length: size }, (_, i) => task(3 + i));
  const db = openMarkdownBase(dir);
  const draft = { title: "Task", description: "", repositories: [{ name: "demo", base: "trunk" }] };
  const ids = items.map(it => db.importStudioTicket({ ...settings, key: it.key, id: it.id }, draft));
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const calls: string[] = [];
  const fake = { failure: 0, lost: "", moved: false, large: false, writeFailure: 0, delayed: "" };
  let intercept: ((req: Request, url: URL) => Response | undefined) | undefined;
  const send: typeof fetch = async (input, init) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    assert.equal(url.origin, settings.origin);
    assert.equal(req.redirect, "manual");
    assert.equal(req.headers.get("authorization"), "Bearer " + secret);
    assert.ok(!url.href.includes(secret));
    calls.push(req.method + " " + url.pathname);
    const custom = intercept?.(req, url);
    if (custom) return custom;
    if (fake.failure === -1) throw Error(secret);
    if (fake.failure === 302) return new Response(null, { status: 302, headers: { location: "https://elsewhere.example/" } });
    if (fake.failure) return new Response(secret, { status: fake.failure, headers: { "Retry-After": "3600" } });
    if (url.pathname.endsWith("/statuses")) return Response.json({ statuses });
    if (url.pathname.endsWith("/items") && req.method === "GET") return Response.json({ items: [epic], nextCursor: null });
    const it = items.find(it => url.pathname.split("/").includes(it.key));
    if (!it) return Response.json({}, { status: 404 });
    if (req.method === "GET") return Response.json({ item: { ...it, parentId: fake.moved && it === items[0] ? randomUUID() : it.parentId,
      description: fake.large ? "x".repeat(1_100_000) : "" } });
    if (fake.writeFailure) return Response.json({ type: "https://studio.example/problems/insufficient_scope" }, { status: fake.writeFailure });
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
  const publish = async (advance = 20_000) => {
    now += advance;
    const pass = await run();
    pass.afterReport?.();
    return pass;
  };
  return { dir, db, ids, items, statuses, calls, fake, draft, publish, secret, settings, send, intercept: (rule: typeof intercept) => { intercept = rule; } };
}

test("all observed transitions and Pilot answers reach Studio in order, once after restarts and racing publishers", async t => {
  const { db, ids: [id], items: [item], fake, draft, publish, calls, dir } = fixture(t);
  const local = await db.createTicket(draft);
  await db.setTicketStatus({ id: local.id, status: "dev" });
  await publish();
  fake.failure = 503;
  await db.setTicketStatus({ id, status: "dev" });
  const q = await db.openRequest({ ticket: id, text: "  Quel fichier ?\n", context: "Choix du format", recommended: "docs/spec.md" });
  // Fixer les dates de ce scénario : dev précède la question, même sur un FS à la milliseconde.
  const devAt = new Date(Date.parse(q.at) - 1000);
  utimesSync(join(dir, id, "ticket.md"), devAt, devAt);
  for (const text of ["  Premier choix.\n", "  Second choix.\n"]) {
    await db.answerRequest({ ticket: id, id: q.id, text });
    await publish();
  }
  await db.setTicketStatus({ id, status: "qa" });
  await publish();
  const sub = await db.createSubtask({ ticket: id, repository: "demo", position: 1, rank: 1, kind: "implementation", title: "Work", text: "" });
  await db.setSubtaskLinks({ id: sub.id, branch: "agent/" + sub.id, pr: "https://github.com/example/demo/pull/42" });
  await db.setTicketStatus({ id, status: "done" });
  assert.match((await publish()).problems.join(" "), /503/i);
  fake.failure = 0;
  fake.lost = "comment";
  assert.ok((await publish(160_000)).problems.length);
  fake.lost = "patch";
  await Promise.all([publish(), publish()]);
  for (let i = 0; i < 10; i++) await publish(80_000);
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
  for (const [failure, wait] of [[-1, 0], [401, 20_000], [403, 40_000], [429, 80_000], [502, 3_600_000], [302, 320_000]]) {
    fake.failure = failure;
    const result = await publish(wait);
    assert.ok(result.problems.length && !JSON.stringify(result).includes(secret));
    if (failure === 429) assert.equal(result.retryAfterMs, 3_600_000);
  }
  fake.failure = 0;
  fake.large = true;
  assert.ok((await publish(640_000)).problems.length);
  assert.equal(it.comments.length, 0);
  fake.large = false;
  await publish(1_280_000);
  assert.equal(it.comments.length, 4);
  assert.ok(it.comments[1].body.includes("😀") && !it.comments[1].body.includes("�"));
  assert.match(it.comments[1].body, /extrait|tronqu|suite|abrégé/i);
  assert.doesNotMatch(JSON.stringify(it.comments), /Authorization/);
  assert.match(it.comments[3].body, /\/private\/example\/on-host.txt/);
  assert.equal((await db.listRequests({ ticket: id }))[0].text, long);
});

test("one moved, deleted or replaced task does not prevent cancellation reaching another task", async t => {
  const { db, ids, items, publish, fake } = fixture(t);
  fake.moved = true;
  await publish();
  await db.setTicketStatus({ id: ids[1], status: "cancelled" });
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
  await publish();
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
    return Response.json({ type: "https://studio.example/problems/insufficient_scope" }, { status: 403 });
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
  for (const c of item.comments.slice(1, 3)) assert.match(c.body, /données privées/);
  for (const c of item.comments.slice(3, 6)) assert.doesNotMatch(c.body, /données privées/);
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

test("read failures never abandon the head, including a persistently oversized detail", async t => {
  for (const failure of [400, 409, 413, 422, 503, 0]) {
    const { fake, items, publish } = fixture(t);
    fake.failure = failure;
    fake.large = !failure;
    for (const wait of [0, 20_000, 40_000, 80_000]) {
      const { problems } = await publish(wait);
      assert.ok(problems.length && !problems.join(" ").includes("abandoned"), String(failure));
    }
    fake.failure = 0;
    fake.large = false;
    await publish(160_000);
    assert.equal(items[0].comments.length, 1);
  }
});

test("three identical POST rejections span more than a minute and the next successful event clears the warning", async t => {
  const { db, fake, items, publish, settings, send } = fixture(t);
  fake.writeFailure = 400;
  let abandonedAt = 0;
  const start = Date.now();
  for (let i = 0; i < 12; i++) {
    const result = await publish(i ? 10_000 : 0);
    if (result.problems.join(" ").includes("abandoned")) { abandonedAt = Date.now(); break; }
  }
  assert.ok(abandonedAt - start > 60_000);
  const warning = (await createStudioPublish(settings, db, send)()).problems.join(" ");
  assert.match(warning, /abandoned.*HTTP 400/);
  assert.doesNotMatch(warning, /will retry/i);
  fake.writeFailure = 0;
  await db.openRequest({ ticket: "T-1", text: "Suivant" });
  const { problems } = await publish();
  assert.ok(!problems.some(p => p.startsWith("T-1:") && p.includes("abandoned")));
  assert.deepEqual(items[0].comments.map(c => c.body.split("\n\n")[1]), ["Suivant"]);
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
  const { dir, db, ids: [id], items: [item], fake, publish } = fixture(t, 1);
  const cases = [
    ["AWS_SECRET_ACCESS_KEY=private-value", true], ["STRIPE_SECRET_KEY=sk_live_abcdefgh12345", true],
    ["eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJkZW1vIn0.abcdefgh12345", true], ["glpat-abcdefgh12345", true],
    ["private_key: example-value", true], ["pwd=example-value", true], ["Cookie: session=example-value", true],
    ["dossier:/home/demo/x", false], ["[/tmp/demo]", false], ["</etc/demo>", false], ["«/Users/demo/.config»", false],
    ["npm ERR! build failed", false], ["fatal: repository missing", false],
    ["garder la route /login ?", false], ["/api/v1/items", false], ["Error handling in the client", false],
    ["Info sur la version", false], ["Quel token: JWT ou opaque ?", false], ["Mot de passe : 8 ou 12 caractères ?", false],
    ["/users/42", false], ["/workspace/demo/src/a.ts", false], ["INFO ou DEBUG ?", false], ["token: string", false],
    ["Bearer ou Basic authentification ?", false], ["Error: vérifier la route /login", false],
    ["//registry.example/:_authToken=abcdefghijklmnop12345", true], ["passphrase: abcdefghijklmnop", true],
    ["mdp=abcdefghijklmnop", true], ["SECRET_KEY_BASE=abcdefghijklmnop", true], ["npm_abcdefgh123456789", true],
    ["Configuration: SECRET_KEY_BASE=abcdefghijklmnop", true],
    ["clientSecret=some-long-example-value", true], ["refreshToken=another-long-example", true],
    ["password=s3cret", false], ["mdp: court", false], ["postgres://user:pass@database.example/db", true],
    ["Bearer a1b2c3d4e5f6", true], ["rk_live_abcdefghijklmnop", true],
    ["Pour le cookie : Lax ou Strict ?", false], ["En-tête Authorization : obligatoire ou non ?", false],
    ["Authorization : champ obligatoire ?", false],
    ["Authorization: abcdef0123456789", true], ["Authorization: ApiKey abcdef0123456789", true],
    ["Exemple : Authorization: ApiKey fictif0123456789 dans la requête", true],
    ["Authorization: Custom-Scheme abcd1234 dans la requête", true],
    ["Envoyer Authorization: ApiKey alphaBeta dans la requête ?", true],
    ["accessToken=opaque123", true], ["apiToken=opaque123", true], ["idToken=opaque123", true],
    ["secretKey=abcdefgh", true], ["dbPassword=opaque123", true], ["db_passwd='opaque123'", true],
    ['{"service_pwd":"opaque123"}', true], ["mdpLocal=opaque123", true], ["SERVICE_APIKEY=opaque123", true],
    ["signingKey=opaque123", true], ["monkey=opaque123", false], ["idToken=1234567", false],
    ["redis://:x@cache.example", true], ["https://x@demo.example", false],
    ["ssh://git@hôte/dépôt", false], ["https://user@hôte", false], ["ssh://git:secret@hôte/dépôt", true],
    ["https://demo.example/path@abc", false], ["rk_test_abcdefgh", true], ["whsec_abcdefgh", true],
    ["Faut-il un Bearer token ou un cookie ?", false], ["password: obligatoire ?", false], ["password: obligatoire?", false],
    ["Mdp : oublié, que faire ?", false], ["password: string", false], ["password=${DB_PASSWORD}", false],
    ['password: z.string().min(8, "trop court")', false], ["const token: Promise<string | null>", false],
    ["secret: process.env.X!", false], ["dbPassword: undefined", false],
    ["dbPassword = 'with spaces here'", false], ["password: obligatoire ? apiToken=opaque123", true],
    ["Où déclarer npm_config_registry ?", false], ["password: z.string().min(12)", false],
    ["token: Promise<string>", false], ["secret: process.env.X", false],
    ["AIza" + "z".repeat(35), true], ["-----BEGIN PRIVATE KEY-----", true], ["sk-example123456", true],
    ["Authorization: Bearer example", true], ["basic auth pour l'instant", false], ["2026-01-01T10:00:00Z date prévue", false],
  ] as const;
  for (const [text] of cases) await db.openRequest({ ticket: id, text });
  fake.failure = 503;
  await publish(0);
  const journal = new DatabaseSync(journals(dir)[0]);
  const rows = journal.prepare("SELECT text FROM events WHERE fact LIKE 'request-%' ORDER BY seq").all();
  journal.close();
  fake.failure = 0;
  for (let n = 0; n < cases.length + 1; n += 12) await publish();
  for (const [index, [text, hide]] of cases.entries()) {
    assert.equal(rows[index].text, hide ? "Texte conservé dans forge pour protéger des données privées." : text, text);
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
  t.mock.method(db, "studioOutbox", (...args: Parameters<typeof db.studioOutbox>) => {
    const [ticket] = args;
    seen.push(ticket);
    ms += 11_000;
    return original(...args);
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

test("per-task PATCH and POST denials do not pause other tasks, and refused transitions still post the phase", async t => {
  for (const status of [403, 409, 422]) {
    const { items, ids, db, publish, intercept, calls } = fixture(t, 3);
    await publish(0);
    await db.setTicketStatus({ id: ids[0], status: "dev" });
    for (const ticket of ids.slice(1)) await db.openRequest({ ticket, text: "Décision ?" });
    intercept(req => req.method === "PATCH"
      ? Response.json({ type: "https://studio.example/problems/forbidden" }, { status }) : undefined);
    await publish(20_000);
    assert.match(items[0].comments.at(-1)!.body, /\(dev\)/);
    assert.equal(items[0].status.category, "todo");
    for (const item of items.slice(1)) assert.match(item.comments.at(-1)!.body, /Décision/);
    for (const ticket of ids) await db.openRequest({ ticket, text: "Demande suivante" });
    intercept((req, url) => req.method === "POST" && url.pathname.includes("/PLAN-3/")
      ? Response.json({ type: "https://studio.example/problems/forbidden" }, { status: 403 }) : undefined);
    await publish(20_000);
    assert.doesNotMatch(items[0].comments.at(-1)!.body, /Demande suivante/);
    for (const item of items.slice(1)) assert.match(item.comments.at(-1)!.body, /Demande suivante/);
    assert.equal(calls.filter(c => c.startsWith("PATCH")).length, 1);
  }
});

test("network failures on a repeatedly missing ticket do not borrow its backoff for healthy tickets", async t => {
  const { items, ids, db, publish, intercept } = fixture(t);
  const [missing] = items.splice(0, 1);
  for (const wait of [0, 20_000, 40_000]) await publish(wait);
  intercept((_req, url) => { if (url.pathname.endsWith(missing.key)) throw Error("offline"); return undefined; });
  await publish(80_000);
  await db.openRequest({ ticket: ids[1], text: "La tâche saine avance" });
  await publish(20_000);
  assert.match(items[0].comments.at(-1)!.body, /saine avance/);
});

test("token scope backoff starts at twenty seconds, doubles, and resets on successful delivery", async t => {
  const { fake, calls, db, ids, publish } = fixture(t, 3);
  const writes = () => calls.filter(c => c.startsWith("POST")).length;
  fake.writeFailure = 403;
  await publish(0);
  assert.equal(writes(), 1);
  await publish(19_999);
  assert.equal(writes(), 1);
  await publish(1);
  assert.equal(writes(), 2);
  await publish(39_999);
  assert.equal(writes(), 2);
  fake.writeFailure = 0;
  await publish(1);
  for (const ticket of ids) await db.openRequest({ ticket, text: "Un choix" });
  fake.writeFailure = 403;
  await publish(0);
  const before = writes();
  fake.writeFailure = 0;
  await publish(20_000);
  assert.ok(writes() > before);
});

test("a restored journal without a sent hash accepts the signature despite a changed filter", async t => {
  const { dir, db, ids: [ticket], items: [item], publish } = fixture(t, 1);
  await db.openRequest({ ticket, text: "Demande historique" });
  await publish();
  const original = "clientSecret=synthetic123";
  item.comments[1].body = item.comments[1].body.replace("Demande historique", original);
  const sql = new DatabaseSync(journals(dir)[0]);
  sql.exec("ALTER TABLE events RENAME COLUMN attemptedHash TO attemptedBody; PRAGMA user_version=1");
  sql.prepare("UPDATE events SET text=?,sent=0,confirming=0 WHERE seq=2").run(original);
  sql.close();
  await db.openRequest({ ticket, text: "Suite" });
  assert.deepEqual((await publish()).problems, []);
  assert.equal(item.comments.length, 3);
  assert.match(item.comments[2].body, /Suite/);
});

test("filtered text never enters pending or abandoned SQLite rows", async t => {
  const { dir, db, ids: [ticket], secret, fake, publish } = fixture(t);
  await publish(0);
  const privateValue = "npm_" + randomUUID().replaceAll("-", "");
  await db.openRequest({ ticket, text: "Question " + secret });
  await db.answerRequest({ ticket, id: "1", text: privateValue });
  await db.openRequest({ ticket, text: privateValue });
  fake.writeFailure = 400;
  for (const wait of [0, 40_000, 80_000]) {
    await publish(wait);
    const sql = new DatabaseSync(journals(dir)[0]);
    const rows = sql.prepare("SELECT * FROM events WHERE fact != 'status'").all();
    sql.close();
    assert.equal(rows.length, 3);
    assert.ok(!JSON.stringify(rows).includes(secret) && !JSON.stringify(rows).includes(privateValue));
  }
});

test("question, answer and phase observed in the same pass follow source timestamps", async t => {
  const { dir, db, ids: [id], items: [item], publish } = fixture(t);
  await publish();
  await db.openRequest({ ticket: id, text: "Décision ?" });
  await db.answerRequest({ ticket: id, id: "1", text: "Oui" });
  await db.setTicketStatus({ id, status: "dev" });
  const when = new Date(Date.now() + 60_000);
  utimesSync(join(dir, id, "ticket.md"), when, when);
  await publish();
  assert.deepEqual(item.comments.slice(1).map(c => c.body.split("\n")[0].split(" · ")[2]), ["Demande 1", "Réponse à la demande 1", "En développement (dev)"]);
});

test("a closure during status lookup is visible before any PATCH", async t => {
  const { ids: [id], items: [item], db, statuses, calls, publish, intercept } = fixture(t);
  await publish();
  await db.setTicketStatus({ id, status: "dev" });
  intercept((_req, url) => { if (url.pathname.endsWith("/statuses")) item.status = statuses[2]; return undefined; });
  await publish();
  assert.equal(item.status.category, "done");
  assert.ok(!calls.some(c => c.startsWith("PATCH")));
});

test("first observation or journal loss on a closed ticket does not publish its history", async t => {
  const { dir, db, ids, items, publish, calls } = fixture(t);
  for (const [i, status] of (["done", "cancelled"] as const).entries()) {
    await db.openRequest({ ticket: ids[i], text: "Historique" });
    await db.answerRequest({ ticket: ids[i], id: "1", text: "Ancienne réponse" });
    await db.setTicketStatus({ id: ids[i], status });
  }
  await publish();
  await publish();
  rmSync(join(dir, ".studio-outbox"), { recursive: true });
  await publish();
  assert.equal(calls.length, 0);
  await db.setTicketStatus({ id: ids[1], status: "dev" });
  await publish();
  assert.equal(items[1].comments.length, 1);
  assert.match(items[1].comments[0].body, /dev/);
});

test("a later comment clears the previous abandonment for the same ticket", async t => {
  const { db, ids: [ticket], fake, publish } = fixture(t);
  fake.writeFailure = 400;
  for (const wait of [0, 40_000, 80_000]) await publish(wait);
  fake.writeFailure = 0;
  await db.openRequest({ ticket, text: "Suite" });
  const { problems } = await publish(20_000);
  assert.ok(!problems.some(p => p.startsWith(ticket + ":") && p.includes("abandoned")));
});

test("authentication failures leave the event's network delay and refusal count independent", async t => {
  const { dir, fake, publish, items, calls } = fixture(t, 1);
  fake.writeFailure = 400;
  await publish(0);
  for (const status of [401, 403, 401, 403]) {
    fake.writeFailure = status;
    await publish(3_600_000);
  }
  const sql = new DatabaseSync(journals(dir)[0]);
  const event = sql.prepare("SELECT attempts, permanentFailures FROM events WHERE sent=0").get();
  sql.close();
  assert.equal(event?.attempts, 1);
  assert.equal(event?.permanentFailures, 1);
  fake.writeFailure = 0;
  fake.failure = -1;
  await publish(3_600_000);
  const before = calls.length;
  fake.failure = 0;
  await publish(39_999);
  assert.equal(calls.length, before);
  await publish(1);
  assert.equal(items[0].comments.length, 1);
});

test("migrating an old journal discards legacy read failures and scrubs the backup bytes", async t => {
  for (const version of [0, 1]) {
    const { dir, secret, fake, publish } = fixture(t, 1);
    fake.failure = 400;
    await publish(0);
    const file = journals(dir)[0];
    const sql = new DatabaseSync(file);
    sql.exec("ALTER TABLE events RENAME COLUMN attemptedHash TO attemptedBody; PRAGMA secure_delete=OFF; PRAGMA user_version=" + version);
    const long = (secret + " ").repeat(600);
    sql.prepare("UPDATE events SET text=?,attemptedBody=?,attempts=2,permanentFailures=2,retryAt=0").run(long, long);
    // Version 1 already filtered the row, but left private data in free pages.
    if (version === 1) sql.exec("UPDATE events SET text='',attemptedBody=NULL");
    sql.close();
    assert.ok(readFileSync(file).includes(secret));
    fake.failure = 0;
    fake.writeFailure = 400;
    const result = await publish();
    const migrated = new DatabaseSync(file);
    const row = migrated.prepare("SELECT sent, attempts, permanentFailures, text FROM events").get()!;
    migrated.close();
    assert.equal(row.sent, 0);
    assert.equal(row.attempts, 1);
    assert.equal(row.permanentFailures, 1);
    assert.doesNotMatch(String(row.text), new RegExp(secret));
    assert.ok(!readFileSync(file).includes(secret));
    assert.doesNotMatch(result.problems.join(" "), /abandoned/);
  }
});

test("a signed edit is diagnosed once, acknowledged, and deletion never reopens it", async t => {
  const { db, ids: [ticket, other], items: [item, peer], fake, publish, settings, send } = fixture(t);
  await publish();
  await db.openRequest({ ticket, text: "Question originale" });
  fake.lost = "comment";
  await publish();
  item.comments[1].body = item.comments[1].body.replace("Question originale", "Texte révisé");
  await db.openRequest({ ticket, text: "Question suivante" });
  await db.openRequest({ ticket: other, text: "Autre ticket" });
  const { problems } = await publish();
  assert.equal(problems.length, 1);
  assert.match(problems[0], /T-1:.*event 2.*edited in (?:the )?studio/i);
  assert.match(peer.comments.at(-1)!.body, /Autre ticket/);
  assert.equal(item.comments.length, 3);
  assert.match(item.comments[2].body, /Question suivante/);
  item.comments.splice(1, 1);
  await db.openRequest({ ticket, text: "Après suppression" });
  assert.deepEqual((await createStudioPublish(settings, db, send)()).problems, []);
  assert.equal(item.comments.length, 3);
  assert.match(item.comments[2].body, /Après suppression/);
});

test("simultaneous refusals stay with their tickets, clear on success and stop polling after closure", async t => {
  const { db, ids, items, calls, publish, intercept, settings, send } = fixture(t);
  await publish();
  intercept((req, url) => req.method === "PATCH" ? Response.json({}, { status: url.pathname.endsWith("PLAN-3") ? 409 : 422 }) : undefined);
  for (const id of ids) await db.setTicketStatus({ id, status: "dev" });
  const first = (await publish()).problems;
  assert.equal(first.length, 2);
  assert.match(first[0], /T-1:.*transition.*refused.*409/i);
  assert.match(first[1], /T-2:.*transition.*refused.*422/i);
  assert.deepEqual((await publish()).problems, first);
  assert.deepEqual((await createStudioPublish(settings, db, send)()).problems, first);
  for (const item of items) assert.match(item.comments.at(-1)!.body, /\(dev\)/);
  intercept(undefined);
  for (const id of ids) await db.setTicketStatus({ id, status: "qa" });
  assert.deepEqual((await publish()).problems, []);
  for (const item of items) assert.equal(item.status.category, "in_progress");
  intercept(req => req.method === "PATCH" ? Response.json({}, { status: 403 }) : undefined);
  await db.setTicketStatus({ id: ids[0], status: "done" });
  assert.match((await publish()).problems.join(" "), /T-1:.*transition.*refused.*403/i);
  assert.match(items[0].comments.at(-1)!.body, /\(done\)/);
  const before = calls.length;
  assert.deepEqual((await publish()).problems, []);
  await publish(3_600_000);
  assert.equal(calls.length, before);
});

test("new journals start with the current schema and never need a vacuum", async t => {
  const { publish } = fixture(t, 1);
  const sql = t.mock.method(DatabaseSync.prototype, "exec");
  assert.deepEqual((await publish()).problems, []);
  const statements = sql.mock.calls.map(c => c.arguments[0]).join("\n");
  assert.match(statements, /CREATE TABLE[^;]+attemptedHash/is);
  assert.doesNotMatch(statements, /attemptedBody|VACUUM/i);
});

test("a version 2 journal resumes the physical cleanup and preserves the pending receipt", async t => {
  const { dir, items: [item], fake, secret, publish } = fixture(t, 1);
  fake.lost = "comment";
  await publish();
  const file = journals(dir)[0];
  const sql = new DatabaseSync(file);
  const receipt = sql.prepare("SELECT attemptedHash,marker FROM events").get()!;
  assert.match(String(receipt.attemptedHash), /^[a-f0-9]{64}$/);
  sql.exec("PRAGMA secure_delete=OFF; PRAGMA user_version=2");
  sql.prepare("UPDATE events SET text=?").run((secret + " ").repeat(600));
  sql.exec("UPDATE events SET text=''");
  sql.close();
  assert.ok(readFileSync(file).includes(secret));
  await publish(0);
  const pending = new DatabaseSync(file);
  assert.deepEqual(pending.prepare("SELECT attemptedHash,marker FROM events WHERE sent=0").get(), receipt);
  pending.close();
  assert.deepEqual((await publish()).problems, []);
  const migrated = new DatabaseSync(file);
  const row = migrated.prepare("SELECT marker,sent FROM events").get()!;
  assert.ok(Number(migrated.prepare("PRAGMA user_version").get()?.user_version) > 2);
  migrated.close();
  assert.equal(row.marker, receipt.marker);
  assert.equal(row.sent, 1);
  assert.equal(item.comments.length, 1);
  assert.ok(!readFileSync(file).includes(secret));
});

test("upgrading an already diagnosed edit releases its ticket even if the comment was deleted", async t => {
  for (const hasHash of [true, false]) {
    const { dir, db, ids: [ticket], items: [item], fake, publish } = fixture(t, 1);
    fake.lost = "comment";
    await publish();
    item.comments.length = 0;
    const sql = new DatabaseSync(journals(dir)[0]);
    sql.exec("UPDATE events SET confirming=2; PRAGMA user_version=3");
    if (!hasHash) sql.exec("UPDATE events SET attemptedHash=NULL");
    sql.close();
    await db.openRequest({ ticket, text: "Après mise à jour" });
    const { problems } = await publish();
    if (hasHash) assert.match(problems.join(" "), /event 1.*edited in (?:the )?studio/i);
    else assert.deepEqual(problems, []);
    assert.equal(item.comments.length, 1);
    assert.match(item.comments[0].body, /Après mise à jour/);
    assert.deepEqual((await publish()).problems, []);
  }
});

test("a later phase cannot change the category of a refused PATCH", async t => {
  const { db, ids: [ticket], items: [item], statuses, publish, intercept } = fixture(t, 1);
  await publish();
  intercept(req => req.method === "PATCH" ? Response.json({}, { status: 409 }) : undefined);
  await db.setTicketStatus({ id: ticket, status: "dev" });
  assert.match((await publish()).problems.join(" "), /409/);
  item.status = statuses[1];
  statuses.splice(2);
  await db.setTicketStatus({ id: ticket, status: "done" });
  assert.deepEqual((await publish()).problems, []);
  assert.match(item.comments.at(-1)!.body, /\(done\)/);
});

async function refusedOpenTicket(t: TestContext) {
  const setup = fixture(t, 1);
  await setup.publish();
  setup.intercept(req => req.method === "PATCH" ? Response.json({}, { status: 409 }) : undefined);
  await setup.db.setTicketStatus({ id: setup.ids[0], status: "dev" });
  assert.match((await setup.publish()).problems.join(" "), /409/);
  setup.intercept(undefined);
  return setup;
}

test("idle quota uses the 20-second floor or Retry-After and preserves the refusal backoff", async t => {
  const { calls, publish, intercept, settings, db, send } = await refusedOpenTicket(t);
  let retry = "1";
  intercept(() => new Response(null, { status: 429, headers: { "Retry-After": retry } }));
  let pass = await publish(20_000);
  for (const delay of [20_000, 120_000]) {
    assert.equal(pass.quota, true);
    assert.equal(pass.retryAfterMs, delay);
    assert.ok(pass.problems[0].includes(new Date(Date.now() + delay).toISOString()));
    assert.match(pass.problems.join(" "), /rate limit/);
    assert.doesNotMatch(pass.problems.join(" "), /409/);
    const before = calls.length;
    assert.deepEqual((await createStudioPublish(settings, db, send)()).problems, pass.problems);
    assert.deepEqual((await publish(delay - 1)).problems, pass.problems);
    const almostDue = await createStudioPublish(settings, db, send)();
    assert.deepEqual(almostDue.problems, pass.problems);
    assert.equal(almostDue.retryAfterMs, 1);
    assert.equal(calls.length, before);
    retry = "120";
    if (delay === 120_000) intercept(undefined);
    pass = await publish(1);
    assert.equal(calls.length, before + 1);
  }
  assert.match(pass.problems.join(" "), /409/);
  assert.doesNotMatch(pass.problems.join(" "), /rate limit/);
  const recovered = calls.length;
  await publish(39_999);
  assert.equal(calls.length, recovered);
  await publish(1);
  assert.equal(calls.length, recovered + 1);
});

test("an idle authentication error replaces the refused transition for its ticket", async t => {
  for (const [status, cause] of [[401, /token refused/], [403, /write scope/]] as const) {
    const { publish, intercept, settings, db, send } = await refusedOpenTicket(t);
    intercept(() => Response.json({ type: "/insufficient_scope" }, { status }));
    const { problems } = await publish(20_000);
    assert.equal(problems.length, 1);
    assert.match(problems[0], cause);
    assert.doesNotMatch(problems[0], /409/);
    assert.deepEqual((await publish(1)).problems, problems);
    const peer = createStudioPublish(settings, db, send);
    assert.deepEqual((await peer()).problems, problems);

    intercept(undefined);
    const due = Date.now() + 20_000;
    t.mock.method(Date, "now", () => due);
    const recovered = (await peer()).problems;
    assert.match(recovered.join(" "), /409/);
    assert.deepEqual((await publish(0)).problems, recovered);
  }
});

test("an idle quota holds a new question across passes and publisher restarts", async t => {
  for (const seconds of [1, 120]) {
    const { dir, calls, publish, intercept, settings, db, send, ids: [ticket], items: [item] } = await refusedOpenTicket(t);
    intercept(() => new Response(null, { status: 429, headers: { "Retry-After": String(seconds) } }));
    const { problems } = await publish(20_000);
    assert.match(problems.join(" "), /rate limit/);
    await db.openRequest({ ticket, text: "Après le quota" });
    const before = calls.length;
    await publish(1_000);
    const restart = createStudioPublish(settings, db, send);
    assert.deepEqual((await restart()).problems, problems);
    await publish(Math.max(20, seconds) * 1_000 - 1_001);
    assert.deepEqual((await restart()).problems, problems);
    assert.equal(calls.length, before);
    const journal = new DatabaseSync(journals(dir)[0]);
    try {
      const event = journal.prepare("SELECT attempts,permanentFailures FROM events WHERE sent=0").get()!;
      assert.equal(event.attempts, 0);
      assert.equal(event.permanentFailures, 0);
    } finally { journal.close(); }
    intercept(undefined);
    assert.match((await publish(1)).problems.join(" "), /409/);
    await restart();
    assert.deepEqual(calls.slice(before).filter(c => c.startsWith("POST")), ["POST /api/v1/items/PLAN-3/comments"]);
    assert.equal(item.comments.filter(c => c.body.includes("Après le quota")).length, 1);
  }
});

test("a queued question shows only the 401 and sees the recovery recorded by a restarted publisher", async t => {
  const { calls, publish, intercept, settings, db, send, ids: [ticket] } = await refusedOpenTicket(t);
  // Le prochain contrôle du refus serait dans une heure.
  for (const delay of [20, 40, 80, 160, 320, 640, 1280, 2560]) await publish(delay * 1_000);
  await db.openRequest({ ticket, text: "Après le refus" });
  intercept(() => new Response(null, { status: 401 }));
  const { problems } = await publish(0);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /token refused/);
  assert.doesNotMatch(problems[0], /409/);
  const before = calls.length;
  const restart = createStudioPublish(settings, db, send);
  assert.deepEqual((await publish(19_999)).problems, problems);
  assert.deepEqual((await restart()).problems, problems);
  assert.equal(calls.length, before);
  intercept(undefined);
  const due = Date.now() + 1;
  t.mock.method(Date, "now", () => due);
  const recovered = (await restart()).problems;
  assert.deepEqual(calls.slice(before), ["GET /api/v1/items/PLAN-3", "POST /api/v1/items/PLAN-3/comments"]);
  assert.equal(recovered.length, 1);
  assert.match(recovered[0], /409/);
  assert.doesNotMatch(recovered[0], /token refused/);
  assert.deepEqual((await publish(0)).problems, recovered);
});

test("repeated transient failures at the idle ceiling probe on their own deadline", async t => {
  const { publish, intercept, calls } = await refusedOpenTicket(t);
  for (const delay of [20, 40, 80, 160, 320, 640, 1280, 2560]) await publish(delay * 1_000);
  for (const [status, seconds, cause] of [[429, 1, /rate limit/], [429, 0, /rate limit/], [401, 0, /token refused/],
    [403, 45, /write scope/]] as const) {
    intercept(() => Response.json({ type: "/insufficient_scope" }, { status, headers: seconds ? { "Retry-After": String(seconds) } : {} }));
    assert.match((await publish(3_600_000)).problems.join(" "), cause);
    const before = calls.length;
    intercept(undefined);
    const almostDue = await publish(Math.max(20, seconds) * 1_000 - 1);
    assert.match(almostDue.problems.join(" "), cause);
    assert.equal(almostDue.retryAfterMs, 1);
    assert.equal(calls.length, before);
    const recovered = (await publish(1)).problems;
    assert.equal(calls.length, before + 1);
    assert.match(recovered.join(" "), /409/);
    assert.doesNotMatch(recovered.join(" "), cause);
  }
});

test("an upgraded journal keeps the remaining Studio quota instead of the old idle deadline", async t => {
  const { dir, calls, settings, db, send, publish, ids: [ticket] } = await refusedOpenTicket(t);
  const journal = new DatabaseSync(journals(dir)[0]);
  journal.exec("DROP TABLE IF EXISTS read_pause; PRAGMA user_version=6");
  const now = Date.now();
  journal.prepare("UPDATE transition_refusal SET delay=3600000,retryAt=?,issue=?")
    .run(now + 3_600_000 - 90_000, "rate limit reached. Publication will retry in 120 seconds.");
  journal.close();
  await db.openRequest({ ticket, text: "Après la mise à jour" });
  const before = calls.length;
  const restart = createStudioPublish(settings, db, send);
  assert.match((await restart()).problems.join(" "), /rate limit/);
  await publish(29_999);
  assert.equal(calls.length, before);
  assert.match((await publish(1)).problems.join(" "), /409/);
  assert.deepEqual(calls.slice(before), ["GET /api/v1/items/PLAN-3", "POST /api/v1/items/PLAN-3/comments"]);
});

test("the task read before a new comment clears the idle read failure", async t => {
  const { ids: [ticket], db, items: [item], publish, intercept } = await refusedOpenTicket(t);
  intercept(() => Response.json({}, { status: 503 }));
  assert.match((await publish()).problems.join(" "), /503/);
  intercept(undefined);
  await db.openRequest({ ticket, text: "Question après la panne" });
  const { problems } = await publish(1);
  assert.match(item.comments.at(-1)!.body, /Question après la panne/);
  assert.match(problems.join(" "), /409/);
  assert.doesNotMatch(problems.join(" "), /503/);
});

test("an idle read clears the refusal when Studio advances an open ticket", async t => {
  const { items: [item], statuses, calls, publish } = await refusedOpenTicket(t);
  item.status = statuses[1];
  const before = calls.length;
  assert.match((await publish(19_999)).problems.join(" "), /409/);
  assert.deepEqual((await publish(1)).problems, []);
  await publish(3_600_000);
  assert.deepEqual(calls.slice(before), ["GET /api/v1/items/PLAN-3"]);
});

test("an idle refusal backs off to one hour, reports read errors and retires on 404", async t => {
  const { db, ids: [ticket], calls, publish, intercept, settings, send } = fixture(t, 1);
  await publish();
  intercept(req => req.method === "PATCH" ? Response.json({}, { status: 409 }) : undefined);
  await db.setTicketStatus({ id: ticket, status: "dev" });
  assert.match((await publish()).problems.join(" "), /409/);
  const reads = () => calls.filter(c => c === "GET /api/v1/items/PLAN-3").length;
  let before = reads();
  for (const delay of [20_000, 40_000, 80_000, 160_000, 320_000, 640_000, 1_280_000, 2_560_000, 3_600_000, 3_600_000]) {
    if (delay === 80_000) intercept(() => Response.json({}, { status: 503 }));
    await publish(delay - 1);
    assert.equal(reads(), before);
    const { problems } = await publish(1);
    assert.equal(reads(), ++before);
    assert.match(problems.join(" "), delay < 80_000 ? /409/ : /503/);
    if (delay >= 80_000) assert.doesNotMatch(problems.join(" "), /409/);
  }
  intercept(() => Response.json({}, { status: 404 }));
  const last = (await publish(3_600_000)).problems.join(" ");
  assert.match(last, /not found/i);
  assert.doesNotMatch(last, /409/);
  assert.equal(reads(), ++before);
  assert.deepEqual((await publish(3_600_000)).problems, []);
  assert.deepEqual((await createStudioPublish(settings, db, send)()).problems, []);
  assert.equal(reads(), before);
});

test("an edited comment notice survives interruption up to its handoff to forge tickets", async t => {
  const { dir, db, ids: [ticket], items: [item], fake, publish, settings, send } = fixture(t, 1);
  await publish();
  await db.openRequest({ ticket, text: "Question originale" });
  fake.lost = "comment";
  await publish();
  item.comments[1].body = item.comments[1].body.replace("Question originale", "Version éditée");
  // Livrer l'événement sans son diagnostic, comme lors d'un arrêt avant la remise.
  const sql = new DatabaseSync(journals(dir)[0]);
  sql.exec("UPDATE events SET retryAt=0 WHERE sent=0");
  sql.close();
  const pass = await createStudioPublish(settings, db, send)();
  assert.match(pass.problems.join(" "), /event 2.*edited/);
  const config = join(dir, "settings.json");
  writeFileSync(config, JSON.stringify(settings));
  const { pollStudio } = await import("../cli/lib/orchestrator/studio.ts");
  for (const interrupted of [true, false]) {
    const stop = new AbortController();
    let received: string[] = [], atHandoff: unknown;
    await pollStudio(config, db, async () => ({ base: "main", present: true }), stop.signal, lines => {
      received = lines;
      const reader = new DatabaseSync(journals(dir)[0]);
      atHandoff = reader.prepare("SELECT sent FROM events WHERE seq=2").get()?.sent;
      reader.close();
      stop.abort();
      if (interrupted) throw Error("interrupted during handoff");
    }, send);
    assert.match(received.join(" "), /T-1:.*event 2.*edited/);
    assert.equal(atHandoff, 3);
  }
  assert.deepEqual((await createStudioPublish(settings, db, send)()).problems, []);
  assert.equal(item.comments.length, 2);
});

test("the privacy filter reads 64 KiB of hyphenated text in under 100 ms", () => {
  const text = "a-".repeat(32 * 1024);
  const token = "synthetic-current-token";
  const start = performance.now();
  assert.equal(studioText(text, token), text);
  const elapsed = performance.now() - start;
  assert.ok(elapsed < 100, `filter took ${elapsed.toFixed(1)} ms`);
  assert.notEqual(studioText(text + " password=synthetic123", token), text + " password=synthetic123");
});

test("a version 5 refusal without a recorded category is reported and retired without guessing a target", async t => {
  const { dir, calls, publish } = fixture(t, 1);
  await publish();
  const file = journals(dir)[0];
  const sql = new DatabaseSync(file);
  sql.exec(`DROP TABLE IF EXISTS transition_refusal;
    CREATE TABLE transition_refusal(id INTEGER PRIMARY KEY, status INTEGER NOT NULL);
    INSERT INTO transition_refusal VALUES (1,409); PRAGMA user_version=5;`);
  sql.close();
  const before = calls.length;
  assert.match((await publish()).problems.join(" "), /T-1:.*409/);
  assert.deepEqual((await publish()).problems, []);
  assert.equal(calls.length, before);
});
