// T-223.3 : l'hôte ne pose plus la pause d'un exécuteur à la lecture : la liste et la lecture d'un ticket rendent l'état et
// `paused` que le contrôle a calculés (règle 2 : le contrat vu du poste ; règle 3 : l'état vient d'une seule source).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleChannel, type ChannelDeps } from "../containers/control/src/orchestrator/channel.ts";
import { FakeHost, setup } from "../containers/control/tests/orchestrator-tick-helpers.ts";
import { readTicket, readTickets } from "../host/src/workstation-api/reads.ts";
import { ensureSocketDir, pilotSocketPath } from "../host/src/container-api/orchestrator-access.ts";
import { fakeContext } from "./lib/fake-context.ts";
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

test("the list and the whole ticket give the control's pause state and `paused`, which the host does not compute", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["agent-executor-1"]);
  host.executors[0]!.mission = { kind: "dev", ticket: "T-2", subtask: "T-2.1", repository: "web", branch: "agent/T-2.1", base: "main" };
  host.executors[0]!.pause = { by: "human", since: "2026-12-29T10:00:00.000Z" };
  const d = { tickets, problems: () => [], log: () => {}, host } as ChannelDeps;
  await control(d);
  const project = { repositories: {}, executors: { count: 1 }, briefs: { dir: join(home, "briefs") }, tickets: { base: join(home, "base") } } as unknown as ProjectConfig;
  // Aucune instance côté hôte : s'il lisait les marques, il n'aurait aucune pause à poser ; elle ne peut venir que du contrôle.
  const f = fakeContext();
  const line = ((await readTickets(f, project, {})).tickets as unknown as Record<string, unknown>[]).find((t) => t.id === "T-2")!;
  assert.equal(line.state, "waiting");
  assert.deepEqual(line.stateReason, { code: "executor-paused", id: "agent-executor-1" });
  const expected = [{ executor: "agent-executor-1", subtask: "T-2.1", by: "human", since: "2026-12-29T10:00:00.000Z" }];
  assert.deepEqual(line.paused, expected);
  const whole = (await readTicket(f, project, { id: "T-2" })) as unknown as Record<string, unknown>;
  assert.deepEqual([whole.state, whole.stateReason], [line.state, line.stateReason]);
});
