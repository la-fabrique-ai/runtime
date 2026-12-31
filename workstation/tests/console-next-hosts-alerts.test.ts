// T-225.3: the host's alerts on the Hosts page of the new console, under the host they are about, one row each; nowhere else. The engine hands them over on the list of projects
// (the `status` it reads for that list anyway), cleaned, so the page adds no reading.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project } from "../console/engine/contract.ts";
import { hostsPageModel } from "../console/screen-next/hosts/page-model.ts";
import { HostsStore } from "../console/screen-next/store/hosts-store.ts";
import { make } from "./console-next-fixture.ts";
import { runtime } from "./console-fixture.ts";

const UNREAD = "host monitoring: not read for 7 minutes (is the host service running?); the alerts below are its last result";
const MEMORY = "memory: the host uses 92% of its memory";
const project = (host: string, alerts?: string[]): Project => ({ host, name: host.toUpperCase(), reachable: true, connection: "connected", ...(alerts === undefined ? {} : { alerts }) });
const page = (projects: Project[]) => hostsPageModel({ projects, state: undefined, now: 0, outputOpen: new Set(), addOpen: false });
const alertRows = (card: { rows: { id: string; value: string }[] }) => card.rows.filter((r) => r.id.startsWith("alert-")).map((r) => r.value);

test("the page puts one row per alert under the host they are about, the « not read » line among them, and none under a host without alert", () => {
  const cards = page([project("a", [MEMORY, UNREAD]), project("b")]).cards;
  assert.deepEqual(alertRows(cards[0]!), [MEMORY, UNREAD]);
  assert.deepEqual(alertRows(cards[1]!), []);
  assert.equal(page([project("a", [])]).cards[0]!.rows.some((r) => r.id.startsWith("alert-")), false);
});

test("a text with markup is kept as it is: a row's value is a plain string the page draws as text", () => {
  const text = "<b>memory</b> `rm -rf` ${HOME} [x](http://e)";
  assert.deepEqual(alertRows(page([project("a", [text])]).cards[0]!), [text]);
});

test("the alerts reach no other place of the shell: no message band and no note, and the page asks the engine for nothing more than `hosts.state`", async () => {
  const m = make({ "projects.list": () => [project("a", [MEMORY])], "hosts.state": () => ({ hosts: [], station: { folder: "~/forge", version: "v", origin: { state: "current" }, dependencies: "installed", screen: null }, commands: { attach: ["forge", "attach"], install: ["forge", "install"] } }) });
  await m.shell.refresh();
  assert.equal(m.shell.message, null);
  const before = m.calls.length;
  const store = new HostsStore(m.shell, m.reader, m.now, () => {}, true);
  store.tick();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(m.calls.slice(before).map((c) => c.action), ["hosts.state"]);
  assert.deepEqual(alertRows(store.model().cards[0]!), [MEMORY]);
});

test("the engine puts the host's alerts, cleaned and bounded, on its project, and none for a host that says none", async (t) => {
  const r = runtime(t);
  r.put("hello", { protocol: 1, commit: "a".repeat(40), verbs: [], capabilities: ["status.host-alerts"] });
  r.put("status", { members: [], problems: null, tickets: null, hostAlerts: { lines: ["disk:\u0007 full\u202e", "  ", "x".repeat(500)], computedAt: "2026-12-29T10:00:00Z" } });
  const [first] = (await r.action("projects.list", {})).data as Project[];
  assert.equal(first!.alerts![0], "disk: full");
  assert.equal(first!.alerts!.length, 2);
  assert.equal(first!.alerts![1]!.length, 300);
  r.put("status", { members: [], problems: null, tickets: null, hostAlerts: { lines: [], computedAt: "2026-12-29T10:00:00Z" } });
  const [again] = (await r.action("projects.list", {})).data as Project[];
  assert.equal(again!.alerts, undefined);
});
