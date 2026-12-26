// Les lignes `studio-` d'un ticket importé (spec 2026-12-25-studio-exchange-format-design.md), règle 2 : ce que le
// Studio rend dans `document`, et ce que le runtime en écrit dans ticket.md. Elles sont copiées, jamais fabriquées ;
// `studio-origin` vient de la configuration ; la copie du runtime ne bouge pas après l'import ; un Studio qui ne
// rend pas `document` n'est ni lu ni écrit (règle 1 pour l'origine, règle 3 pour le refus).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import { createStudioImport } from "../src/studio/bridge.ts";
import { studioHeader, withDocuments } from "./lib/studio-format.ts";

const origin = "https://studio.example";
const backlog = { key: "PLAN", id: randomUUID() };
const epic = { id: randomUUID(), key: "PLAN-2", type: "epic", backlog };
const task = () => ({
  id: randomUUID(), key: "PLAN-3", backlog, parentId: epic.id, type: "tache", kind: "feature", title: "Greffe: ressaisie", priority: 2,
  description: "Le détail\n", status: { id: "s1", name: "À faire", category: "todo" }, sprint: { id: randomUUID(), name: "Sprint 12", state: "active" } as object | null, rank: "0|hzzzzz:",
});
type Task = ReturnType<typeof task>;
const envelope = (lines: [string, string][], body = "") => `---\n${lines.map(([k, v]) => `${k}: ${v}\n`).join("")}---\n${body}`;

function fixture(t: TestContext, respond: (url: URL, method: string) => unknown) {
  const dir = mkdtempSync(join(tmpdir(), "studio-header-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const credential = join(dir, ".credential");
  writeFileSync(credential, randomUUID(), { mode: 0o600 });
  const db = openMarkdownBase(dir);
  const requests: string[] = [];
  const run = createStudioImport({ origin, backlog: backlog.key, epic: epic.key, repository: "demo", credential }, db,
    async () => ({ base: "trunk", present: true }),
    async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      requests.push(`${request.method} ${url.pathname}${url.search}`);
      return Response.json(respond(url, request.method));
    });
  const ticketFile = (id: string) => readFileSync(join(dir, id, "ticket.md"), "utf8");
  const receipt = () => {
    const folder = join(dir, ".studio-imports", readdirSync(join(dir, ".studio-imports"))[0]!);
    return readFileSync(join(folder, readdirSync(folder)[0]!), "utf8");
  };
  return { run, db, dir, requests, ticketFile, receipt };
}
const serve = (current: () => Task, shape: (v: object) => unknown = withDocuments) => (url: URL) => {
  if (url.searchParams.get("type") === "epic") return withDocuments({ items: [epic], nextCursor: null });
  if (url.pathname === "/api/v1/items") return shape({ items: [current()], nextCursor: null });
  return shape({ item: current() });
};

test("an imported ticket carries the studio- lines it received, plus the origin of its configuration; its own copy never moves afterwards", async t => {
  let now = task();
  // Ce que le Studio rend, avec trois lignes qui ne doivent pas entrer telles quelles, et une clé d'un Studio plus récent.
  const hostile = (item: Task): [string, string][] => [
    ...studioHeader(item), ["studio-future-thing", "x"], ["studio-origin", "https://evil.example"], ["status", "done"], ["Priorité", "Haute"],
  ];
  const { run, db, requests, ticketFile, receipt } = fixture(t, serve(() => now, (v) => {
    const o = v as { items?: Task[]; item?: Task };
    if (o.items) return { ...o, items: o.items.map((i) => ({ ...i, document: envelope(hostile(i)) })) };
    return { item: { ...o.item, document: envelope(hostile(o.item!), o.item!.description) } };
  }));
  assert.deepEqual((await run()).problems, []);
  assert.ok(requests.includes("GET /api/v1/items/PLAN-3?format=document"));
  assert.ok(requests.every((r) => r.includes("format=document")), "the lists and the detail all ask for the format");

  const [t1] = (await db.listTickets({})).tickets;
  const file = ticketFile(t1!.id);
  assert.equal(file, receipt(), "the import receipt is the ticket as imported");
  const lines = file.slice(4, file.indexOf("\n---\n")).split("\n");
  assert.deepEqual(lines.filter((l) => l.startsWith("studio-")), [
    `studio-origin: ${origin}`, `studio-id: ${now.id}`, "studio-key: PLAN-3", "studio-backlog: PLAN",
    "studio-sprint: Sprint 12", "studio-sprint-state: active", "studio-rank: 0|hzzzzz:", "studio-type: tache", "studio-kind: feature",
    "studio-title: Greffe: ressaisie", 'studio-status: {"id":"s1","name":"À faire","category":"todo"}', "studio-priority: 2",
    // Une clé sans rien à dire est écrite vide, comme le Studio la rend.
    "studio-parent: ", "studio-assignee: ", "studio-estimate: ", "studio-start: ", "studio-due: ", "studio-labels: []", "studio-updated: ",
    "studio-future-thing: x",
  ]);
  assert.deepEqual(lines.filter((l) => !l.startsWith("studio-")), [`id: ${t1!.id}`, "title: Greffe: ressaisie", "status: todo", "priority: 2", "repositories: demo:trunk"]);
  assert.deepEqual([t1!.sprint, t1!.rank], [{ name: "Sprint 12", state: "active" }, "0|hzzzzz:"]);

  // Renamed, re-prioritised, moved on, out of its sprint and down the backlog in the Studio: the studio- lines follow, the runtime's copy stays.
  now = { ...now, title: "Autre titre", priority: 4, description: "Autre texte\n", status: { id: "s2", name: "En cours", category: "in_progress" }, sprint: null, rank: "0|i00000:" };
  assert.deepEqual((await run()).problems, []);
  const [t2] = (await db.listTickets({})).tickets;
  assert.deepEqual([t2!.title, t2!.priority, t2!.description, t2!.status], ["Greffe: ressaisie", 2, "Le détail\n", "todo"]);
  assert.deepEqual(t2!.studio, { key: "PLAN-3", title: "Autre titre", priority: 4, status: { name: "En cours", category: "in_progress" } });
  assert.deepEqual([t2!.sprint, t2!.rank], [null, "0|i00000:"]);
  assert.match(ticketFile(t2!.id), new RegExp(`^studio-origin: ${origin}$`, "m"));
  const settled = ticketFile(t2!.id);
  await run();
  assert.equal(ticketFile(t2!.id), settled, "a pass that brings nothing new rewrites nothing");
});

test("a ticket imported before the format gets its studio- lines at the next pass, and becomes an envelope then", async t => {
  const now = task();
  const { run, db, dir, ticketFile } = fixture(t, serve(() => now));
  // Tel qu'un runtime d'avant l'a écrit : l'ancienne forme, quatre lignes studio-.
  const old = `id: T-1\ntitle: Ancien titre\nstatus: dev\npriority: 1\nrepositories: demo:trunk\nstudio-id: ${now.id}\nstudio-origin: ${origin}\nstudio-backlog: PLAN\nstudio-key: PLAN-3\n\nAncien texte\n`;
  mkdirSync(join(dir, "T-1"));
  writeFileSync(join(dir, "T-1", "ticket.md"), old);
  assert.deepEqual((await run()).problems, []);
  const file = ticketFile("T-1");
  assert.ok(file.startsWith(`---\nid: T-1\ntitle: Ancien titre\nstatus: dev\npriority: 1\nrepositories: demo:trunk\nstudio-id: ${now.id}\nstudio-origin: ${origin}\nstudio-backlog: PLAN\nstudio-key: PLAN-3\nstudio-sprint: Sprint 12\nstudio-sprint-state: active\nstudio-rank: 0|hzzzzz:\nstudio-type: tache\n`), file);
  assert.ok(file.endsWith("\n---\nAncien texte\n"));
  assert.equal((await db.listTickets({})).tickets.length, 1, "no second ticket for the same task");
});

test("a Studio that does not return the document is too old: nothing is imported, nothing is exported, and the problem says so", async t => {
  const now = task();
  const posts: string[] = [];
  // La liste des epics sans `document` : le Studio d'avant le format.
  const old = fixture(t, (url, method) => {
    if (method !== "GET") posts.push(url.pathname);
    return url.searchParams.get("type") === "epic" ? { items: [epic], nextCursor: null } : { items: [now], nextCursor: null };
  });
  await old.db.createTicket({ title: "Local", description: "", priority: 1, repositories: [{ name: "demo", base: "trunk" }] });
  const first = await old.run();
  assert.equal(first.problems.length, 1);
  assert.match(first.problems[0]!, /too old/);
  assert.deepEqual(posts, [], "no local ticket is sent to a Studio whose priority scale is unknown");
  assert.equal((await old.db.listTickets({})).tickets.length, 1);

  // Le détail seul sans `document` : la tâche n'est pas importée à l'ancienne manière.
  const half = fixture(t, serve(() => now, (v) => ("item" in v ? v : withDocuments(v))));
  assert.match((await half.run()).problems.join("\n"), /too old/);
  assert.deepEqual((await half.db.listTickets({})).tickets, []);
});

test("a header that names another task, or that cannot be read, is a problem of that task and writes nothing; a row that concerns no ticket is not read", async t => {
  const now = task();
  // Une tâche finie, jamais importée : son en-tête illisible ne regarde pas ce runtime.
  const unrelated = { ...task(), key: "PLAN-9", status: { id: "s3", name: "Fait", category: "done" } };
  let detail: string | null = envelope(studioHeader({ ...now, id: randomUUID() }), now.description);
  let row: string | null = null;
  const { run, db, ticketFile } = fixture(t, (url) => {
    if (url.searchParams.get("type") === "epic") return withDocuments({ items: [epic], nextCursor: null });
    if (url.pathname === "/api/v1/items") {
      return { items: [{ ...unrelated, document: "---\nnot a header\n---\n" }, row === null ? withDocuments({ items: [now] }).items[0] : { ...now, document: row }], nextCursor: null };
    }
    return detail === null ? withDocuments({ item: now }) : { item: { ...now, document: detail } };
  });
  // À l'import, l'en-tête du détail fait foi pour le ticket : il doit être celui de la tâche.
  assert.deepEqual((await run()).problems, ["Studio PLAN-3: Studio document does not match the task."]);
  detail = "---\nnot a header\n---\n";
  assert.deepEqual((await run()).problems, ["Studio PLAN-3: unreadable Studio document."]);
  assert.deepEqual((await db.listTickets({})).tickets, []);
  detail = null;
  assert.deepEqual((await run()).problems, [], "the unrelated row is no problem, and blocks nothing");
  const [ticket] = (await db.listTickets({})).tickets;
  const before = ticketFile(ticket!.id);

  // Une fois le ticket tenu, c'est l'en-tête de sa ligne qui est lu à chaque passe.
  row = envelope(studioHeader({ ...now, id: randomUUID() }));
  assert.deepEqual((await run()).problems, ["Studio PLAN-3: Studio document does not match the task."]);
  row = "---\nnot a header\n---\n";
  assert.deepEqual((await run()).problems, ["Studio PLAN-3: unreadable Studio document."]);
  assert.equal(ticketFile(ticket!.id), before);
});

// D3 : la date d'un ticket est celle de ses fichiers. Recopier ce que le Studio dit n'est pas un changement du ticket.
test("copying the studio- lines keeps the ticket's date, at the first pass too; a change of the runtime's own does move it", async t => {
  let now = task();
  const { run, db, dir, ticketFile } = fixture(t, serve(() => now));
  // Un ticket d'avant le format, à l'ancienne forme, daté de l'été.
  const file = join(dir, "T-1", "ticket.md");
  mkdirSync(join(dir, "T-1"));
  writeFileSync(file, `id: T-1\ntitle: Titre\nstatus: dev\npriority: 1\nrepositories: demo:trunk\nstudio-id: ${now.id}\nstudio-origin: ${origin}\nstudio-backlog: PLAN\nstudio-key: PLAN-3\n\nTexte\n`);
  const summer = new Date("2026-07-14T10:00:00.000Z");
  utimesSync(file, summer, summer);
  const date = async () => (await db.listTickets({})).tickets[0]!.updatedAt;
  assert.equal(await date(), summer.toISOString());

  // La première passe : l'enveloppe et toutes les lignes du Studio.
  assert.deepEqual((await run()).problems, []);
  assert.match(ticketFile("T-1"), /^---\n(?:.*\n)*studio-title: Greffe: ressaisie\n/);
  assert.equal(await date(), summer.toISOString());

  // Les suivantes : la tâche change au Studio.
  now = { ...now, title: "Autre titre", priority: 4, sprint: null, rank: "0|i00000:" };
  assert.deepEqual((await run()).problems, []);
  assert.match(ticketFile("T-1"), /^studio-title: Autre titre$/m);
  assert.equal(await date(), summer.toISOString());

  // Une ligne du runtime, ou le texte : le ticket a changé.
  await db.setTicketStatus({ id: "T-1", status: "qa" });
  const moved = await date();
  assert.notEqual(moved, summer.toISOString());
  utimesSync(file, summer, summer);
  writeFileSync(file, ticketFile("T-1").replace(/Texte\n$/, "Autre texte\n"));
  assert.notEqual(await date(), summer.toISOString());
});
