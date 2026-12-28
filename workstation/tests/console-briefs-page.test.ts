// T-197, the page of a deposited brief (`briefs.page`): rule 1 (a name from the screen is a name of the root of a set and nothing else; a hostile name, title and ticket title leave cleaned),
// rule 2 (a host without `briefs.protocol`, `ticket.options` or `briefs.images` gives a page that says so, and nothing breaks) and what the cards read of the tickets, on a host stand-in's real answers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime, whole } from "./console-fixture.ts";

const DIRTY = /[\u202e\u200b\u001b<]/;
const CAPS = ["briefs.protocol", "briefs.images", "briefs.dates", "ticket.options"];
const HELLO = (capabilities: string[] = CAPS) => ({ protocol: 1, commit: "a".repeat(40), verbs: ["briefs.versions", "briefs.remove", "ticket.prepare", "ticket.option"], capabilities });
const line = (id: string, more: object = {}) => ({ id, title: `Ticket ${id}`, status: "todo", problems: [], briefs: ["notes/d/brief.md"], ...more });
const ticketWhole = (id: string, more: { status?: string; options?: string[]; version?: number; prepare?: boolean; links?: object[] } = {}) => {
  const base = whole(more.status ?? "todo");
  return {
    ...base, ticket: { ...base.ticket, id, options: (more.options ?? []).map((option) => ({ option, by: "alex", at: "2026-12-01T10:00:00.000Z" })) },
    briefs: more.links ?? [{ path: "notes/d/brief.md", hash: "a".repeat(64), version: more.version ?? 2, present: true }],
    actions: more.prepare === false ? [] : [{ verb: "ticket.prepare", params: {} }],
  };
};

function host(t: Parameters<typeof runtime>[0], { capabilities = CAPS, tickets = [line("T-2"), line("T-1")], reads = {} as Record<string, object>, set = "notes" } = {}) {
  const r = runtime(t);
  r.put("hello", HELLO(capabilities));
  r.put("briefs.list", { sets: [{ set, files: 3, bytes: 90, modified: "2026-01-01T00:00:00Z", pilot: 0, actions: [{ verb: "briefs.remove", params: { set } }] }] });
  r.put("tickets.list", { tickets, problems: [] });
  r.put("briefs.versions", { entries: { d: { version: 3, files: { "d/brief.md": "f".repeat(64) } } } });
  r.put("brief.read", [
    { set, files: [{ path: "d/brief.md", bytes: 20, text: true, modified: 1766800000000 }, { path: "d/pic.png", bytes: 70, text: false }, { path: "d/data.bin", bytes: 5, text: false }] },
    { path: `${set}/d/brief.md`, bytes: 20, text: "# The brief\nbody" },
  ]);
  for (const t of tickets) r.put(`ticket-${t.id}`, reads[t.id] ?? ticketWhole(t.id));
  return r;
}

test("the page of an entry: files, version, date, title, tickets by number with what the cards read, and what the host announces", async (t) => {
  const r = host(t, { tickets: [line("T-2"), line("T-1", { status: "spec", preparing: "interview" })], reads: { "T-1": ticketWhole("T-1", { status: "spec", version: 1, prepare: false, options: ["launch"] }) } });
  const { data, error } = await r.action("briefs.page", { set: "notes", entry: "d" });
  assert.equal(error, undefined);
  assert.deepEqual([data.title, data.version, data.modified, data.kind, data.main], ["The brief", 3, 1766800000000, "folder", "d/brief.md"]);
  assert.deepEqual(data.files.map((f: any) => [f.path, f.kind]), [["d/brief.md", "text"], ["d/data.bin", "other"], ["d/pic.png", "image"]]);
  assert.deepEqual(data.support, { images: true, options: true, protocol: true });
  assert.equal(data.removable, true);
  assert.deepEqual(data.tickets.map((x: any) => [x.key, x.version, x.canPrepare, x.preparing, x.options]), [["T-1", 1, false, "interview", ["launch"]], ["T-2", 2, true, null, []]]);
  // The preparation of T-1 has not given its spec: the button is off and says which ticket it waits for; the versions card names the ticket made from version 1.
  assert.deepEqual([data.next, data.waiting], [{ state: "waiting", key: "T-1" }, ["T-1"]]);
  assert.deepEqual(data.versions.older, [{ version: 1, tickets: [{ key: "T-1", changingBrief: false }] }, { version: 2, tickets: [{ key: "T-2", changingBrief: false }] }]);
  // T-1 is « spec » (a preparation is open) and T-2 is « todo »: both still take an option; T-1 has « launch », T-2 not.
  assert.deepEqual([data.options.state, data.options.options.launch.state, data.options.options.launch.on], ["ready", "some", ["T-1"]]);
});

test("a hostile name, title, text and ticket title leave cleaned", async (t) => {
  const r = runtime(t);
  r.put("hello", HELLO());
  r.put("briefs.list", { sets: [{ set: "notes", files: 2, bytes: 9, modified: "2026-01-01T00:00:00Z", pilot: 0 }] });
  r.put("tickets.list", { tickets: [line("T-1", { title: "Ex\u202eport\u001b[2J\u200b <b>x</b>", briefs: ["notes/d/brief.md"] })], problems: [] });
  r.put("briefs.versions", { entries: { d: { version: 1, files: {} } } });
  r.put("brief.read", [{ set: "notes", files: [{ path: "d/brief.md", bytes: 9, text: true }] }, { path: "notes/d/brief.md", bytes: 9, text: "# \u202eTi\u200btle\u001b[2J\nbody" }]);
  r.put("ticket-T-1", ticketWhole("T-1"));
  const { data } = await r.action("briefs.page", { set: "notes", entry: "d" });
  assert.equal(data.title, "Title[2J");
  assert.equal(DIRTY.test(JSON.stringify({ ...data, tickets: data.tickets.map((x: any) => ({ ...x, title: x.title.replace(/[<>]/g, "") })) })), false);
  assert.equal(/[\u202e\u200b\u001b]/.test(data.tickets[0].title), false);
});

test("a name that is not a name of the root of a set is refused before the host is asked anything", async (t) => {
  const r = host(t);
  const entries = ["..", "a/b", ".forge", "../x"];
  // One after the other: the engine runs in this process and each gesture changes the cwd.
  const refused = [];
  for (const entry of entries) refused.push(await r.action("briefs.page", { set: "notes", entry }));
  refused.push(await r.action("briefs.page", { set: "../notes", entry: "d" }));
  refused.push(await r.action("briefs.page", { set: "notes" } as any));
  assert.deepEqual(refused.map((x) => x.error !== undefined), refused.map(() => true));
  assert.equal(refused[4].error.code, "invalid_brief_set_name");
  assert.deepEqual(r.calls().map((c) => c.verb).filter((v) => v !== "status" && v !== "hello"), []);
});

test("an entry the host no longer holds is said, not shown empty", async (t) => {
  const r = host(t);
  const { error } = await r.action("briefs.page", { set: "notes", entry: "gone" });
  assert.match(error.message, /plus sur l’hôte/);
});

test("a host without briefs.protocol, ticket.options or briefs.images: the page says so, asks for none of them, and breaks nothing", async (t) => {
  const r = host(t, { capabilities: [] });
  const { data, error } = await r.action("briefs.page", { set: "notes", entry: "d" });
  assert.equal(error, undefined);
  assert.deepEqual(data.support, { images: false, options: false, protocol: false });
  assert.deepEqual([data.version, data.removable, data.options], [null, null, { state: "unknown" }]);
  // An image file is not offered as one: the host cannot give it.
  assert.equal(data.files.find((f: any) => f.path === "d/pic.png").kind, "other");
  assert.equal(r.calls().some((c) => c.verb === "briefs.versions" || c.verb === "briefs.list"), false);
  assert.equal(data.tickets.every((x: any) => x.options === null), true);
});

test("a ticket whose read fails is counted, and the cards do not guess: its offer and version are not known", async (t) => {
  const r = host(t);
  r.put("ticket-T-1", { v: 1, ok: false, error: { code: "internal", message: "m" } });
  const { data } = await r.action("briefs.page", { set: "notes", entry: "d" });
  const one = data.tickets.find((x: any) => x.key === "T-1");
  assert.deepEqual([data.unreadTickets, one.canPrepare, one.version, one.options], [1, null, null, null]);
  assert.equal(data.options.state, "unknown");
  assert.deepEqual(data.next, { state: "ready", key: "T-2" });
});

test("a ticket of the entry whose brief change is open is said, with the version it comes from", async (t) => {
  const r = host(t, { tickets: [line("T-1", { changing: { by: "alex", at: "2026-12-01T10:00:00Z", file: "brief", revision: 1 } }), line("T-2", { changing: { by: "alex", at: "2026-12-01T10:00:00Z", file: "spec", revision: 1 } })], reads: { "T-1": ticketWhole("T-1", { version: 1 }), "T-2": ticketWhole("T-2", { version: 3 }) } });
  const { data } = await r.action("briefs.page", { set: "notes", entry: "d" });
  assert.deepEqual(data.tickets.map((x: any) => [x.key, x.changingBrief]), [["T-1", true], ["T-2", false]]);
  assert.deepEqual(data.versions.older, [{ version: 1, tickets: [{ key: "T-1", changingBrief: true }] }]);
});

test("a link without a version says none: the ticket's version is not guessed", async (t) => {
  const r = host(t, { tickets: [line("T-1")], reads: { "T-1": ticketWhole("T-1", { links: [{ path: "notes/d/brief.md", hash: null, present: false }, { path: "notes/other/x.md", hash: null, present: true, version: 7 }] }) } });
  const { data } = await r.action("briefs.page", { set: "notes", entry: "d" });
  assert.equal(data.tickets[0].version, null);
  assert.deepEqual(data.tickets[0].links, [{ path: "d/brief.md", version: null, present: false }]);
  assert.deepEqual(data.versions.unknown, ["T-1"]);
});

test("the sets list says whether the removal is offered, and briefs.remove keeps the host's sentence when it refuses", async (t) => {
  const r = host(t);
  r.put("briefs.list", { sets: [{ set: "notes", files: 1, bytes: 1, modified: "2026-01-01T00:00:00Z", pilot: 0, actions: [] }, { set: "plain", files: 1, bytes: 1, modified: "2026-01-01T00:00:00Z", pilot: 0 }] });
  const sets = (await r.action("briefs.sets", {})).data.sets;
  assert.deepEqual(sets.map((s: any) => [s.set, s.removable]), [["notes", false], ["plain", undefined]]);
  r.put("briefs.remove", { v: 1, ok: false, error: { code: "refused", message: "T-4 comes from d and is not finished: nothing was removed" } });
  const refused = await r.action("briefs.remove", { set: "notes", brief: "d" });
  assert.match(refused.error.message, /T-4 comes from d and is not finished/);
  assert.equal((await r.action("briefs.remove", { set: "notes", brief: "../d" })).error.message, "Nom de brief invalide.");
  assert.equal(r.calls().filter((c) => c.verb === "briefs.remove").length, 1);
});
