// L'étape et l'état d'un ticket dans les deux lectures (T-131.2) : `tickets.list` (le canal du contrôle, puis l'hôte) et
// `ticket.read` (l'hôte) appellent le même calcul, et rendent la même réponse pour le même ticket (règle 7) ; la forme
// des champs optionnels est un contrat avec le poste (règle 2).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../containers/control/src/tickets/markdown-base.ts";
import { handleChannel, type ChannelDeps } from "../containers/control/src/orchestrator/channel.ts";
import { readTicket, readTickets } from "../host/src/workstation-api/reads.ts";
import { ensureSocketDir, pilotSocketPath } from "../host/src/container-api/orchestrator-access.ts";
import { fakeContext } from "./lib/fake-context.ts";
import { reasonOk, STAGES, STATES, withPauses } from "../shared/src/ticket/stage-state.ts";
import { ticketReadResult } from "../shared/src/workstation-api/results.ts";
import type { ProjectConfig } from "../shared/src/config/project-config.ts";

let home: string;
let server: Server | null = null;
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir().length <= 16 ? tmpdir() : "/tmp", "fo-")));
  delete process.env.XDG_DATA_HOME;
  process.env.FORGE_HOME = home;
});
afterEach(() => {
  server?.close();
  rmSync(home, { recursive: true, force: true });
  delete process.env.FORGE_HOME;
});

// Le contrôle réel (la base Markdown et le canal) derrière la socket que l'hôte lit.
async function control(d: ChannelDeps): Promise<void> {
  ensureSocketDir();
  mkdirSync(join(pilotSocketPath(), ".."), { recursive: true });
  server = createServer((s) => {
    let buf = "";
    s.on("error", () => {});
    s.on("data", (c) => {
      buf += c.toString();
      const nl = buf.indexOf("\n");
      if (nl >= 0) void handleChannel(d, buf.slice(0, nl), "pilot").then((r) => s.end(`${JSON.stringify(r)}\n`));
    });
  });
  await new Promise<void>((r) => server!.listen(pilotSocketPath(), r));
}

const pick = (x: Record<string, unknown>) => ({ stage: x.stage, state: x.state, stateReason: x.stateReason, stateSince: x.stateSince });

test("the list and the whole ticket give the same stage and state, at each stage", async () => {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-stage-")));
  const d = { tickets, problems: () => [], log: () => {} } as ChannelDeps;
  await control(d);
  const make = async (status: Parameters<typeof tickets.setTicketStatus>[0]["status"]) => {
    const t = await tickets.createTicket({ title: status, description: "", repositories: [{ name: "web", base: "main" }] });
    await tickets.createSubtask({ ticket: t.id, repository: "web", position: 1, rank: 1, kind: "implementation", title: "s", text: "s" });
    if (status !== "todo") await tickets.setTicketStatus({ id: t.id, status });
    return t.id;
  };
  const ids: string[] = [];
  for (const s of ["todo", "spec", "dev", "qa", "human-review", "pr-review", "done", "cancelled"] as const) ids.push(await make(s));
  // Un développeur qui attend une réponse : « à vous ».
  const asked = await make("dev");
  await tickets.openRequest({ ticket: asked, subtask: `${asked}.1`, text: "?" });
  ids.push(asked);

  const project = { repositories: {}, executors: { count: 1 }, briefs: { dir: join(home, "briefs") }, tickets: { base: join(home, "base") } } as unknown as ProjectConfig;
  const f = fakeContext();
  const list = (await readTickets(f, project, { statuses: ["todo", "spec", "dev", "qa", "human-review", "pr-review", "done", "cancelled"] })).tickets as unknown as Record<string, unknown>[];
  assert.equal(list.length, ids.length);
  const seen = new Set<unknown>();
  for (const id of ids) {
    const line = list.find((l) => l.id === id)!;
    const whole = (await readTicket(f, project, { id })) as unknown as Record<string, unknown>;
    assert.deepEqual(pick(whole), pick(line), id);
    seen.add(line.stage);
    // La forme que le poste vérifie : une étape et un état de la liste fermée, une raison de la forme d'une raison.
    assert.ok(line.stage === undefined || (STAGES as readonly unknown[]).includes(line.stage));
    assert.ok(line.state === null || (STATES as readonly unknown[]).includes(line.state));
    assert.ok(line.stateReason === null || reasonOk(line.stateReason));
  }
  assert.deepEqual([...seen].sort(), ["cancelled", "development", "done", "pull-request", "qa", "request", "review", "spec"]);
  const byTitle = (t: string) => list.find((l) => l.title === t)!;
  assert.equal(byTitle("done").state, null);
  assert.equal(byTitle("human-review").state, "you");
  assert.deepEqual(list.find((l) => l.id === asked)!.stateReason, { code: "answer" });
});

test("a reply without the new fields is still a ticket.read reply: a host that does not render them", () => {
  const old = { ticket: { id: "T-1", title: "t", status: "dev" }, subtasks: [], requests: [], comments: [], actions: [] };
  assert.equal(ticketReadResult.safeParse(old).success, true);
  assert.equal(ticketReadResult.safeParse({ ...old, stage: "development", state: "running", stateReason: null, stateSince: null }).success, true);
});

test("the host's pause goes on a running or executor-free state only, never over what is yours or a replacement", () => {
  const paused = [{ executor: "agent-executor-1" }];
  const at = (state: "running" | "waiting" | "you", code?: string) => ({ stage: "development" as const, state, reason: code === undefined ? null : { code } as never, since: null });
  assert.deepEqual(withPauses(at("running"), paused).reason, { code: "executor-paused", id: "agent-executor-1" });
  assert.equal(withPauses(at("waiting", "executor-free"), paused).state, "waiting");
  assert.equal(withPauses(at("you", "answer"), paused).state, "you");
  assert.equal(withPauses(at("waiting", "mirror"), paused).reason?.code, "mirror");
  assert.equal(withPauses(at("running"), []).state, "running");
});
