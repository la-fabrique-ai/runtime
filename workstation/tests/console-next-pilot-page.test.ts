// T-200.1: the page « Pilote » as a state machine (the state of the session, what the header says, the body, the button), the address of the
// Pilot's terminal, and the boundary of a ticket's title. No Herdr in it: a model over plain data.
import assert from "node:assert/strict";
import { test } from "node:test";
import { issueOf } from "../console/engine/from-runtime.ts";
import { pilotPageModel, NO_LIVE, type LiveState, type PilotInputs } from "../console/screen-next/pilot/page-model.ts";
import { TITLE_MAX } from "../console/screen-next/pilot/queue.ts";
import { pilotTerminalAddress, pilotTerminalFinished } from "../console/screen-next/pilot/terminal-address.ts";
import { menuModel } from "../console/screen-next/model/menu-model.ts";
import { make } from "./console-next-fixture.ts";

const LIVE: LiveState = { terminal: "live", agent: null };
const queued = (key: string, rank: number, on: string, extra: Record<string, unknown> = {}): any => ({ key, title: `title ${key}`, status: "x", pilot: { state: "waiting", on, since: "2026-12-25T10:00:00.000Z", queued: true, rank, ...extra } });
const input = (over: Partial<PilotInputs> = {}): PilotInputs => ({ session: "idle", live: LIVE, control: null, issues: [], ...over });

test("each state of the session gives its header, its body and its button, with and without a live terminal", () => {
  const cases: { name: string; input: PilotInputs; state: string; body: string; button: string | null }[] = [
    { name: "not read yet", input: input({ session: null, live: NO_LIVE, issues: null }), state: "reading", body: "skeleton", button: null },
    ...["none", "lost", "exited"].map((session) => ({ name: session, input: input({ session, live: NO_LIVE }), state: "none", body: "none", button: "start" })),
    { name: "free, terminal live", input: input({ session: "idle" }), state: "free", body: "terminal", button: "new-session" },
    { name: "free (done), no terminal found", input: input({ session: "done", live: NO_LIVE }), state: "free", body: "no-terminal", button: "new-session" },
    { name: "working", input: input({ session: "working" }), state: "working", body: "terminal", button: "new-session" },
    { name: "blocked", input: input({ session: "blocked" }), state: "blocked", body: "terminal", button: "new-session" },
    { name: "a word of a newer host", input: input({ session: "something-new" }), state: "unknown", body: "terminal", button: "new-session" },
  ];
  for (const c of cases) {
    const m = pilotPageModel(c.input);
    assert.deepEqual([m.state, m.body, m.button], [c.state, c.body, c.button], c.name);
  }
});

test("the live state of the terminal sharpens the host's word, and a finished terminal is no session", () => {
  assert.equal(pilotPageModel(input({ session: "idle", live: { terminal: "live", agent: "working" } })).state, "working");
  assert.equal(pilotPageModel(input({ session: "idle", live: { terminal: "live", agent: "blocked" } })).state, "blocked");
  assert.equal(pilotPageModel(input({ session: "working", live: { terminal: "live", agent: "idle" } })).state, "free");
  assert.equal(pilotPageModel(input({ session: "working", live: NO_LIVE })).state, "working", "no terminal: the host's word stands");
  assert.equal(pilotPageModel(input({ session: "working", live: { terminal: "finished", agent: null } })).state, "none");
  assert.equal(pilotPageModel(input({ session: null, live: { terminal: "live", agent: "working" } })).state, "working", "the host's reading has not come yet");
  assert.equal(pilotPageModel(input({ session: "lost", live: { terminal: "live", agent: "working" } })).state, "none", "the host says there is no session: only the host says so");
});

test("« à relancer »: the banner is up for a session that exists and follows old instructions, never for none, with no hour and no tool needed", () => {
  const stale = { pilotStale: true as const };
  const pending = { pilotRestart: { pending: { reason: "update", at: null } } };
  for (const control of [stale, pending]) {
    assert.equal(pilotPageModel(input({ session: "idle", control })).restart, true);
    assert.equal(pilotPageModel(input({ session: "working", control })).restart, true);
    assert.equal(pilotPageModel(input({ session: "none", live: NO_LIVE, control })).restart, false);
  }
  assert.equal(pilotPageModel(input({ control: { pilotRestart: { last: "2026-12-26T10:00:00.000Z" } } })).restart, false, "a last start alone is no restart owed");
  assert.equal(pilotPageModel(input({ control: {} })).restart, false);
});

test("« travaille » names the ticket in front of the queue and what it awaits, when the queue says it", () => {
  const issues = [queued("T-9", 2, "spec"), queued("T-3", 1, "questions"), { key: "T-1", title: "done", status: "x" }];
  const m = pilotPageModel(input({ session: "working", issues }));
  assert.deepEqual([m.head?.key, m.head?.on], ["T-3", "questions"]);
  const worked = pilotPageModel(input({ session: "working", issues: [queued("T-9", 2, "spec"), { key: "T-7", title: "t", status: "x", pilot: { state: "working", on: "split", since: "2026-12-25T10:00:00.000Z" } } as any] }));
  assert.deepEqual([worked.head?.key, worked.head?.on], ["T-7", "split"], "the ticket the host marks as worked on comes first");
  assert.equal(pilotPageModel(input({ session: "idle", issues })).head, null, "a free Pilot works on nothing");
  assert.equal(pilotPageModel(input({ session: "working", issues: [] })).head, null, "the queue says nothing: the line stays without a ticket");
});

test("the queue is in the order of rank, holds only queued tickets, is read with no session, and a host that gives no `pilot` leaves it unavailable while the page goes on", () => {
  const issues = [queued("T-9", 3, "spec"), queued("T-2", 1, "split"), queued("T-5", 2, "questions"), { key: "T-8", title: "done", status: "x", pilot: { state: "waiting", on: null, since: "2026-12-25T10:00:00.000Z" } }];
  const m = pilotPageModel(input({ session: "none", live: NO_LIVE, issues }));
  assert.equal(m.queue.kind, "ready");
  assert.deepEqual(m.queue.kind === "ready" ? m.queue.lines.map((l) => l.key) : [], ["T-2", "T-5", "T-9"]);
  const old = pilotPageModel(input({ session: "working", issues: [{ key: "T-1", title: "a", status: "x" } as any] }));
  assert.equal(old.queue.kind, "unavailable");
  assert.deepEqual([old.state, old.body, old.button, old.head], ["working", "terminal", "new-session", null]);
  assert.equal(pilotPageModel(input({ issues: null })).queue.kind, "reading");
});

test("a hostile title leaves cleaned by the engine and is cut by the page", () => {
  const hostile = `T\u001b[31mitle\u202e<b>\u200bx</b>${"é".repeat(400)}`;
  const line = issueOf({ id: "T-5", title: hostile, status: "spec", problems: [], pilot: { state: "waiting", on: "spec", since: "2026-12-25T10:00:00.000Z", queued: true, rank: 1 } } as any);
  const m = pilotPageModel(input({ session: "working", issues: [line] }));
  const shown = m.head?.title ?? "";
  assert.doesNotMatch(shown, /[\u0000-\u001f\u007f\u202e\u200b]/);
  assert.ok([...shown].length <= TITLE_MAX, "cut to the bound");
});

test("the terminal of the Pilot is the live `agent` terminal of the machine `<host>-control`; nothing when there is none or it is finished", () => {
  const t = (address: string, name: string, state: string) => ({ address, name, state });
  const list = [t("main-control/t1", "agent", "finished"), t("main-control/t2", "agent", "live"), t("main-control/t3", "shell", "live"), t("other-control/t1", "agent", "live"), t("main-exec-1/t1", "agent", "live")];
  assert.equal(pilotTerminalAddress(list, "main"), "main-control/t2");
  assert.equal(pilotTerminalAddress(list, "other"), "other-control/t1");
  assert.equal(pilotTerminalAddress(list, "mai"), null, "a machine whose name only starts alike is another");
  assert.equal(pilotTerminalAddress([t("main-control/t1", "agent", "finished")], "main"), null);
  assert.equal(pilotTerminalAddress([], "main"), null);
  assert.equal(pilotTerminalAddress(list, null), null);
  assert.equal(pilotTerminalFinished([t("main-control/t1", "agent", "finished")], "main"), true);
  assert.equal(pilotTerminalFinished(list, "main"), false);
});

test("the menu's « Pilote » opens a page of the new console and is the selected one there; the other entries are as before", () => {
  const t = make({});
  const entry = (page: "you" | "pilot") => menuModel(t.shell, page).entries.find((e) => e.key === "pilot")!;
  assert.deepEqual(entry("you").opens, { kind: "here", page: "pilot" });
  assert.equal(entry("pilot").selected, true);
  assert.equal(entry("you").selected, false);
  assert.deepEqual(menuModel(t.shell, "pilot").entries.map((e) => e.opens.kind === "old" ? e.opens.page : e.key), ["you", "tickets", "team", "notebook", "briefs", "pilot", "project"]);
});
