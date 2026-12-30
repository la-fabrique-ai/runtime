// Le banc des tests d'options de brief (T-251.1, T-251.2) : un dossier des briefs, un hôte qui répond par un vrai socket, un orchestrateur sur ce socket.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../../host/src/services/config/config.ts";
import { configPath } from "../../host/src/services/config/paths.ts";
import { Journal } from "../../host/src/container-api/journal.ts";
import { handleMission, type ApiDeps } from "../../host/src/container-api/missions.ts";
import { HANDLERS } from "../../host/src/workstation-api/handlers.ts";
import { CONTROL, projectMembers } from "../../host/src/services/project/project.ts";
import { briefOptionsPath } from "../../shared/src/ticket/brief-options.ts";
import { openMarkdownBase } from "../../containers/control/src/tickets/markdown-base.ts";
import { handleChannel, type ChannelDeps } from "../../containers/control/src/orchestrator/channel.ts";
import { socketHost } from "../../containers/control/src/orchestrator/host-client.ts";
import { home, inControl, project, useHome } from "./control-fixture.ts";

useHome();

export type Reply = { ok: boolean; [k: string]: unknown };
export const store = () => join(home, ".local", "share", "agent-forge", "briefs");
export const T0 = Date.parse("2026-12-30T10:00:00Z");
export const tick = { match: "--json --full", stdout: JSON.stringify({ tickets: [], problems: [] }) };

// Un test : un dossier des briefs, un hôte qui répond par un socket, un orchestrateur sur ce socket, une horloge donnée.
export async function withForge(fn: (f: { d: ChannelDeps; now: { at: number }; base: ReturnType<typeof openMarkdownBase>; logs: string[]; tick: (options: string[]) => Promise<unknown> }) => Promise<void>): Promise<void> {
  mkdirSync(join(store(), "shop"), { recursive: true });
  writeFileSync(join(store(), "shop", "mock.md"), "mock\n");
  const fixture = project(inControl(), [tick]);
  const cfg = loadConfig(configPath());
  const now = { at: T0 };
  const api: ApiDeps = { ctx: fixture.ctx, cfg, journal: Journal.open(join(home, "api", "journal.jsonl")), secrets: [], now: () => new Date(now.at), hostMemory: 2 ** 40 };
  const sockDir = mkdtempSync(join(tmpdir(), "forge-opt-sock-"));
  const path = join(sockDir, "api.sock");
  const sockets: Socket[] = [];
  const server: Server = createServer((s) => {
    sockets.push(s);
    let buf = "";
    s.setEncoding("utf8");
    s.on("data", (c) => {
      buf += c;
      if (!buf.includes("\n")) return;
      void handleMission(api, projectMembers(cfg.project!).find((m) => m.name === CONTROL)!, buf.split("\n")[0]!).then((r) => s.end(`${JSON.stringify(r)}\n`));
    });
  });
  await new Promise<void>((r) => server.listen(path, r));
  const logs: string[] = [];
  const base = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-console-options-")));
  try {
    const d: ChannelDeps = { tickets: base, problems: () => [], log: (l) => void logs.push(l), host: { ...socketHost(path), base: async () => ({ base: "main", present: true, fetchedAt: null, deployKey: false, refreshWithinMs: 0 }) }, briefs: store() };
    const ticked = (options: string[]) => (HANDLERS["briefs.options-set"] as (...a: unknown[]) => Promise<unknown>)(fixture.ctx, cfg.project!, { set: "shop", entry: "mock.md", options }, "alice", Date.now() + 30_000);
    await fn({ d, now, base, logs, tick: ticked });
  } finally {
    sockets.forEach((s) => s.destroy());
    await new Promise((r) => server.close(r));
    rmSync(sockDir, { recursive: true, force: true });
  }
}
export const create = async (d: ChannelDeps, ...titles: string[]): Promise<Reply> => {
  const r = await create0(d, ...titles);
  assert.equal(r.ok, true, JSON.stringify(r));
  return r;
};
export const create0 = async (d: ChannelDeps, ...titles: string[]) =>
  (await handleChannel(d, JSON.stringify({ op: "create-tickets", tickets: titles.map((title) => ({ title, text: `${title}.`, repository: "web", briefs: ["shop/mock.md"] })) }))) as Reply;
export const optionsOf = async (base: ReturnType<typeof openMarkdownBase>, r: Reply) =>
  Promise.all((r.tickets as string[]).map(async (id) => Object.keys((await base.getTicket({ id })).options ?? {})));
export const file = () => JSON.parse(readFileSync(briefOptionsPath(store(), "shop"), "utf8")) as Record<string, Record<string, unknown>>;

