// T-128.1 : ce que le Pilote dépose au carnet passe les mêmes contrôles que la QA (règle 1 : une frontière de sécurité).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../containers/control/src/tickets/markdown-base.ts";
import { handleChannel, NOTEBOOK_READ_MAX, PILOT_OBSERVATIONS_MAX, type ChannelDeps } from "../containers/control/src/orchestrator/channel.ts";
import { fileNotebook } from "../containers/control/src/orchestrator/notebook.ts";
import { HostError, type HostApi } from "../containers/control/src/orchestrator/host-client.ts";
import { checkObservationTexts } from "../host/src/container-api/limits.ts";
import { ForgeError } from "../shared/src/system/context.ts";

const SECRET = "ghs_token-of-the-host-0123456789";
const ENTRY = { kind: "improvement", title: "Tidy the pager", files: ["web/pager.ts"], text: "The limit is named twice.\n\nRename it." };

// L'hôte : son vrai contrôle, avec une liste de secrets ; un refus de l'hôte arrive à l'orchestrateur en HostError.
const host = (): HostApi => ({
  checkNotebookEntry: async (e: { title: string; text: string; files: string[] }) => {
    try {
      checkObservationTexts(e, "entry", [SECRET]);
    } catch (err) {
      if (err instanceof ForgeError) throw new HostError(err.message);
      throw err;
    }
  },
}) as unknown as HostApi;

async function setup() {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-pilot-deposit-")));
  await tickets.createTicket({ title: "Paginate", description: "d", repositories: [{ name: "web", base: "main" }] });
  const notebook = fileNotebook(mkdtempSync(join(tmpdir(), "forge-pilot-notebook-")));
  const d: ChannelDeps = { tickets, problems: () => [], log: () => {}, host: host(), notebook };
  return { d, notebook };
}
const add = (d: ChannelDeps, more: object) => handleChannel(d, JSON.stringify({ op: "notebook-add", id: "T-1", ...ENTRY, ...more })) as Promise<{ ok: boolean; error?: string }>;

test("notebook-add: a secret in the title, the text or a file is refused, nothing is written, the refusal does not repeat it", async () => {
  const { d, notebook } = await setup();
  for (const bad of [{ title: `Leak ${SECRET}` }, { text: `see ${SECRET}` }, { files: [`web/${SECRET}.ts`] }]) {
    const r = await add(d, bad);
    assert.equal(r.ok, false);
    assert.match(r.error!, /secret/);
    assert.ok(!r.error!.includes(SECRET));
  }
  assert.deepEqual(notebook.list(), []);
});

test("notebook-add: without a host to check the entry, nothing is written", async () => {
  const { d, notebook } = await setup();
  assert.equal((await add({ ...d, host: null }, {})).ok, false);
  assert.deepEqual(notebook.list(), []);
});

test("notebook-add: an entry over the Pilot's bound for its ticket is refused and says so; an entry of a QA does not count", async () => {
  const { d, notebook } = await setup();
  notebook.add({ id: "qa-1-0", ticket: "T-1", event: "1", at: "2026-12-21T10:00:00.000Z", kind: "idea", files: [], title: "q", text: "t", urgent: false, author: "qa" });
  for (let i = 0; i < PILOT_OBSERVATIONS_MAX; i++) assert.equal((await add(d, {})).ok, true);
  const r = await add(d, {});
  assert.equal(r.ok, false);
  assert.match(r.error!, /most one ticket takes/);
  assert.equal(notebook.list("T-1").length, PILOT_OBSERVATIONS_MAX + 1);
});

test("notebook read: a cut read returns every urgent entry and says how many it left out", async () => {
  const { d, notebook } = await setup();
  const e = (i: number, urgent: boolean) => ({ id: `qa-${urgent ? "u" : "n"}-${i}`, ticket: "T-1", event: null, at: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(),
    kind: urgent ? "vulnerability" as const : "idea" as const, files: [], title: `e${i}`, text: "t", urgent, author: "qa" as const });
  const urgentCount = NOTEBOOK_READ_MAX + 3;
  for (let i = 0; i < urgentCount; i++) notebook.add(e(i, true));
  // Mises de côté : une observation en attente est toujours rendue (T-212.1), seule une autre est coupée.
  for (let i = 0; i < 7; i++) {
    notebook.add(e(i, false));
    notebook.setAside({ observation: e(i, false).id, reason: "vague", ref: null, at: e(i, false).at, event: null });
  }
  const r = await handleChannel(d, JSON.stringify({ op: "notebook" }), "human") as unknown as { entries: { urgent: boolean }[]; truncated: boolean; notReturned: number };
  assert.equal(r.entries.length, urgentCount);
  assert.ok(r.entries.every((x) => x.urgent));
  assert.deepEqual([r.truncated, r.notReturned], [true, 7]);
});

// Le verbe de l'hôte (le contrôle seul l'appelle) : le même contrôle que le rapport de QA, sur la liste de secrets de l'hôte.
test("host notebook-check: the control's request is checked with the QA report's function; an executor cannot call it", async () => {
  const { handleMission } = await import("../host/src/container-api/missions.ts");
  const { Journal } = await import("../host/src/container-api/journal.ts");
  const { OBSERVATION_TITLE_MAX } = await import("../shared/src/container-api/missions.ts");
  const dir = mkdtempSync(join(tmpdir(), "forge-check-api-"));
  const deps = { ctx: {}, cfg: {}, journal: Journal.open(join(dir, "journal.jsonl")), secrets: ["tok-123"], now: () => new Date("2026-12-22T10:00:00Z") } as never;
  const control = { name: "agent-control", kind: "control" } as never;
  const run = (who: unknown, req: object) => handleMission(deps, who as never, JSON.stringify({ op: "notebook-check", ...req }));
  const ok = { title: "t", text: "x", files: ["a.ts"] };
  assert.deepEqual(await run(control, ok), { ok: true });
  for (const bad of [{ title: "has tok-123" }, { text: "has tok-123" }, { files: ["tok-123"] }, { title: "x".repeat(OBSERVATION_TITLE_MAX + 1) }, { text: "  " }]) {
    const r = await run(control, { ...ok, ...bad }) as { ok: boolean; error?: string };
    assert.equal(r.ok, false);
    assert.ok(!r.error!.includes("tok-123"));
  }
  assert.equal(((await run({ name: "agent-executor-1", kind: "executor" }, ok)) as { ok: boolean }).ok, false);
});
