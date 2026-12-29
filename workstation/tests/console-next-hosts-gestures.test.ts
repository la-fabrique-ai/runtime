// T-211.2: the gestures of the Hosts page that act here. « Rouvrir »: a closed connection leads to no request until a click, a click makes exactly one, a refusal stays said (rule 3, and the
// spec's « une demande de signature par clic »). « Détacher »: asks first, a no removes nothing and runs nothing, only an attached host that is not a Lima VM carries it, never with « Supprimer »
// (rules 3 and 4). « Choisir un dossier »: lists through the engine, writes nothing until « Choisir ce dossier », « Fermer » changes nothing. The page calls the engine's actions and nothing else.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { HostCard, HostsState, Project } from "../console/engine/contract.ts";
import { HostsStore } from "../console/screen-next/store/hosts-store.ts";
import { make, refused } from "./console-next-fixture.ts";

const cmds = (h: string) => ({ update: ["forge", "update", "--host", h], install: ["forge", "install", "--host", h], remove: ["forge", "remove", "--host", h] });
const card = (host: string, over: Partial<HostCard> = {}): HostCard => ({
  host, kind: "remote", attached: false, repositories: ["web"], briefs: { folder: "~/b", set: "s" }, lastRead: null, lag: null, update: { state: "unknown" }, commands: cmds(host), ...over,
});
const station = { folder: "~/forge", version: "v", origin: { state: "current" }, dependencies: "installed", screen: null } as const;
const state = (...cards: HostCard[]): HostsState => ({ hosts: cards, station, commands: { attach: ["forge", "attach"], install: ["forge", "install"] } });
const project = (host: string, over: Partial<Project> = {}): Project => ({ host, name: host, reachable: true, connection: "connected", ...over });
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

async function page(handlers: Parameters<typeof make>[0], projects: Project[], hosts: HostsState) {
  const m = make({ "projects.list": () => projects, "hosts.state": () => hosts, ...handlers });
  await m.shell.refresh();
  const store = new HostsStore(m.shell, m.reader, m.now, () => {}, true, () => {}, m.reader);
  store.tick(); await settle();
  const view = (id: string) => store.model().cards.find((c) => c.host === id)!;
  return { m, store, view };
}

test("« Rouvrir »: a refused connection makes no request on its own, a click makes exactly one, a second click while it is out adds none, the refusal stays said", async () => {
  const closed = project("h", { connection: "awaiting-human" });
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const p = await page({ "host.reconnect": async () => { await gate; return { connection: "awaiting-human" }; } }, [closed], state(card("h")));
  for (let i = 0; i < 5; i++) { p.m.shell.tick(); p.store.tick(); p.m.advance(10_000); }
  await settle();
  assert.equal(p.m.count("host.reconnect"), 0, "nothing asks without a click");
  const gesture = p.view("h").rows.find((r) => r.id === "connection")!.gestures[0]!;
  assert.equal(gesture.id, "reopen");
  const first = p.store.gestures.reopen("h");
  void p.store.gestures.reopen("h"); // a second click while the request is out
  assert.equal(p.m.count("host.reconnect"), 1);
  const busy = p.view("h").rows.find((r) => r.id === "connection")!.gestures[0]!;
  assert.equal("busy" in busy && busy.busy, true, "the button keeps its place and is not pressable");
  release(); await first; await settle();
  assert.equal(p.m.count("host.reconnect"), 1);
  assert.ok(p.view("h").note?.refused, "a refusal stays said");
  for (let i = 0; i < 5; i++) { p.m.shell.tick(); p.store.tick(); p.m.advance(10_000); }
  await settle();
  assert.equal(p.m.count("host.reconnect"), 1, "and nothing asks again by itself");
  await p.store.gestures.reopen("h");
  assert.equal(p.m.count("host.reconnect"), 2, "the next click makes one more");
  assert.deepEqual(p.m.calls.find((c) => c.action === "host.reconnect")?.payload, { host: "h" });
});

test("« Rouvrir »: an answer « connected » clears the refusal; an engine error is said, cleaned and bounded", async () => {
  const closed = project("h", { connection: "awaiting-human" });
  let answer: unknown = { connection: "connected" };
  const p = await page({ "host.reconnect": () => answer as any }, [closed], state(card("h")));
  await p.store.gestures.reopen("h");
  assert.equal(p.store.gestures.view().reopen.has("h"), false);
  answer = refused("failed", "x".repeat(900));
  await p.store.gestures.reopen("h");
  assert.ok((p.view("h").note?.refused ?? "").length <= 300);
});

test("« Détacher »: only an attached host that is not a Lima VM carries it, and never next to « Supprimer »", async () => {
  const p = await page({}, [project("a"), project("b"), project("c")], state(card("a", { attached: true, commands: {} }), card("b"), card("c", { attached: true, kind: "lima", commands: {} })));
  assert.deepEqual(p.view("a").gestures.map((g) => g.id), ["detach"]);
  assert.deepEqual(p.view("b").gestures.map((g) => g.id), ["remove"]);
  assert.deepEqual(p.view("c").gestures.map((g) => g.id), []);
  p.store.gestures.askDetach("b"); p.store.gestures.askDetach("c");
  assert.equal(p.view("b").ask, null);
  assert.equal(p.view("c").ask, null);
  await p.store.gestures.confirmDetach("b");
  assert.equal(p.m.count("hosts.detach"), 0);
});

test("« Détacher »: the question opens in the card; « Annuler » removes nothing and runs nothing; « Détacher » asks the engine once and the list is the one it answered", async () => {
  const after = state(card("b"));
  const p = await page({ "hosts.detach": () => ({ host: "a", hosts: after }) }, [project("a"), project("b")], state(card("a", { attached: true, commands: {} }), card("b")));
  p.store.gestures.askDetach("a");
  assert.ok(p.view("a").ask);
  p.store.gestures.cancelDetach("a");
  await p.store.gestures.confirmDetach("a"); // nothing is asked: the question is closed
  assert.equal(p.view("a").ask, null);
  assert.equal(p.m.count("hosts.detach"), 0);
  p.store.gestures.askDetach("a");
  const done = p.store.gestures.confirmDetach("a");
  void p.store.gestures.confirmDetach("a"); // a second yes while it works
  await done;
  assert.equal(p.m.count("hosts.detach"), 1);
  assert.deepEqual(p.m.calls.find((c) => c.action === "hosts.detach")?.payload, { host: "a" });
  assert.equal(p.view("a").ask, null);
  assert.equal(p.store.state?.phase === "ready" && p.store.state.value.hosts.length, 1);
});

test("« Détacher »: a refusal of the engine keeps the question open and says why", async () => {
  const p = await page({ "hosts.detach": () => refused("failed", "pas attaché") }, [project("a")], state(card("a", { attached: true, commands: {} })));
  p.store.gestures.askDetach("a");
  await p.store.gestures.confirmDetach("a");
  assert.equal(p.view("a").ask?.error, "pas attaché");
  assert.equal(p.view("a").ask?.busy, false);
});

test("« Choisir un dossier »: the picker lists, nothing is written until « Choisir ce dossier », « Fermer » changes nothing, the path sent is the listed one and the name", async () => {
  const list = { host: "h", path: "/home/x/docs", shown: "~/docs", parent: "/home/x", truncated: false, entries: [{ name: "briefs", briefs: 31, markdown: 0 }, { name: "notes", briefs: 7, markdown: 7 }] };
  const p = await page({ "briefs-folder.list": () => list, "briefs-folder.choose": () => ({ host: "h", path: "/home/x/docs/briefs", shown: "~/docs/briefs", set: "briefs" }) }, [project("h")], state(card("h")));
  await p.store.gestures.togglePicker("h");
  assert.deepEqual(p.m.calls.find((c) => c.action === "briefs-folder.list")?.payload, { host: "h" });
  assert.equal(p.view("h").picker?.canChoose, false);
  await p.store.gestures.choose("h"); // nothing selected
  assert.equal(p.m.count("briefs-folder.choose"), 0);
  p.store.gestures.select("h", "nope"); // not in the list
  assert.equal(p.view("h").picker?.canChoose, false);
  await p.store.gestures.togglePicker("h"); // « Fermer »
  assert.equal(p.view("h").picker, null);
  assert.equal(p.m.count("briefs-folder.choose"), 0);
  await p.store.gestures.togglePicker("h");
  p.store.gestures.select("h", "briefs");
  const reads = p.m.count("hosts.state");
  await p.store.gestures.choose("h");
  assert.deepEqual(p.m.calls.find((c) => c.action === "briefs-folder.choose")?.payload, { host: "h", path: "/home/x/docs/briefs" });
  assert.equal(p.view("h").picker, null, "chosen: the picker closes");
  await settle();
  assert.ok(p.m.count("hosts.state") > reads, "and the row is read again");
});

test("« Choisir un dossier »: a refusal of the engine keeps the picker open and says why; opening a folder lists that folder", async () => {
  const list = (payload: any) => ({ host: "h", path: payload.path ?? "/home/x", shown: "~", parent: payload.path === undefined ? null : "/home/x", truncated: false, entries: [{ name: "d", briefs: 0, markdown: 0 }] });
  const p = await page({ "briefs-folder.list": list, "briefs-folder.choose": () => refused("failed", "hors du dossier personnel") }, [project("h")], state(card("h")));
  await p.store.gestures.togglePicker("h");
  p.store.gestures.openFolder("h", "d"); await settle();
  assert.deepEqual(p.m.calls.filter((c) => c.action === "briefs-folder.list").map((c) => c.payload), [{ host: "h" }, { host: "h", path: "/home/x/d" }]);
  p.store.gestures.openFolder("h", "../etc"); await settle(); // not a listed name: no read
  assert.equal(p.m.count("briefs-folder.list"), 2);
  p.store.gestures.select("h", "d");
  await p.store.gestures.choose("h");
  assert.equal(p.view("h").picker?.error, "hors du dossier personnel");
});
