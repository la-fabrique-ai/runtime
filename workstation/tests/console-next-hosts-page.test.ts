// T-210.3: the Hosts page. The model of a card for each state of a host (rule 7), the closed forms of the terminal commands (rule 1: a host out of the pattern or an argv of another shape is
// refused, and attach/install name no host), a second click on a command already open shows it again (rule 3), and a closed connection leads to no request (rule 3: the page never asks by itself).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { HostCard, HostsState, Project } from "../console/engine/contract.ts";
import { hostCardModel } from "../console/screen-next/hosts/card-model.ts";
import { hostsPageModel } from "../console/screen-next/hosts/page-model.ts";
import { fakeMarker } from "./console-next-marker-fake.ts";
import { DecideStore, type Launcher } from "../console/screen-next/store/decide-store.ts";
import { HostsStore } from "../console/screen-next/store/hosts-store.ts";
import { terminalArgv } from "../console/screen-next/ticket/terminal-argv.ts";
import { make } from "./console-next-fixture.ts";

const NOW = Date.parse("2026-12-28T12:00:00.000Z");
const COMMIT = "9f3c2ab".padEnd(40, "0");
const cmds = (h: string) => ({ update: ["forge", "update", "--host", h], install: ["forge", "install", "--host", h], remove: ["forge", "remove", "--host", h] });
const project = (over: Partial<Project> = {}): Project => ({ host: "h", name: "H", reachable: true, connection: "connected", forge: { workstation: "b3c4d5e (2026-12-28)", host: "9f3c2ab (2026-12-20)", hostCommit: COMMIT }, ...over });
const card = (over: Partial<HostCard> = {}): HostCard => ({
  host: "h", kind: "remote", attached: false, repositories: ["web"], briefs: { folder: "~/b", set: "s" },
  lastRead: { at: "2026-12-28T10:00:00.000Z", version: "9f3c2ab (2026-12-20)", commit: COMMIT, project: { repositories: ["web"], executors: 2, mode: "supervised" } },
  lag: { state: "behind", count: 3 }, update: { state: "unknown" }, commands: cmds("h"), ...over,
});
const station = { folder: "~/forge", version: "b3c4d5e (2026-12-28)", origin: { state: "current" }, dependencies: "installed", screen: null } as const;
const model = (p: Project, c: HostCard | undefined, extra: { outputOpen?: boolean; reading?: boolean } = {}) =>
  hostCardModel({ project: p, card: c, station, reading: extra.reading ?? false, now: NOW, outputOpen: extra.outputOpen ?? false });
const rowOf = (m: ReturnType<typeof model>, id: string) => m.rows.find((r) => r.id === id);
const ids = (m: ReturnType<typeof model>) => m.rows.map((r) => r.id);
const gestures = (m: ReturnType<typeof model>, id: string) => rowOf(m, id)?.gestures.map((g) => g.id) ?? [];

test("an answering host that is behind says its lag and offers « Mettre à jour » and « Supprimer »", () => {
  const m = model(project(), card());
  assert.equal(m.state, "answering");
  assert.deepEqual(rowOf(m, "version")?.mark, { text: "3 commits de retard", tone: "warning" });
  assert.deepEqual(gestures(m, "version"), ["update"]);
  assert.deepEqual(m.gestures.map((g) => g.id), ["remove"]);
  assert.equal(rowOf(m, "connection")?.dot, "ok");
});

test("the lag is not said when it was counted for another commit than the one the host says now", () => {
  const m = model(project({ forge: { workstation: "w", host: "1111111 (2026-12-28)", hostCommit: "1".repeat(40) } }), card());
  assert.equal(rowOf(m, "version")?.mark, null);
});

test("an attached host has neither « Mettre à jour », « Installer » nor « Supprimer » (it carries « Détacher »); what the update left is unknown, never nothing", () => {
  const m = model(project(), card({ attached: true, commands: {} }));
  assert.deepEqual(gestures(m, "version"), []);
  assert.deepEqual(m.gestures.map((g) => g.id), ["detach"]);
  assert.equal(rowOf(m, "left")?.value, "inconnu sur ce poste");
  assert.equal(rowOf(m, "redo")?.value, "inconnu sur ce poste");
});

test("what the update left and what is to redo: rows only when there is something; « Voir la sortie » opens the output; « Installer » only for a host that answers", () => {
  const update = { state: "read" as const, at: "2026-12-20T09:41:00.000Z", redo: [{ todo: "playbook", command: "x", why: ["r"], canWait: true }], left: [{ name: "exec-3", reason: "restart" }], output: ["a", "b"] };
  const m = model(project(), card({ update }), { outputOpen: true });
  assert.deepEqual(gestures(m, "left"), ["output"]);
  assert.deepEqual(gestures(m, "redo"), ["install"]);
  assert.deepEqual(m.output?.lines, ["a", "b"]);
  const none = model(project(), card({ update: { ...update, redo: [], left: [] } }));
  assert.deepEqual(ids(none).filter((i) => i === "left" || i === "redo"), ["left"]);
  assert.deepEqual(gestures(none, "left"), ["output"]);
  const mute = model(project(), card({ update: { ...update, redo: [], left: [], output: [] } }));
  assert.deepEqual(ids(mute).filter((i) => i === "left" || i === "redo"), []);
  const silent = model(project({ reachable: false, connection: "unreachable" }), card({ update }));
  assert.deepEqual(gestures(silent, "redo"), []);
});

test("a Lima VM that does not answer keeps its card: stopped, the command as text, the last reading marked, no lag, no gesture but « Supprimer »", () => {
  const m = model(project({ reachable: false, connection: "unreachable" }), card({ kind: "lima", vm: "stopped", vmName: "forge-local" }));
  assert.equal(m.state, "silent");
  assert.equal(m.frame, "warning");
  assert.equal(rowOf(m, "state")?.command, "limactl start forge-local");
  assert.equal(rowOf(m, "version")?.mark, null);
  assert.equal(rowOf(m, "version")?.old, true);
  assert.deepEqual(gestures(m, "version"), []);
  assert.deepEqual(m.gestures.map((g) => g.id), ["remove"]);
  assert.equal(m.alias, null);
});

test("a silent host never read says so, and the inventory stands in", () => {
  const m = model(project({ reachable: false, connection: "unreachable", forge: undefined }), card({ lastRead: null, lag: null, deployed: "abc1234" }));
  assert.equal(rowOf(m, "version")?.value, "jamais lu");
  assert.match(rowOf(m, "version")?.detail ?? "", /abc1234/);
  assert.equal(rowOf(m, "state")?.command, null);
});

test("a closed connection: the row says refused and offers « Rouvrir » in full colour, with what to do under it", () => {
  const m = model(project({ connection: "awaiting-human" }), card());
  assert.equal(m.state, "closed");
  assert.equal(rowOf(m, "connection")?.dot, "alert");
  assert.deepEqual(rowOf(m, "connection")?.gestures.map((g) => [g.id, "look" in g ? g.look : undefined]), [["reopen", "primary"]]);
  assert.equal(m.note?.refused, null);
});

test("a card whose side of this machine is not read yet has shapes in its place; no host: the page has none", () => {
  const m = model(project(), undefined, { reading: true });
  assert.ok(m.rows.every((r) => r.reading === true));
  const page = hostsPageModel({ projects: [], state: undefined, now: NOW, outputOpen: new Set(), addOpen: false });
  assert.equal(page.none, true);
});

test("the terminal forms of the Hosts page are exact; a host out of the pattern, another shape, or a host named in attach are refused", () => {
  const ok = (kind: any, argv: string[], host = "h") => terminalArgv(kind, argv, "", host);
  assert.deepEqual(ok("update", ["forge", "update", "--host", "h"]), ["forge", "update", "--host", "h"]);
  assert.notEqual(ok("install-host", ["forge", "install", "--host", "h"]), null);
  assert.notEqual(ok("remove-host", ["forge", "remove", "--host", "h"]), null);
  assert.notEqual(ok("attach", ["forge", "attach"], ""), null);
  assert.notEqual(ok("install-new", ["forge", "install"], ""), null);
  assert.equal(ok("update", ["forge", "update", "--host", "h; rm"], "h; rm"), null);
  assert.equal(ok("update", ["forge", "update", "--host", "h", "--force"]), null);
  assert.equal(ok("update", ["forge", "install", "--host", "h"]), null);
  assert.equal(ok("remove-host", ["forge", "update", "--host", "h"]), null);
  assert.equal(ok("attach", ["forge", "attach", "evil"], ""), null);
  assert.equal(ok("install-new", ["forge", "install", "--host", "h"], ""), null);
  assert.equal(ok("update", ["forge", "update", "--host", "h"], "-bad"), null);
});

test("a second click on a command already open shows it again; a refused argv opens nothing", async () => {
  const started: string[][] = [], shown: string[] = [];
  const l: Launcher = { async start(a) { started.push(a); return "t1"; }, alive: () => true, show: (a) => { shown.push(a); } };
  const d = new DecideStore(l, fakeMarker().marker, () => "/home/x", () => {});
  assert.equal(await d.open("update", "h", "", "h", ["forge", "update", "--host", "h"], "t"), "opened");
  assert.equal(await d.open("update", "h", "", "h", ["forge", "update", "--host", "h"], "t"), "shown");
  assert.equal(started.length, 1);
  assert.equal(await d.open("remove-host", "h", "", "h", ["forge", "update", "--host", "h"], "t"), "refused");
  assert.equal(await d.open("attach", "", "", "", ["forge", "attach"], "t"), "opened");
  assert.equal(await d.open("attach", "", "", "", ["forge", "attach"], "t"), "shown");
});

test("the page asks the engine once for every card, and names only the hosts that do not answer (a closed connection is not asked)", async () => {
  const state: HostsState = { hosts: [card()], station, commands: { attach: ["forge", "attach"], install: ["forge", "install"] } };
  const projects = [project({ host: "a" }), project({ host: "b", reachable: false, connection: "unreachable" }), project({ host: "c", connection: "awaiting-human" })];
  const m = make({ "projects.list": () => projects, "hosts.state": () => state });
  await m.shell.refresh();
  const store = new HostsStore(m.shell, m.reader, m.now, () => {}, true);
  store.tick();
  await new Promise((r) => setImmediate(r));
  assert.equal(m.count("hosts.state"), 1);
  assert.deepEqual(m.calls.find((c) => c.action === "hosts.state")?.payload, { unreachable: ["b"] });
  store.tick(); // not due again: no second read
  assert.equal(m.count("hosts.state"), 1);
  assert.deepEqual(store.model().add.attach, ["forge", "attach"]);
});
