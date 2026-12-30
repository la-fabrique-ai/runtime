// T-251.1 : les options cochées dans la console (`briefs.options-set`) arrivent sur les tickets que « Créer les tickets » fait naître.
// Les deux côtés sont les vrais, et le fil entre eux aussi : ce que l'hôte écrit, ce que l'orchestrateur lit et redemande, ce que le
// verbe `brief-options-spent` de l'hôte retire, par un vrai socket. Un faux qui répond « retiré » ne reproduirait pas la panne
// (le verbe n'avait pas de lecture : l'hôte le prenait pour `status`, et le nombre retiré arrivait à 0).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../host/src/services/config/config.ts";
import { configPath } from "../host/src/services/config/paths.ts";
import { Journal } from "../host/src/container-api/journal.ts";
import { handleMission, type ApiDeps } from "../host/src/container-api/missions.ts";
import { REQUEST_WINDOW_MS, writeBriefOptions } from "../host/src/services/briefs/options.ts";
import { HANDLERS } from "../host/src/workstation-api/handlers.ts";
import { CONTROL, projectMembers } from "../host/src/services/project/project.ts";
import { briefOptionsPath } from "../shared/src/ticket/brief-options.ts";
import { openMarkdownBase } from "../containers/control/src/tickets/markdown-base.ts";
import { handleChannel, type ChannelDeps } from "../containers/control/src/orchestrator/channel.ts";
import { socketHost } from "../containers/control/src/orchestrator/host-client.ts";
import { home, inControl, project, useHome } from "./lib/control-fixture.ts";

useHome();

type Reply = { ok: boolean; [k: string]: unknown };
const store = () => join(home, ".local", "share", "agent-forge", "briefs");
const T0 = Date.parse("2026-12-30T10:00:00Z");
const tick = { match: "--json --full", stdout: JSON.stringify({ tickets: [], problems: [] }) };

// Un test : un dossier des briefs, un hôte qui répond par un socket, un orchestrateur sur ce socket, une horloge donnée.
async function withForge(fn: (f: { d: ChannelDeps; now: { at: number }; base: ReturnType<typeof openMarkdownBase>; logs: string[]; tick: (options: string[]) => Promise<unknown> }) => Promise<void>): Promise<void> {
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
const create = async (d: ChannelDeps, ...titles: string[]): Promise<Reply> => {
  const r = await create0(d, ...titles);
  assert.equal(r.ok, true, JSON.stringify(r));
  return r;
};
const create0 = async (d: ChannelDeps, ...titles: string[]) =>
  (await handleChannel(d, JSON.stringify({ op: "create-tickets", tickets: titles.map((title) => ({ title, text: `${title}.`, repository: "web", briefs: ["shop/mock.md"] })) }))) as Reply;
const optionsOf = async (base: ReturnType<typeof openMarkdownBase>, r: Reply) =>
  Promise.all((r.tickets as string[]).map(async (id) => Object.keys((await base.getTicket({ id })).options ?? {})));
const file = () => JSON.parse(readFileSync(briefOptionsPath(store(), "shop"), "utf8")) as Record<string, Record<string, unknown>>;

test("an option ticked in the console is on the ticket created from the brief, with its author and time", async () => {
  await withForge(async ({ d, base, logs, tick: tickOptions }) => {
    await tickOptions(["launch"]);
    const r = await create(d, "A");
    const t = await base.getTicket({ id: (r.tickets as string[])[0]! });
    assert.deepEqual([t.options?.launch?.by, Object.keys(t.options ?? {})], ["alice", ["launch"]], logs.join("\n"));
    assert.match(t.options!.launch!.at, /^\d{4}-/);
  });
});

test("the options of the request go to every ticket of it, in one call and in two", async () => {
  await withForge(async ({ d, base, now, tick: tickOptions }) => {
    await tickOptions(["approve-spec", "launch"]);
    assert.deepEqual(await optionsOf(base, await create(d, "A", "B")), [["approve-spec", "launch"], ["approve-spec", "launch"]]);
    now.at += 5 * 60_000;
    assert.deepEqual(await optionsOf(base, await create(d, "C")), [["approve-spec", "launch"]]);
    assert.equal(file()["mock.md"]!.spent, new Date(T0).toISOString());
  });
});

test("a ticket created after the request is over gets nothing, and the entry is gone", async () => {
  await withForge(async ({ d, base, now, tick: tickOptions }) => {
    await tickOptions(["launch"]);
    await create(d, "A");
    now.at += REQUEST_WINDOW_MS;
    assert.deepEqual(await optionsOf(base, await create(d, "B")), [[]]);
    assert.deepEqual(file(), {});
  });
});

test("a later call does not lengthen the request: the window runs from the first spend", async () => {
  await withForge(async ({ d, base, now, tick: tickOptions }) => {
    await tickOptions(["launch"]);
    await create(d, "A");
    now.at += REQUEST_WINDOW_MS - 1000;
    assert.deepEqual(await optionsOf(base, await create(d, "B")), [["launch"]]);
    now.at += 2000;
    assert.deepEqual(await optionsOf(base, await create(d, "C")), [[]]);
  });
});

test("a brief rewritten between the click and the creation gets no option", async () => {
  await withForge(async ({ d, base, logs, tick: tickOptions }) => {
    await tickOptions(["launch"]);
    writeFileSync(join(store(), "shop", "mock.md"), "mock, rewritten\n");
    assert.deepEqual(await optionsOf(base, await create(d, "A")), [[]]);
    assert.ok(logs.some((l) => l.includes("not the text that was sent")));
  });
});

test("an entry left on the host is no use to a new ticket once the request is over, and a new click starts again", async () => {
  await withForge(async ({ d, base, now, tick: tickOptions }) => {
    await tickOptions(["launch"]);
    await create(d, "A");
    now.at += 3 * REQUEST_WINDOW_MS;
    assert.deepEqual(await optionsOf(base, await create(d, "B")), [[]]);
    writeBriefOptions(store(), "shop", ["mock.md"], { by: "alice", options: ["launch"], request: true });
    assert.deepEqual(await optionsOf(base, await create(d, "C")), [["launch"]]);
  });
});

test("the options of a push keep their behaviour: spent at the first call, whatever the clock", async () => {
  await withForge(async ({ d, base, now }) => {
    writeBriefOptions(store(), "shop", ["mock.md"], { by: "bob", options: ["launch"] });
    assert.deepEqual(await optionsOf(base, await create(d, "A")), [["launch"]]);
    assert.deepEqual(file(), {});
    now.at += 1000;
    assert.deepEqual(await optionsOf(base, await create(d, "B")), [[]]);
  });
});
