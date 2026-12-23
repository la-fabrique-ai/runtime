// Une option posée à l'envoi d'un brief vaut une fois (T-139). Règle 1 : le canal du Pilote ne la pose ni ne la rend, et un
// second `create-tickets` n'en reçoit rien ; règle 6 : le cas relevé à la QA de T-133 (des tickets créés plus tard depuis un
// même brief la recevaient tous) échoue sans le correctif.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import type { Connector } from "../src/tickets/connector.ts";
import { HostError, type HostApi } from "../src/orchestrator/host-client.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { setLinksOnHost } from "../../../host/src/services/briefs/write.ts";
import { spendBriefOptions, writeBriefOptions } from "../../../host/src/services/briefs/options.ts";
import { briefOptionsPath } from "../../../shared/src/ticket/brief-options.ts";

type Reply = { ok: boolean; [k: string]: unknown };

async function setup(spend?: (store: string, e: unknown) => unknown): Promise<{ d: ChannelDeps; tickets: Connector; store: string; logs: string[] }> {
  const store = mkdtempSync(join(tmpdir(), "forge-options-spent-"));
  mkdirSync(join(store, "shop"), { recursive: true });
  writeFileSync(join(store, "shop", "mock.md"), "mock\n");
  writeFileSync(join(store, "shop", "other.md"), "other\n");
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-options-spent-base-")));
  const logs: string[] = [];
  const host = {
    base: async () => ({ base: "main", present: true }),
    setLinks: async (t: string, b: string[]) => setLinksOnHost(store, t, b),
    spendOptions: async (e: unknown) => (spend ?? spendBriefOptions)(store, e) as number,
  } as unknown as HostApi;
  return { d: { tickets, problems: () => [], log: (l) => void logs.push(l), host, briefs: store }, tickets, store, logs };
}
const pilot = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req))) as Reply;
const item = (title: string, briefs: string[]) => ({ title, text: `${title}.`, repository: "web", briefs });
const create = (d: ChannelDeps, items: object[]) => pilot(d, { op: "create-tickets", tickets: items });
const optionsOf = async (tickets: Connector, r: Reply) =>
  Promise.all((r.tickets as string[]).map(async (id) => (await tickets.getTicket({ id })).options));

test("tickets created later from the same brief get nothing: the options are spent by the first create-tickets that cites it", async () => {
  const { d, tickets, store } = await setup();
  writeBriefOptions(store, "shop", ["mock.md"], { by: "alice", options: ["launch"] });
  const first = await create(d, [item("A", ["shop/mock.md"])]);
  assert.deepEqual(Object.keys((await optionsOf(tickets, first))[0]!), ["launch"]);
  const second = await create(d, [item("B", ["shop/mock.md"])]);
  const third = await create(d, [item("C", ["shop/mock.md"])]);
  assert.deepEqual([await optionsOf(tickets, second), await optionsOf(tickets, third)], [[undefined], [undefined]]);
});

test("every ticket of the call that cites the brief gets the option, then it is retired", async () => {
  const { d, tickets, store } = await setup();
  writeBriefOptions(store, "shop", ["mock.md", "other.md"], { by: "alice", options: ["approve-spec"], chain: true });
  const r = await create(d, [item("A", ["shop/mock.md"]), item("B", ["shop/mock.md", "shop/other.md"]), item("C", ["shop/mock.md"])]);
  const got = await optionsOf(tickets, r);
  assert.deepEqual(got.map((o) => Object.keys(o ?? {})), [["approve-spec"], ["approve-spec"], ["approve-spec"]]);
  assert.deepEqual(JSON.parse(readFileSync(briefOptionsPath(store, "shop"), "utf8")), {});
});

test("a new push of the brief with its options sets them again, for one more call", async () => {
  const { d, tickets, store } = await setup();
  writeBriefOptions(store, "shop", ["mock.md"], { by: "alice", options: ["launch"] });
  await create(d, [item("A", ["shop/mock.md"])]);
  writeBriefOptions(store, "shop", ["mock.md"], { by: "alice", options: ["launch"] });
  assert.deepEqual(Object.keys((await optionsOf(tickets, await create(d, [item("B", ["shop/mock.md"])])))[0]!), ["launch"]);
  assert.deepEqual(await optionsOf(tickets, await create(d, [item("C", ["shop/mock.md"])])), [undefined]);
});

test("a replay does not give a spent option back, and a ticket already there is not given options", async () => {
  const { d, tickets, store } = await setup();
  writeBriefOptions(store, "shop", ["mock.md"], { by: "alice", options: ["launch"] });
  const a = await create(d, [item("A", ["shop/mock.md"])]);
  const again = await create(d, [item("A", ["shop/mock.md"])]);
  assert.deepEqual(again.tickets, a.tickets);
  assert.equal((await tickets.getTicket({ id: (a.tickets as string[])[0]! })).options?.launch?.by, "alice");
  assert.deepEqual(JSON.parse(readFileSync(briefOptionsPath(store, "shop"), "utf8")), {});
});

test("when the host cannot retire the options, none is applied and the log says so", async () => {
  const { d, tickets, store, logs } = await setup(() => {
    throw new HostError("boom");
  });
  writeBriefOptions(store, "shop", ["mock.md"], { by: "alice", options: ["launch"] });
  const r = await create(d, [item("A", ["shop/mock.md"])]);
  assert.equal(r.ok, true);
  assert.deepEqual(await optionsOf(tickets, r), [undefined]);
  assert.ok(logs.some((l) => l.includes("shop/mock.md")), logs.join("\n"));
});

test("the Pilot's channel has no verb that sets or gives back an option, and write-brief refuses .forge", async () => {
  const { d, store } = await setup();
  writeBriefOptions(store, "shop", ["mock.md"], { by: "alice", options: ["launch"] });
  await create(d, [item("A", ["shop/mock.md"])]);
  for (const req of [{ op: "brief-options-spent", entries: [] }, { op: "spend-options", entries: [] }, { op: "set-brief-options", set: "shop", path: "mock.md" }]) {
    assert.equal((await pilot(d, req)).ok, false, JSON.stringify(req));
  }
  assert.equal((await pilot(d, { op: "write-brief", set: "shop", path: ".forge/options/shop.json", text: '{"mock.md":{}}' })).ok, false);
  assert.deepEqual(JSON.parse(readFileSync(briefOptionsPath(store, "shop"), "utf8")), {});
});

test("two calls that cite the brief at the same time: the one the host retires the options for gives them, the other none", async () => {
  const { d, tickets, store } = await setup();
  writeBriefOptions(store, "shop", ["mock.md"], { by: "alice", options: ["launch"] });
  const [a, b] = await Promise.all([create(d, [item("A", ["shop/mock.md"])]), create(d, [item("B", ["shop/mock.md"])])]);
  const got = [...(await optionsOf(tickets, a)), ...(await optionsOf(tickets, b))];
  assert.equal(got.filter((o) => o !== undefined).length, 1);
});
