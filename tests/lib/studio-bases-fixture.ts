// Le faux Studio avec des bases : des documents rangés dans une base, leurs valeurs de colonne et leur révision
// (`docs/api-v1.md` du Studio, « Valeurs de colonne »). Une valeur ne bouge ni `updatedAt` ni `revision`.
import { FakeStudio, type SpecNode } from "./studio-briefs-fixture.ts";

type Row = { values: Record<string, unknown>; revision: string };

export class BasesStudio extends FakeStudio {
  rows = new Map<string, Row>();
  // Les requêtes reçues, la méthode et l'adresse : ce qu'un quota compte.
  asked: string[] = [];
  // Les seules colonnes qu'une écriture prend ; toute autre est `unknown_column`.
  columns = ["Priority", "Note", "Count"];
  // Le nombre d'écritures que quelqu'un d'autre devance.
  races = 0;
  // Ce qu'un document répond seul : 400 à tout format, ou plus de 1 Mio avec ses colonnes.
  broken = new Set<string>();
  oversize = new Set<string>();
  private tick = 0;

  row(title: string, parentId: string | null, content: string, values: Record<string, unknown>): SpecNode {
    const n = this.add("document", title, parentId, content);
    this.rows.set(n.id, { values, revision: "" });
    this.setValues(n, values);
    return n;
  }
  setValues(n: SpecNode, values: Record<string, unknown>) {
    const row = this.rows.get(n.id)!;
    Object.assign(row.values, values);
    row.revision = new Date(this.clock + ++this.tick).toISOString();
  }
  mirrored(n: SpecNode): string {
    const row = this.rows.get(n.id);
    const plain = this.document(n);
    if (row === undefined) return plain;
    const line = (v: unknown) => v === null ? "" : typeof v === "string" ? v : JSON.stringify(v);
    const lines = [`studio-base: {"id":"b","title":"Needs"}`, `studio-properties-revision: ${row.revision}`,
      ...Object.entries(row.values).map(([k, v]) => `${k}: ${line(v)}`)];
    return plain.replace(/\n---\n/, () => `\n${lines.join("\n")}\n---\n`);
  }

  constructor() {
    super();
    const plain = this.send;
    this.send = async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      this.asked.push(`${request.method} ${url.pathname}${url.search}`);
      const node = this.nodes.find((n) => url.pathname === `/api/v1/specs/${n.id}` && !n.trashed);
      const row = node === undefined ? undefined : this.rows.get(node.id);
      if (request.method === "PATCH" && node !== undefined) {
        const sent = await request.clone().json() as { properties?: Record<string, unknown>; propertiesRevision?: string };
        if (sent.properties !== undefined) return this.write(node, row, sent);
      }
      if (request.method === "GET" && node !== undefined) {
        if (this.broken.has(node.id)) return Response.json({ error: "broken" }, { status: 400 });
        if (this.oversize.has(node.id) && url.searchParams.get("format") === "document-properties") return Response.json({ node: "x".repeat(1024 * 1024) });
      }
      const response = await plain(input, init);
      if (!this.basesServed || !response.ok || url.pathname.startsWith("/api/v1/files/")) return response;
      const body = await response.json() as { nodes?: { id: string }[]; node?: { id: string; document?: string } };
      const held = (n: { id: string }) => this.rows.has(n.id) ? { propertiesRevision: this.rows.get(n.id)!.revision } : {};
      if (body.nodes) body.nodes = body.nodes.map((n) => ({ ...n, ...held(n) }));
      if (body.node && node !== undefined) {
        body.node = { ...body.node, ...held(node), ...(row && { properties: row.values }) };
        if (typeof body.node.document === "string" && url.searchParams.get("format") === "document-properties") body.node.document = this.mirrored(node);
      }
      return Response.json(body, { status: response.status });
    };
  }

  private write(n: SpecNode, row: Row | undefined, sent: { properties?: Record<string, unknown>; propertiesRevision?: string }): Response {
    if (row === undefined) return Response.json({ detail: "Not in a database." }, { status: 409 });
    if (this.races > 0) {
      this.races--;
      this.setValues(n, { Count: 100 + this.tick });
    }
    if (sent.propertiesRevision !== row.revision) {
      return Response.json({ code: "properties_conflict", currentPropertiesRevision: row.revision, properties: row.values }, { status: 409 });
    }
    const errors = Object.keys(sent.properties!).filter((k) => !this.columns.includes(k) && k !== "Type")
      .map((k) => ({ code: "unknown_column", path: ["properties", k], message: `No column\u202E ${k}.` }));
    if (errors.length > 0) return Response.json({ code: "invalid_properties", errors, columns: this.columns.map((name) => ({ name })) }, { status: 400 });
    const { Type: _automatic, ...values } = sent.properties!;
    this.setValues(n, values);
    this.writes.push(`COLUMNS ${n.title}`);
    return Response.json({ node: { ...this.view(n), properties: row.values, propertiesRevision: row.revision } });
  }
}
