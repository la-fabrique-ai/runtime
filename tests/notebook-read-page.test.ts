import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VERBS } from "../shared/src/workstation-api/verbs.ts";
import { declaredCapabilities } from "../host/src/workstation-api/capabilities.ts";
import { fileNotebook } from "../containers/control/src/orchestrator/notebook.ts";
import { handleChannel, type ChannelDeps } from "../containers/control/src/orchestrator/channel.ts";

// T-212.1 : la suite des observations de `notebook.read` : le décalage et la taille de page.
const entry = (n: number, urgent = false) => ({
  id: `qa-1-${String(n).padStart(3, "0")}`, ticket: "T-1", event: null, at: new Date(Date.UTC(2026, 11, 1, 0, 0, n)).toISOString(),
  kind: urgent ? "vulnerability" as const : "idea" as const, files: [], title: `e${n}`, text: `text ${n}`, urgent, author: "qa" as const,
});
const deps = (count: number, urgentIds: number[] = []): ChannelDeps => {
  const notebook = fileNotebook(mkdtempSync(join(tmpdir(), "nb-page-")));
  for (let i = 0; i < count; i++) notebook.add(entry(i, urgentIds.includes(i)));
  return { tickets: {}, problems: () => [], log: () => {}, notebook } as unknown as ChannelDeps;
};
type Read = { ok: boolean; entries: { id: string; text: string }[]; truncated: boolean; notReturned: number; pending: string[] };
const read = (d: ChannelDeps, req: Record<string, unknown> = {}) => handleChannel(d, JSON.stringify({ op: "notebook", ...req }), "human") as unknown as Promise<Read>;

test("notebook.read: the schema takes a bounded offset and page size, and nothing else", () => {
  const ok = (p: unknown) => VERBS["notebook.read"].params.safeParse(p).success;
  assert.ok(ok({}) && ok({ offset: 0, limit: 1 }) && ok({ offset: 100_000, limit: 100 }));
  for (const bad of [{ offset: -1 }, { offset: 100_001 }, { offset: 1.5 }, { limit: 0 }, { limit: 101 }, { limit: "5" }, { page: 1 }]) assert.equal(ok(bad), false, JSON.stringify(bad));
});

test("notebook.read: the host announces the page entries", async () => {
  assert.ok((await declaredCapabilities()).includes("notebook.read-page"));
});

test("notebook.read: without entries the first 100 come back and the text of every pending observation too", async () => {
  const r = await read(deps(130));
  assert.equal(r.entries.length, 130);
  assert.ok(r.entries.every((e) => e.text.length > 0));
  assert.equal(r.truncated, false);
  assert.equal(r.pending.length, 130);
});

test("notebook.read: out of bounds offset or size is refused by the channel", async () => {
  const d = deps(3);
  for (const bad of [{ offset: -1 }, { limit: 0 }, { limit: 101 }, { offset: "1" }]) assert.equal((await read(d, bad)).ok, false, JSON.stringify(bad));
});

test("notebook.read: the page follows the order, urgent entries stay, and what is not returned is counted", async () => {
  // Observations en attente toutes : le cas où des textes en attente débordent est déjà couvert ; ici on met les observations de côté.
  const d = deps(5, [0]);
  const notebook = d.notebook!;
  for (const e of notebook.list().slice(0, 5)) notebook.setAside({ observation: e.id, reason: "vague", ref: null, at: e.at, event: null });
  const all = notebook.list().map((e) => e.id);
  const page = await read(d, { offset: 2, limit: 2 });
  assert.deepEqual(page.entries.map((e) => e.id), all.filter((id, i) => i === 0 || (i >= 2 && i < 4)));
  assert.equal(page.truncated, true);
  assert.equal(page.notReturned, 2);
});
