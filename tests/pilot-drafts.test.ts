// T-262.2 : les verbes du Pilote pour un brouillon de brief (écrire, attendre, finir), et ce qu'aucune voie d'un agent ne peut :
// déposer un brief, supprimer un brouillon, créer un ticket.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "./lib/fake-context.ts";
import { FakeIncus } from "./lib/fake-incus.ts";
import { parseConfig } from "../host/src/services/config/config.ts";
import type { ApiDeps } from "../host/src/container-api/missions.ts";
import { handleMission } from "../host/src/container-api/missions.ts";
import { Journal } from "../host/src/container-api/journal.ts";
import { CONTROL, executorName, projectMembers } from "../host/src/services/project/project.ts";
import { declaredCapabilities } from "../host/src/workstation-api/capabilities.ts";
import { createDraft, listDrafts, markDraft, readDraft, writeDraft } from "../host/src/services/briefs/drafts.ts";
import { PILOT_DRAFTS_CAPABILITY } from "../shared/src/container-api/drafts.ts";
import { openMarkdownBase } from "../containers/control/src/tickets/markdown-base.ts";
import { handleChannel, type ChannelDeps } from "../containers/control/src/orchestrator/channel.ts";
import type { HostApi } from "../containers/control/src/orchestrator/host-client.ts";

const cfg = parseConfig("/c.json", {
  limits: { memory: "64MiB" },
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { base: "~/tickets" } },
});
const E1 = executorName(1);
const member = (name: string) => projectMembers(cfg.project!).find((m) => m.name === name)!;
const NOW = new Date("2026-12-30T10:00:00Z");

let home: string;
let d: ApiDeps;
const store = () => join(home, ".local", "share", "agent-forge", "briefs");
const call = (caller: string, req: Record<string, unknown>) => handleMission(d, member(caller), JSON.stringify(req));

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-pilot-drafts-"));
  process.env.FORGE_HOME = home;
  process.env.XDG_DATA_HOME = join(home, "data");
  const fake = FakeIncus.withRuntime();
  for (const name of [CONTROL, E1]) fake.addInstance("agent-forge", name, { status: "Running" });
  d = { ctx: fakeContext({ incus: fake }), cfg, journal: Journal.open(join(home, "api", "journal.jsonl")), secrets: ["tok-123"], now: () => NOW, hostMemory: 2 ** 40 };
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  delete process.env.FORGE_HOME;
  delete process.env.XDG_DATA_HOME;
});

// ------------------------------------------------------------ l'hôte : les deux verbes du contrôle

test("draft-write: the host draws the id; a write after ready puts the draft back to writing and raises the revision; draft-mark says asking or ready", async () => {
  const made = await call(CONTROL, { op: "draft-write", id: null, title: "A brief", text: "# One\n" }) as { ok: true; id: string; revision: number; state: string };
  assert.deepEqual([made.ok, made.revision, made.state], [true, 1, "writing"]);
  assert.deepEqual(await call(CONTROL, { op: "draft-mark", id: made.id, state: "asking" }), { ok: true, id: made.id, revision: 1, state: "asking" });
  assert.deepEqual(await call(CONTROL, { op: "draft-mark", id: made.id, state: "ready" }), { ok: true, id: made.id, revision: 1, state: "ready" });
  assert.deepEqual(await call(CONTROL, { op: "draft-write", id: made.id, title: "A brief", text: "# Two\n" }), { ok: true, id: made.id, revision: 2, state: "writing" });
  assert.equal(readDraft(store(), made.id)!.text, "# Two\n");
  // The journal keeps the id and the size, never the text.
  assert.ok(!readFileSync(join(home, "api", "journal.jsonl"), "utf8").includes("# Two"));
});

test("draft-write and draft-mark refuse an invented id, a path, a bad state; nothing is written outside .forge/drafts", async () => {
  const absent = "00000000-0000-4000-8000-000000000000";
  for (const req of [
    { op: "draft-write", id: absent, title: "T", text: "x" },
    { op: "draft-write", id: "../../etc", title: "T", text: "x" },
    { op: "draft-write", id: `${absent}/../x`, title: "T", text: "x" },
    { op: "draft-write", id: "my-brief", title: "T", text: "x" },
    { op: "draft-mark", id: absent, state: "ready" },
    { op: "draft-mark", id: "../x", state: "ready" },
    { op: "draft-mark", id: absent, state: "deposited" },
  ]) assert.equal((await call(CONTROL, req)).ok, false, JSON.stringify(req));
  assert.deepEqual(listDrafts(store()), []);
  assert.equal(existsSync(join(store(), "x")), false);
});

test("draft-write refuses a secret and an escape sequence, writes nothing, and never repeats the value", async () => {
  const secret = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
  for (const text of [`token ${secret}`, "plain \u001b[31mred"]) {
    const r = await call(CONTROL, { op: "draft-write", id: null, title: "T", text }) as { ok: boolean; error: string };
    assert.equal(r.ok, false);
    assert.ok(!r.error.includes(secret));
  }
  assert.deepEqual(listDrafts(store()), []);
});

test("draft-write: the 51st draft is refused with the way out", async () => {
  for (let i = 0; i < 50; i++) createDraft(store(), { title: `Draft ${i}`, text: "x" }, NOW);
  const r = await call(CONTROL, { op: "draft-write", id: null, title: "One more", text: "x" }) as { ok: boolean; error: string };
  assert.equal(r.ok, false);
  assert.match(r.error, /deposit or delete/);
});

test("the host announces the capability in status and in hello", async () => {
  const r = await call(CONTROL, { op: "status" }) as unknown as { capabilities: string[] };
  assert.ok(r.capabilities.includes(PILOT_DRAFTS_CAPABILITY));
  assert.ok((await declaredCapabilities()).includes(PILOT_DRAFTS_CAPABILITY));
});

// ------------------------------------------------------------ la frontière : une voie d'agent par voie

const GESTURES = ["draft-deposit", "draft-delete", "drafts.deposit", "drafts.delete", "deposit-draft", "delete-draft", "create-ticket-from-draft"];

test("boundary, executor route: no draft verb at all, so neither deposit nor delete", async () => {
  for (const op of ["draft-write", "draft-mark", ...GESTURES]) {
    const r = await call(E1, { op, id: null, title: "T", text: "x" }) as { ok: boolean; error: string };
    assert.equal(r.ok, false, op);
    assert.match(r.error, /is not a verb of the executor container/, op);
  }
});

test("boundary, orchestrator route to the host (control socket): deposit and delete do not exist", async () => {
  const draft = createDraft(store(), { title: "Mine", text: "x" }, NOW);
  for (const op of GESTURES) assert.equal((await call(CONTROL, { op, id: draft.id, revision: 1, set: "notes" })).ok, false, op);
  assert.notEqual(readDraft(store(), draft.id), null);
  assert.deepEqual(readdirSync(store()).filter((n) => n !== ".forge"), []);
});

// ------------------------------------------------------------ le canal du Pilote et le canal réservé

// L'hôte du canal : les vraies fonctions du brouillon, sur un dossier jetable ; `capabilities` dit ce qu'il annonce.
function channel(announces: boolean): { d: ChannelDeps; logs: string[] } {
  const logs: string[] = [];
  const host = {
    capabilities: () => (announces ? [PILOT_DRAFTS_CAPABILITY] : []),
    writeDraft: async (id: string | null, title: string, text: string) => {
      const x = id === null ? createDraft(store(), { title, text }, NOW) : writeDraft(store(), id, { title, text }, NOW);
      return { id: x.id, revision: x.revision, state: x.state };
    },
    markDraft: async (id: string, state: "asking" | "ready") => {
      const x = markDraft(store(), id, state, NOW);
      return { id: x.id, revision: x.revision, state: x.state };
    },
  } as unknown as HostApi;
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-pilot-drafts-base-")));
  return { d: { tickets, problems: () => [], log: (l) => void logs.push(l), host }, logs };
}
const pilot = (c: ChannelDeps, req: unknown) => handleChannel(c, JSON.stringify(req));

test("write-draft, ask-draft, finish-draft: the reply gives id, revision and state; a write after finish puts it back to writing", async () => {
  const { d: c, logs } = channel(true);
  const made = await pilot(c, { op: "write-draft", title: "A brief", text: "# One\n" }) as { ok: true; id: string };
  assert.deepEqual(made, { ok: true, id: made.id, revision: 1, state: "writing" });
  assert.deepEqual(await pilot(c, { op: "ask-draft", id: made.id }), { ok: true, id: made.id, revision: 1, state: "asking" });
  assert.deepEqual(await pilot(c, { op: "finish-draft", id: made.id }), { ok: true, id: made.id, revision: 1, state: "ready" });
  assert.deepEqual(await pilot(c, { op: "write-draft", id: made.id, title: "A brief", text: "# Two\n" }), { ok: true, id: made.id, revision: 2, state: "writing" });
  assert.ok(logs.every((l) => !l.includes("# Two")), logs.join("\n"));
});

test("the channel refuses an id the host did not give, by its shape, before the host is asked", async () => {
  const { d: c } = channel(true);
  for (const req of [
    { op: "write-draft", id: "../../x", title: "T", text: "x" },
    { op: "write-draft", id: "notes/cache.md", title: "T", text: "x" },
    { op: "ask-draft", id: "my-draft" },
    { op: "finish-draft", id: ".." },
    { op: "finish-draft", id: 7 },
  ]) assert.equal((await pilot(c, req)).ok, false, JSON.stringify(req));
  assert.deepEqual(listDrafts(store()), []);
  // A well-formed id the host never drew is refused by the host.
  assert.equal((await pilot(c, { op: "finish-draft", id: "00000000-0000-4000-8000-000000000000" })).ok, false);
});

test("a host that does not announce the capability, or has no draft verb: refused, nothing sent, nothing written", async () => {
  const { d: older } = channel(false);
  for (const req of [{ op: "write-draft", title: "T", text: "x" }, { op: "ask-draft", id: "00000000-0000-4000-8000-000000000000" }]) {
    const r = await pilot(older, req) as { ok: boolean; error: string };
    assert.equal(r.ok, false);
    assert.match(r.error, /older host/);
  }
  const { d: bare } = channel(true);
  delete (bare.host as { writeDraft?: unknown }).writeDraft;
  assert.equal((await pilot(bare, { op: "write-draft", title: "T", text: "x" })).ok, false);
  assert.deepEqual(listDrafts(store()), []);
});

test("write-draft refuses a title that is not one line and a text past the brief bound; the host's secret refusal comes back without the value", async () => {
  const { d: c } = channel(true);
  assert.equal((await pilot(c, { op: "write-draft", title: "two\nlines", text: "x" })).ok, false);
  assert.equal((await pilot(c, { op: "write-draft", title: "T", text: "x".repeat(1_048_577) })).ok, false);
  const secret = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
  const r = await pilot(c, { op: "write-draft", title: "T", text: `k ${secret}` }) as { ok: boolean; error: string };
  assert.equal(r.ok, false);
  assert.ok(!r.error.includes(secret));
  assert.deepEqual(listDrafts(store()), []);
});

test("boundary, Pilot channel and reserved channel: no verb deposits a brief, deletes a draft or creates a ticket from one", async () => {
  const { d: c } = channel(true);
  const draft = createDraft(store(), { title: "Mine", text: "x" }, NOW);
  for (const op of GESTURES) {
    for (const verbs of ["pilot", "human"] as const) {
      const r = await handleChannel(c, JSON.stringify({ op, id: draft.id, revision: 1, set: "notes", confirm: true }), verbs) as { ok: boolean; error: string };
      assert.equal(r.ok, false, `${verbs} ${op}`);
      assert.match(r.error, /is not a verb of the channel/);
    }
  }
  // The three Pilot verbs are not on the reserved channel either: the human writes no draft through it.
  for (const op of ["write-draft", "ask-draft", "finish-draft"]) {
    assert.equal((await handleChannel(c, JSON.stringify({ op, id: draft.id, title: "T", text: "x" }), "human")).ok, false, op);
  }
  assert.notEqual(readDraft(store(), draft.id), null);
  assert.equal(listDrafts(store()).length, 1);
  assert.equal((await c.tickets.listTickets({})).tickets.length, 0);
});
