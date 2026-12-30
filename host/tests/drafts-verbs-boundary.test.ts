// T-262.3, règle 1 : aucune voie d'un agent n'atteint les verbes `drafts.*` de l'humain. Un test par voie : l'API de conteneur d'un
// exécuteur, le canal du contrôle (l'orchestrateur vers l'hôte), le canal du Pilote et le canal réservé de l'orchestrateur.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { parseConfig } from "../src/services/config/config.ts";
import { handleMission, type ApiDeps } from "../src/container-api/missions.ts";
import { Journal } from "../src/container-api/journal.ts";
import { CONTROL, executorName, projectMembers } from "../src/services/project/project.ts";
import { createDraft, listDrafts } from "../src/services/briefs/drafts.ts";
import { openMarkdownBase } from "../../containers/control/src/tickets/markdown-base.ts";
import { handleChannel, type ChannelDeps } from "../../containers/control/src/orchestrator/channel.ts";
import type { HostApi } from "../../containers/control/src/orchestrator/host-client.ts";

const cfg = parseConfig("/c.json", {
  limits: { memory: "64MiB" },
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { base: "~/tickets" } },
});
const member = (name: string) => projectMembers(cfg.project!).find((m) => m.name === name)!;
const NOW = new Date("2026-12-30T10:00:00Z");
const VERBS = ["drafts.list", "drafts.read", "drafts.deposit", "drafts.delete"];

function setup(): { home: string; d: ApiDeps; store: string; stop: () => void } {
  const home = mkdtempSync(join(tmpdir(), "forge-drafts-boundary-"));
  process.env.FORGE_HOME = home;
  delete process.env.XDG_DATA_HOME;
  const fake = FakeIncus.withRuntime();
  for (const name of [CONTROL, executorName(1)]) fake.addInstance("agent-forge", name, { status: "Running" });
  const d: ApiDeps = { ctx: fakeContext({ incus: fake }), cfg, journal: Journal.open(join(home, "api", "journal.jsonl")), secrets: [], now: () => NOW, hostMemory: 2 ** 40 };
  return { home, d, store: join(home, ".local", "share", "agent-forge", "briefs"), stop: () => { rmSync(home, { recursive: true, force: true }); delete process.env.FORGE_HOME; } };
}

test("executor route and control socket: none of the four verbs exists, nothing is read, deposited or deleted", async () => {
  const s = setup();
  try {
    const draft = createDraft(s.store, { title: "Mine", text: "x" }, NOW);
    for (const caller of [executorName(1), CONTROL]) {
      for (const op of VERBS) {
        const r = await handleMission(s.d, member(caller), JSON.stringify({ op, id: draft.id, revision: 1, confirm: true })) as { ok: boolean };
        assert.equal(r.ok, false, `${caller} ${op}`);
      }
    }
    assert.equal(listDrafts(s.store).length, 1);
    assert.deepEqual(readdirSync(s.store).filter((n) => n !== ".forge"), []);
  } finally { s.stop(); }
});

test("Pilot channel and reserved channel of the orchestrator: none of the four verbs exists", async () => {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-drafts-boundary-base-")));
  const c: ChannelDeps = { tickets, problems: () => [], log: () => {}, host: {} as unknown as HostApi };
  for (const verbs of ["pilot", "human"] as const) {
    for (const op of VERBS) {
      const r = await handleChannel(c, JSON.stringify({ op, id: "00000000-0000-4000-8000-000000000000", revision: 1, confirm: true }), verbs) as { ok: boolean; error: string };
      assert.equal(r.ok, false, `${verbs} ${op}`);
      assert.match(r.error, /is not a verb of the channel/);
    }
  }
  assert.equal((await tickets.listTickets({})).tickets.length, 0);
});
