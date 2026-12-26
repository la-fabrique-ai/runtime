// Ce qu'un Studio qui sert le format d'échange ajoute à ses réponses (spec
// 2026-12-25-studio-exchange-format-design.md) : `document` sur le détail d'une tâche (l'en-tête et la description)
// et sur chaque ligne d'une liste (l'en-tête seul). Les faux Studios des tests passent leurs réponses par ici ;
// un item qui porte déjà `document` (même `undefined`) est laissé tel quel.
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

export function studioHeader(item: Obj): [string, string][] {
  const backlog = isObj(item.backlog) ? item.backlog.key : undefined;
  const status = isObj(item.status) ? { id: item.status.id ?? null, name: item.status.name ?? "Statut", category: item.status.category } : null;
  const sprint = isObj(item.sprint) ? item.sprint : null;
  // Les clés du Studio, dans son ordre, toutes écrites même vides (`clé: `).
  const lines: [string, unknown][] = [
    ["studio-id", item.id], ["studio-key", item.key], ["studio-backlog", backlog],
    ["studio-sprint", sprint?.name], ["studio-sprint-state", sprint?.state], ["studio-rank", item.rank],
    ["studio-type", item.type], ["studio-kind", item.kind], ["studio-title", item.title], ["studio-status", status],
    ["studio-priority", item.priority], ["studio-parent", null], ["studio-assignee", null], ["studio-estimate", null],
    ["studio-start", null], ["studio-due", null], ["studio-labels", []], ["studio-updated", item.updatedAt],
  ];
  return lines.map(([k, v]) => [k, text(v).replace(/[\r\n]/g, " ")]);
}

const document = (item: Obj, body: string | null): string =>
  `---\n${studioHeader(item).map(([k, v]) => `${k}: ${v}\n`).join("")}---\n${body ?? ""}`;

export function withDocuments<T>(value: T): T {
  if (!isObj(value)) return value;
  const out: Obj = { ...value };
  if (Array.isArray(out.items)) out.items = out.items.map((row) => (isObj(row) && !("document" in row) ? { ...row, document: document(row, null) } : row));
  if (isObj(out.item) && !("document" in out.item)) out.item = { ...out.item, document: document(out.item, text(out.item.description)) };
  return out as T;
}
