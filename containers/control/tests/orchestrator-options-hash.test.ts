// Une option posée à l'envoi d'un brief vaut pour ce texte-là (T-139). Règle 1 : l'orchestrateur calcule lui-même
// l'empreinte du brief et ne se fie à aucune autre ; règle 2 : le format du fichier des options, écrit par l'hôte et lu par
// l'orchestrateur, et une entrée sans empreinte ; règle 6 : une option qui survivait à une réécriture du brief.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import type { Connector } from "../src/tickets/connector.ts";
import type { HostApi } from "../src/orchestrator/host-client.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { setLinksOnHost } from "../../../host/src/services/briefs/write.ts";
import { spendBriefOptions, writeBriefOptions } from "../../../host/src/services/briefs/options.ts";
import { briefOptionsPath, entryHash, readSetOptions } from "../../../shared/src/ticket/brief-options.ts";
import { hashBrief, type BriefLink } from "../../../shared/src/ticket/brief-links.ts";

type Reply = { ok: boolean; [k: string]: unknown };

async function setup(): Promise<{ d: ChannelDeps; tickets: Connector; store: string; logs: string[] }> {
  const store = mkdtempSync(join(tmpdir(), "forge-options-hash-"));
  mkdirSync(join(store, "shop", "stories"), { recursive: true });
  writeFileSync(join(store, "shop", "stories", "s1.md"), "story 1\n");
  writeFileSync(join(store, "shop", "stories", "annex.md"), "annex\n");
  writeFileSync(join(store, "shop", "mock.md"), "mock\n");
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-options-hash-base-")));
  const logs: string[] = [];
  const host = {
    base: async () => ({ base: "main", present: true }),
    setLinks: async (t: string, b: string[]) => setLinksOnHost(store, t, b), spendOptions: async (e: unknown) => void spendBriefOptions(store, e),
    // Ce que l'hôte fait d'un `write-brief` : le texte prend la place du fichier.
    writeBrief: async (set: string, path: string, text: string) => (writeFileSync(join(store, set, path), text), { tickets: [] }),
  } as unknown as HostApi;
  return { d: { tickets, problems: () => [], log: (l) => void logs.push(l), host, briefs: store }, tickets, store, logs };
}
const pilot = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req))) as Reply;
const create = (d: ChannelDeps, briefs: string[], title = "Cart") =>
  pilot(d, { op: "create-tickets", tickets: [{ title, text: "The cart.", repository: "web", briefs }] });
const optionsOf = async (tickets: Connector, r: Reply) => (await tickets.getTicket({ id: (r.tickets as string[])[0]! })).options;

test("a brief the Pilot rewrites after the push gives no option to the ticket created from it, and the log says why", async () => {
  const { d, tickets, store, logs } = await setup();
  writeBriefOptions(store, "shop", ["mock.md"], { by: "alice", options: ["launch"], chain: true });
  assert.equal((await pilot(d, { op: "write-brief", set: "shop", path: "mock.md", text: "mock, rewritten\n" })).ok, true);
  const r = await create(d, ["shop/mock.md"]);
  assert.equal(r.ok, true);
  const t = await tickets.getTicket({ id: (r.tickets as string[])[0]! });
  assert.equal(t.options, undefined);
  assert.equal(t.chain, undefined);
  assert.ok(logs.some((l) => l.includes("shop/mock.md")), logs.join("\n"));
});

test("a brief that is not rewritten still gives its options; a folder brief is the text of all its files", async () => {
  const { d, tickets, store } = await setup();
  writeBriefOptions(store, "shop", ["stories", "mock.md"], { by: "alice", options: ["launch"] });
  assert.deepEqual(Object.keys((await optionsOf(tickets, await create(d, ["shop/stories/s1.md"])))!), ["launch"]);
  writeBriefOptions(store, "shop", ["stories"], { by: "alice", options: ["launch"] });
  writeFileSync(join(store, "shop", "stories", "annex.md"), "annex, rewritten\n");
  assert.equal(await optionsOf(tickets, await create(d, ["shop/stories/s1.md"], "Cart 2")), undefined);
});

test("the hash the Pilot's link carries is not the one that counts: the orchestrator computes its own", async () => {
  const { d, tickets, store } = await setup();
  writeBriefOptions(store, "shop", ["mock.md"], { by: "alice", options: ["launch"] });
  const sent = hashBrief(store, "shop/mock.md");
  writeFileSync(join(store, "shop", "mock.md"), "something else\n");
  // Un lien qui garde le hash du texte envoyé, pour un fichier qui n'est plus celui-là.
  (d.host as unknown as { setLinks: (t: string, b: string[]) => Promise<BriefLink[]> }).setLinks = async () => [{ path: "shop/mock.md", hash: sent }];
  assert.equal(await optionsOf(tickets, await create(d, ["shop/mock.md"])), undefined);
});

test("the options file keeps the hash of the sent text in a field of its entry, the one entryHash computes from the folder", async () => {
  const { store } = await setup();
  writeBriefOptions(store, "shop", ["mock.md", "stories"], { by: "alice", options: ["launch"] });
  const on = JSON.parse(readFileSync(briefOptionsPath(store, "shop"), "utf8")) as Record<string, { hash: string }>;
  assert.equal(on["mock.md"]!.hash, hashBrief(store, "shop/mock.md"));
  assert.equal(on["stories"]!.hash, entryHash(store, "shop", "stories"));
  assert.match(on["stories"]!.hash, /^[0-9a-f]{64}$/);
});

test("an entry without a hash (written before T-139), or with a hash that is not one, ticks nothing", async () => {
  const { d, tickets, store } = await setup();
  const at = { by: "alice", at: "2026-12-23T08:00:00.000Z" };
  mkdirSync(join(store, ".forge", "options"), { recursive: true });
  writeFileSync(briefOptionsPath(store, "shop"), JSON.stringify({ "mock.md": { launch: at, chain: at } }));
  assert.equal(readSetOptions(store, "shop")["mock.md"]!.hash, undefined);
  const r = await create(d, ["shop/mock.md"]);
  const t = await tickets.getTicket({ id: (r.tickets as string[])[0]! });
  assert.deepEqual([t.options, t.chain], [undefined, undefined]);
  writeFileSync(briefOptionsPath(store, "shop"), JSON.stringify({ "mock.md": { launch: at, hash: "nope" } }));
  assert.equal(await optionsOf(tickets, await create(d, ["shop/mock.md"], "Cart 2")), undefined);
});
