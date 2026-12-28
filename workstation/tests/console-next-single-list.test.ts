// One list a turn on the page « Tickets » (T-209.1): while the page is shown the frame's open list is derived from the whole list the page reads, so a 6 s window sends
// one `issues.list` (`all`); off the page the frame reads its own. The derivation is by `phase`, a read empties nothing, and the captures of a finished ticket are pruned
// by a whole read too.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CapturesCache } from "../src/services/captures/cache.ts";
import { openOf } from "../console/screen-next/store/shell-store.ts";
import { TicketsStore } from "../console/screen-next/store/tickets-store.ts";
import { make } from "./console-next-fixture.ts";
import { runtime } from "./console-fixture.ts";

const line = (key: string, phase: string, more: object = {}) => ({ key, title: `title ${key}`, status: phase === "done" ? "Terminé" : "En cours", phase, host: "a", ...more });
const WHOLE = [line("T-1", "dev"), line("T-2", "done"), line("T-3", "qa"), line("T-4", "cancelled"), line("T-5", "human-review")] as any[];
const settle = () => new Promise((r) => setImmediate(r));

function rig(list: (payload: any, n: number) => any) {
  let n = 0;
  const h = make({ "issues.list": (p) => list(p, ++n) });
  const page = new TicketsStore(h.shell, h.reader, h.now, () => {});
  return { ...h, page };
}
const listCalls = (h: { calls: { action: string; payload: any }[] }) => h.calls.filter((c) => c.action === "issues.list").map((c) => c.payload);
const ALL_OR_OPEN = (p: any) => (p.all === true ? WHOLE : openOf(WHOLE));

test("the page shown: a 6 s window with the frame's ticks and the page's sends one list, the whole one", async () => {
  const h = rig(ALL_OR_OPEN);
  await h.shell.refresh(); // the projects: the host is known
  const before = h.calls.length;
  h.page.open();
  for (let s = 0; s < 6; s++) { h.shell.tick(); h.page.tick(); await settle(); h.advance(1_000); }
  assert.deepEqual(h.calls.slice(before).filter((c) => c.action === "issues.list").map((c) => c.payload), [{ host: "a", all: true }]);
  assert.deepEqual((h.shell.issues.get("a") as any).value.map((i: any) => i.key), ["T-1", "T-3", "T-5"]);
});

test("the open list derived is what a direct open read gives, filtered on phase and in the host's order; the count of « à vous » follows", async () => {
  const direct = rig(ALL_OR_OPEN);
  await direct.shell.refresh();
  const fed = rig(ALL_OR_OPEN);
  await fed.shell.refresh();
  fed.page.open();
  await settle();
  assert.deepEqual(fed.shell.issues.get("a"), direct.shell.issues.get("a"));
  assert.deepEqual(fed.shell.you.get("a"), direct.shell.you.get("a"));
  // the label is the French one: only the phase counts
  assert.deepEqual(openOf([line("T-1", "done", { status: "En cours" }), line("T-2", "dev", { status: "Terminé" })] as any).map((i) => i.key), ["T-2"]);
});

test("a later whole read empties nothing and a failed one keeps the earlier list, marked old", async () => {
  const h = rig((p, n) => (p.all !== true ? [] : n === 2 ? WHOLE : n === 3 ? new Error("down") : WHOLE.slice(0, 3)));
  await h.shell.refresh(); h.page.open(); await settle();
  h.advance(7_000); h.page.tick();
  assert.equal(h.shell.issues.get("a")?.phase, "ready");
  await settle();
  const old: any = h.shell.issues.get("a");
  assert.equal(old.phase, "ready");
  assert.equal(old.stale, true);
  assert.equal(old.error, "down");
  assert.deepEqual(old.value.map((i: any) => i.key), ["T-1", "T-3", "T-5"]);
  h.advance(7_000); h.page.tick(); await settle();
  const fresh: any = h.shell.issues.get("a");
  assert.equal(fresh.stale, false);
  assert.deepEqual(fresh.value.map((i: any) => i.key), ["T-1", "T-3"]);
});

test("off the page the frame reads its own open list; closing the page gives it back", async () => {
  const h = rig(ALL_OR_OPEN);
  await h.shell.refresh();
  assert.deepEqual(listCalls(h), [{ host: "a" }]);
  h.page.open(); await settle(); h.page.close();
  h.advance(1);
  h.shell.tick(); h.shell.tick(); await settle();
  assert.deepEqual(listCalls(h).at(-1), { host: "a" });
});

test("a whole read prunes the captures of the tickets that are done or cancelled, and only those", async (t) => {
  const r = runtime(t);
  const line = (id: string, status: string) => ({ id, title: "Ticket " + id, status, priority: 0, waiting: 0, held: false, lastQa: null, prs: [], problems: [], subtasks: { ready: 0, inDev: 0, done: 0, cancelled: 0 } });
  r.put("tickets", { problems: [], tickets: [line("T-1", "dev"), line("T-2", "done"), line("T-3", "cancelled")] });
  const root = join(r.path(""), "captures", "forge-dev");
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20, 1)]);
  const cache = new CapturesCache(root);
  for (const [n, id] of ["T-1", "T-2", "T-3"].entries()) cache.put(id, n.toString(16).padStart(24, "0"), "png", png);
  await r.action("issues.list", { all: true });
  assert.equal(existsSync(join(root, "T-1")), true);
  assert.equal(existsSync(join(root, "T-2")), false);
  assert.equal(existsSync(join(root, "T-3")), false);
});
