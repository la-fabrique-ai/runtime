// Le faux Studio des tests de la synchro des briefs : l'arbre des spécifications d'un backlog, ses révisions et ses
// clés d'idempotence, à l'heure d'une horloge qu'on avance. Il sert le format d'échange (spec
// 2026-12-25-studio-exchange-format-design.md) : `document` à la lecture avec `format=document` et dans la réponse
// d'une écriture, sauf pour un diagramme ; à l'écriture, `document` avec une révision en JSON, dont il ne garde que le corps.
// Un fichier (PDF, image) est un document `file` : son texte cité est gardé par l'adresse interne, servi par le chemin relatif.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import type { TestContext } from "node:test";
import { writeStudioFileOnHost } from "../../host/src/services/briefs/studio-files.ts";
import { syncBriefOnHost } from "../../host/src/services/briefs/write.ts";
import { createBriefSync } from "../../containers/control/src/studio/briefs.ts";
import { bodyOf, studioReading } from "../../shared/src/ticket/envelope.ts";

const origin = "https://studio.example";
export type SpecNode = {
  id: string; parentId: string | null; kind: "folder" | "document"; title: string; content: string | null; revision: string; updatedAt: string; trashed: boolean;
  docType?: string;
  // Les octets d'un fichier ; `announced` : ce que le Studio en dit, quand un test le fait mentir.
  bytes?: Buffer;
  announced?: { size?: number; sha256?: string };
};
// Le corps d'un document reçu, lu comme le Studio le lit (sa règle est reprise dans envelope.ts, avec ses cas).
const received = studioReading;

export class FakeStudio {
  // Un Studio d'avant le format : il ne rend jamais `document`.
  old = false;
  // Un Studio d'avant les bases : il refuse `format=document-properties` (400).
  basesServed = true;
  // Les types rendus sans `document`, même au format.
  bare = new Set(["diagram"]);
  // Un Studio d'avant les types : il ne rend pas `docType`.
  typed = true;
  // Appelé avant de rendre un document lu : ce qui change entre la liste et la lecture.
  onGet: (n: SpecNode) => void = () => {};
  // Des lignes de plus dans l'en-tête des documents rendus (un Studio fautif ou compromis), par titre.
  extra = new Map<string, string[]>();
  // Le quota : après ce nombre de lectures de documents, toute lecture répond 429. null : pas de quota.
  quotaAfterGets: number | null = null;
  // Un backlog sans epic : sa liste est vide.
  epics = true;
  // Les corps des écritures reçues, pour ce que les tests en vérifient.
  bodies: Record<string, unknown>[] = [];
  gets: string[] = [];
  nodes: SpecNode[] = [];
  clock = Date.parse("2026-12-06T10:00:00.000Z");
  // Les fichiers téléchargés, par nom ; `failFile` : le statut que rend le téléchargement d'un nom.
  downloads: string[] = [];
  failFile = new Map<string, number>();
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
  addFile(title: string, parentId: string | null, bytes: Buffer): SpecNode {
    const n = this.add("document", title, parentId);
    return Object.assign(n, { docType: "file", bytes });
  }
  replaceFile(n: SpecNode, bytes: Buffer) {
    n.bytes = bytes;
    this.stamp(n);
  }
  // Le texte gardé, dont chaque adresse interne devient le chemin du fichier depuis le dossier du document ; et l'inverse.
  served(n: SpecNode): string {
    const from = posix.dirname(this.pathOf(n));
    return (n.content ?? "").replace(/\/api\/files\/([0-9a-f-]{36})/g, (address, id) => {
      const file = this.nodes.find((x) => x.id === id && !x.trashed);
      return file === undefined ? address : posix.relative(from, this.pathOf(file));
    });
  }
  stored(text: string, parentId: string | null): string {
    const parent = this.nodes.find((x) => x.id === parentId);
    return text.replace(/(\]\()([^)]+)(?=\))/g, (link, open, path) => {
      const at = posix.join(parent === undefined ? "." : this.pathOf(parent), path);
      const file = this.nodes.find((x) => x.docType === "file" && !x.trashed && this.pathOf(x) === at);
      return file === undefined ? link : `${open}/api/files/${file.id}`;
    });
  }
  edit(n: SpecNode, content: string) {
    n.content = content;
    this.stamp(n);
  }
  doc(title: string) {
    return this.nodes.find((n) => !n.trashed && n.kind === "document" && n.title === title);
  }
  pathOf(n: SpecNode): string {
    const up = this.nodes.find((x) => x.id === n.parentId);
    return up === undefined ? n.title : `${this.pathOf(up)}/${n.title}`;
  }
  document(n: SpecNode): string {
    const more = (this.extra.get(n.title) ?? []).map((l) => `${l}\n`).join("");
    return `---\nstudio-id: ${n.id}\nstudio-type: ${n.docType ?? "page"}\nstudio-title: ${n.title}\nstudio-revision: ${n.revision}\nstudio-updated: ${n.updatedAt}\nstudio-backlog: PLAN\nstudio-path: ${this.pathOf(n)}\n${more}---\n${this.served(n)}`;
  }
  view(n: SpecNode, format = false) {
    return { id: n.id, parentId: n.parentId, kind: n.kind, title: n.title, updatedAt: n.updatedAt,
      ...(n.kind === "document" && { revision: n.revision, ...(this.typed && { docType: n.docType ?? "page" }) }),
      // Avec `document`, `content` n'est pas rendu ; un diagramme garde sa forme d'avant, sans `document`.
      ...(n.kind === "document" && (format && !this.old && !this.bare.has(n.docType ?? "page") ? { document: this.document(n) } : { content: this.served(n) })),
      ...(n.bytes !== undefined && { file: { href: `/api/v1/files/${n.id}`,
        size: n.announced?.size ?? n.bytes.length, sha256: n.announced?.sha256 ?? createHash("sha256").update(n.bytes).digest("hex") } }) };
  }
  send: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const json = (v: unknown, status = 200) => Response.json(v, { status });
    // La liste des epics, par laquelle la synchro s'assure du format avant sa première écriture.
    if (url.pathname === "/api/v1/items") return json({ items: !this.epics ? [] : [{ key: "PLAN-1", ...(!this.old && { document: "---\nstudio-key: PLAN-1\n---\n" }) }], nextCursor: null });
    if (url.pathname === "/api/v1/backlogs/PLAN/specs" && request.method === "GET") {
      return json({ backlog: { key: "PLAN" }, nodes: this.nodes.filter((n) => !n.trashed).map((n) => this.view(n)) });
    }
    if (url.pathname === "/api/v1/backlogs/PLAN/specs" && request.method === "POST") {
      const key = request.headers.get("idempotency-key")!;
      const known = this.replays.get(key);
      if (known) return json({ node: this.view(this.nodes.find((n) => n.id === known)!, true), replayed: true });
      const body = await request.json() as { kind: SpecNode["kind"]; title: string; content?: string; document?: string; docType?: string; parentId: string | null };
      this.bodies.push(body);
      const n = this.add(body.kind, body.title, body.parentId, body.document !== undefined ? this.stored(received(body.document), body.parentId) : body.content ?? null);
      if (body.docType !== undefined) n.docType = body.docType;
      this.replays.set(key, n.id);
      this.writes.push(`POST ${body.title}`);
      if (this.loseNextCreate) {
        this.loseNextCreate = false;
        throw new TypeError("connection reset");
      }
      return json({ node: this.view(n, true), replayed: false }, 201);
    }
    const wanted = url.pathname.match(/^\/api\/v1\/files\/([0-9a-f-]+)$/);
    if (wanted) {
      const file = this.nodes.find((x) => x.id === wanted[1] && !x.trashed && x.bytes !== undefined);
      if (file === undefined) return json({ status: 404 }, 404);
      this.downloads.push(file.title);
      const status = this.failFile.get(file.title);
      return status === undefined ? new Response(new Uint8Array(file.bytes!)) : json({ status }, status);
    }
    const m = url.pathname.match(/^\/api\/v1\/specs\/([0-9a-f-]+)$/);
    const n = m ? this.nodes.find((x) => x.id === m[1] && !x.trashed) : undefined;
    if (!n) return json({ status: 404 }, 404);
    if (request.method === "GET") {
      if (this.quotaAfterGets !== null && this.gets.length >= this.quotaAfterGets) return new Response("{}", { status: 429, headers: { "retry-after": "30" } });
      const format = url.searchParams.get("format");
      if (format !== null && format !== "document" && !(this.basesServed && format === "document-properties")) return json({ error: "format" }, 400);
      this.gets.push(n.title);
      this.onGet(n);
      return json({ node: this.view(n, format !== null) });
    }
    if (request.method === "PATCH") {
      const body = await request.json() as { content?: string; document?: string; revision: string };
      this.bodies.push(body);
      if (body.revision !== n.revision) return json({ currentRevision: n.revision }, 409);
      if (body.document !== undefined && body.content !== undefined) return json({ error: "content and document" }, 400);
      this.edit(n, body.document !== undefined ? this.stored(received(body.document), n.parentId) : body.content!);
      this.writes.push(`PATCH ${n.title}`);
      return json({ node: this.view(n, true) });
    }
    if (request.method === "DELETE") {
      n.trashed = true;
      this.writes.push(`DELETE ${n.title}`);
      return json({ trashedIds: [n.id] });
    }
    return json({}, 405);
  };
}

export function fixture(t: TestContext, opts: { lag?: number; dated?: boolean; studio?: FakeStudio } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "studio-briefs-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const credential = join(dir, ".credential");
  writeFileSync(credential, randomUUID(), { mode: 0o600 });
  const store = join(dir, "briefs");
  mkdirSync(join(store, "checkout"), { recursive: true });
  const studio = opts.studio ?? new FakeStudio();
  const brief = studio.add("folder", "Brief", null);
  const notified: { ticket: string; change: number; paths: string[] }[] = [];
  const run = createBriefSync({
    settings: { origin, backlog: "PLAN", epic: "PLAN-1", repository: "demo", credential, briefs: { folder: "Brief", set: "checkout" } },
    store, stateFile: join(dir, "studio-briefs.json"),
    // L'hôte, ses vraies fonctions sur ce dossier, à la place de l'API.
    host: {
      syncBrief: async (set, path, text, expect) => syncBriefOnHost(store, set, path, text, expect),
      syncBriefFile: async (set, path, bytes, expect) => writeStudioFileOnHost(store, set, path, bytes, expect),
    },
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
  // Le corps d'un fichier du jeu, sans son en-tête.
  const body = (path: string) => { const text = read(path); return text === null ? null : bodyOf(text); };
  return { dir, credential, studio, brief, run, store, file, read, body, notified, stateFile: join(dir, "studio-briefs.json") };
}

