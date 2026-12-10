import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setLinksOnHost, studioNotice, syncBriefOnHost } from "../host/src/services/briefs/write.ts";
import { readPilotMarks } from "../shared/src/ticket/brief-links.ts";
import { createBriefSync, SETTLE_MS } from "../containers/control/src/studio/briefs.ts";

// readStoreFile vérifie le fichier ouvert par /proc/self/fd, que seul Linux a (l'hôte est sous Linux) :
// ailleurs, les tests qui lisent un fichier du magasin sont sautés, avec cette raison.
const NEEDS_PROC = process.platform === "linux" ? false : "readStoreFile reads /proc/self/fd, which only Linux has";

const origin = "https://studio.example";
type SpecNode = { id: string; parentId: string | null; kind: "folder" | "document"; title: string; content: string | null; revision: string; updatedAt: string; trashed: boolean };

// Un faux Studio : l'arbre des spécifications d'un backlog, ses révisions et
// ses clés d'idempotence, à l'heure d'une horloge qu'on avance.
class FakeStudio {
  nodes: SpecNode[] = [];
  clock = Date.parse("2026-12-06T10:00:00.000Z");
  replays = new Map<string, string>();
  writes: string[] = [];
  // Une création enregistrée dont la réponse se perd, une fois.
  loseNextCreate = false;
  private rev = 0;
  stamp(n: SpecNode) {
    n.updatedAt = new Date(this.clock).toISOString();
    n.revision = `${n.updatedAt}#${++this.rev}`;
  }
  add(kind: SpecNode["kind"], title: string, parentId: string | null, content: string | null = null): SpecNode {
    const n: SpecNode = { id: randomUUID(), parentId, kind, title, content, revision: "", updatedAt: "", trashed: false };
    this.stamp(n);
    this.nodes.push(n);
    return n;
  }
  edit(n: SpecNode, content: string) {
    n.content = content;
    this.stamp(n);
  }
  doc(title: string) {
    return this.nodes.find((n) => !n.trashed && n.kind === "document" && n.title === title);
  }
  view(n: SpecNode) {
    return { id: n.id, parentId: n.parentId, kind: n.kind, title: n.title, updatedAt: n.updatedAt,
      ...(n.kind === "document" && { content: n.content, revision: n.revision }) };
  }
  send: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const json = (v: unknown, status = 200) => Response.json(v, { status });
    if (url.pathname === "/api/v1/backlogs/PLAN/specs" && request.method === "GET") {
      return json({ backlog: { key: "PLAN" }, nodes: this.nodes.filter((n) => !n.trashed).map((n) => this.view(n)) });
    }
    if (url.pathname === "/api/v1/backlogs/PLAN/specs" && request.method === "POST") {
      const key = request.headers.get("idempotency-key")!;
      const known = this.replays.get(key);
      if (known) return json({ node: this.view(this.nodes.find((n) => n.id === known)!), replayed: true });
      const body = await request.json() as { kind: SpecNode["kind"]; title: string; content?: string; parentId: string | null };
      const n = this.add(body.kind, body.title, body.parentId, body.content ?? null);
      this.replays.set(key, n.id);
      this.writes.push(`POST ${body.title}`);
      if (this.loseNextCreate) {
        this.loseNextCreate = false;
        throw new TypeError("connection reset");
      }
      return json({ node: this.view(n), replayed: false }, 201);
    }
    const m = url.pathname.match(/^\/api\/v1\/specs\/([0-9a-f-]+)$/);
    const n = m ? this.nodes.find((x) => x.id === m[1] && !x.trashed) : undefined;
    if (!n) return json({ status: 404 }, 404);
    if (request.method === "GET") return json({ node: this.view(n) });
    if (request.method === "PATCH") {
      const body = await request.json() as { content: string; revision: string };
      if (body.revision !== n.revision) return json({ currentRevision: n.revision }, 409);
      this.edit(n, body.content);
      this.writes.push(`PATCH ${n.title}`);
      return json({ node: this.view(n) });
    }
    if (request.method === "DELETE") {
      n.trashed = true;
      this.writes.push(`DELETE ${n.title}`);
      return json({ trashedIds: [n.id] });
    }
    return json({}, 405);
  };
}

function fixture(t: TestContext, opts: { lag?: number; dated?: boolean } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "studio-briefs-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const credential = join(dir, ".credential");
  writeFileSync(credential, randomUUID(), { mode: 0o600 });
  const store = join(dir, "briefs");
  mkdirSync(join(store, "checkout"), { recursive: true });
  const studio = new FakeStudio();
  const brief = studio.add("folder", "Brief", null);
  const notified: { ticket: string; change: number; paths: string[] }[] = [];
  const run = createBriefSync({
    settings: { origin, backlog: "PLAN", epic: "PLAN-1", repository: "demo", credential, briefs: { folder: "Brief", set: "checkout" } },
    store, stateFile: join(dir, "studio-briefs.json"),
    // L'hôte, ses vraies fonctions sur ce dossier, à la place de l'API.
    host: { syncBrief: async (set, path, text, expect) => syncBriefOnHost(store, set, path, text, expect) },
    noteChange: async (ticket, change, paths) => { notified.push({ ticket, change, paths }); },
    // `dated` : le Studio date ses réponses (en-tête Date) ; `lag` : l'horloge de l'hôte retarde d'autant.
    send: opts.dated ? async (input, init) => {
      const r = await studio.send(input, init);
      const headers = new Headers(r.headers);
      headers.set("date", new Date(studio.clock).toUTCString());
      return new Response(r.body, { status: r.status, headers });
    } : studio.send,
    now: () => studio.clock - (opts.lag ?? 0),
  });
  const file = (path: string) => join(store, "checkout", path);
  const read = (path: string) => existsSync(file(path)) ? readFileSync(file(path), "utf8") : null;
  return { studio, brief, run, store, file, read, notified };
}

test("a Studio document crosses once it has settled, stops the tickets holding it, and a set change goes back", { skip: NEEDS_PROC }, async (t) => {
  const { studio, brief, run, store, file, read, notified } = fixture(t);
  const prd = studio.add("document", "PRD", brief.id, "# PRD\n\nv1\n");
  assert.deepEqual((await run()).problems, []);
  assert.equal(read("PRD.md"), null, "a document still being typed does not cross");
  studio.clock += SETTLE_MS;
  assert.deepEqual((await run()).problems, []);
  assert.equal(read("PRD.md"), "# PRD\n\nv1\n");
  assert.ok(readPilotMarks(store, "checkout")["PRD.md"], "the Studio's file is protected from a push until pulled");

  setLinksOnHost(store, "T-1", ["checkout/PRD.md"]);
  studio.edit(prd, "# PRD\n\nv2\n");
  await run();
  assert.equal(read("PRD.md"), "# PRD\n\nv1\n");
  studio.clock += SETTLE_MS;
  assert.deepEqual((await run()).problems, []);
  assert.equal(read("PRD.md"), "# PRD\n\nv2\n");
  assert.deepEqual(notified, [{ ticket: "T-1", change: 1, paths: ["checkout/PRD.md"] }]);

  // Un dépôt change le fichier : il part au Studio avec la révision lue.
  writeFileSync(file("PRD.md"), "# PRD\n\nv3\n");
  await run();
  assert.equal(prd.content, "# PRD\n\nv3\n");
  studio.clock += SETTLE_MS;
  studio.writes.length = 0;
  await run();
  assert.deepEqual(studio.writes, [], "what the sync wrote does not come back");
});

test("a document changed on both sides is written on neither until the texts are equal", async (t) => {
  const { studio, brief, run, file, read } = fixture(t);
  const ux = studio.add("document", "UX", brief.id, "a\n");
  studio.clock += SETTLE_MS;
  await run();
  studio.edit(ux, "studio\n");
  writeFileSync(file("UX.md"), "set\n");
  studio.clock += SETTLE_MS;
  const { problems } = await run();
  assert.match(problems.join("\n"), /UX\.md: changed in the Studio/);
  assert.equal(read("UX.md"), "set\n");
  assert.equal(ux.content, "studio\n");
  writeFileSync(file("UX.md"), "studio\n");
  assert.deepEqual((await run()).problems, []);
  writeFileSync(file("UX.md"), "after\n");
  await run();
  assert.equal(ux.content, "after\n", "the pair works again once resolved");
});

test("a new file of the set is created in a Studio folder, replayed after a lost answer, and trashed when removed", async (t) => {
  const { studio, run, file } = fixture(t);
  mkdirSync(file("Notes"));
  writeFileSync(file("Notes/Quotas.md"), "# Quotas\n");
  studio.loseNextCreate = true;
  assert.match((await run()).problems.join("\n"), /Notes\/Quotas\.md/);
  await run();
  const docs = studio.nodes.filter((n) => n.kind === "document" && n.title === "Quotas");
  assert.equal(docs.length, 1, "the replay with the same key creates nothing more");
  const notes = studio.nodes.find((n) => n.kind === "folder" && n.title === "Notes")!;
  assert.equal(docs[0]!.parentId, notes.id);
  unlinkSync(file("Notes/Quotas.md"));
  await run();
  assert.equal(studio.doc("Quotas"), undefined);
});

test("brief-sync writes only over the hash the caller read", (t) => {
  const store = realpathSync(mkdtempSync(join(tmpdir(), "brief-sync-")));
  t.after(() => rmSync(store, { recursive: true, force: true }));
  const first = syncBriefOnHost(store, "checkout", "PRD.md", "v1\n", null);
  assert.equal(first.outcome, "written");
  // Un dépôt est passé entre-temps : rien n'est écrasé.
  writeFileSync(join(store, "checkout", "PRD.md"), "pushed\n");
  assert.equal(syncBriefOnHost(store, "checkout", "PRD.md", "studio\n", first.hash).outcome, "moved");
  assert.equal(readFileSync(join(store, "checkout", "PRD.md"), "utf8"), "pushed\n");
  assert.throws(() => syncBriefOnHost(store, "checkout", "../x.md", "t", null), /path must be/);
});

test("the settle delay is counted on the Studio's clock, not on a host clock left behind", async (t) => {
  const { studio, brief, run, read } = fixture(t, { lag: 56 * 60_000, dated: true });
  studio.add("document", "Epic 3", brief.id, "# Epic 3\n");
  await run();
  assert.equal(read("Epic 3.md"), null);
  studio.clock += SETTLE_MS;
  await run();
  assert.equal(read("Epic 3.md"), "# Epic 3\n", "a host an hour behind still sees the document settle");
});

test("the Pilot's line names the set and the file, never the Studio's text", () => {
  // The Pilot reads the [forge] briefs prefix, the count of tickets touched and the paths it opens (pilot-prompt.md).
  // studioNotice takes no Studio text as an argument: the line cannot carry it, whatever lies between the fragments.
  assert.match(studioNotice("presences", "epic-3-partager.md", "arrived", null), /^\[forge\] briefs presences: .*\(\/workspace\/briefs\/presences\/epic-3-partager\.md\)/);
  assert.match(studioNotice("presences", "PRD.md", "changed", { number: 4, tickets: [{ ticket: "T-1", paths: ["presences/PRD.md"] }] }),
    /\(\/workspace\/briefs\/presences\/PRD\.md\); 1 tickets touched \(\/workspace\/briefs\/\.forge\/changes\/4\/\)$/);
});
