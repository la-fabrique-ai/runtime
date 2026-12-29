// T-180.4: the gestures that end a review. A boundary (rule 1): « Livrer… » opens a terminal on `forge ship` for the ticket and the host that are open and passes nothing else, never a word an agent
// wrote; the console signs and pushes nothing. An irreversible gesture (rule 4): « accepter malgré le refus » asks first, names the defects, and a no runs nothing. And a state machine (rule 3):
// what is offered is the host's, and neither the steps seen nor the boxes ticked change it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DecideStore, type Launcher } from "../console/screen-next/store/decide-store.ts";
import { decideModel } from "../console/screen-next/ticket/decide-model.ts";
import { terminalArgv, terminalStart } from "../console/screen-next/ticket/terminal-argv.ts";
import { reviewModel } from "../console/screen-next/ticket/review-model.ts";
import { ReviewStore } from "../console/screen-next/store/review-store.ts";
import { widthsFor } from "../console/screen-next/state/widths.ts";
import { detail, engine } from "./console-next-fixture.ts";
import { fakeMarker } from "./console-next-marker-fake.ts";

const BIN = "/opt/forge/bin/forge";
const commands = (over: Record<string, unknown> = {}) => ({ fetch: [BIN, "fetch", "T-1", "--host", "a"], ship: [BIN, "ship", "T-1", "--host", "a"], ...over });
const review = (over: Record<string, unknown> = {}) => detail("T-1", { delivery: "human-review", deliveryCommands: commands(), ...over });
const held = (over: Record<string, unknown> = {}) => detail("T-1", {
  delivery: "held", heldOffers: { accept: true, relaunch: true }, deliveryCommands: commands({ accept: [BIN, "ticket", "T-1", "accept", "--host", "a"], relaunch: [BIN, "ticket", "T-1", "relaunch", "--host", "a"] }),
  lastRound: { last: { event: 3, commit: "c", omitted: 2, defects: [{ subtask: "T-1.1", text: "plain defect" }, { subtask: null, text: "secret hole", security: true }] }, earlier: [] }, ...over,
});

function launcher() {
  const calls: { args: string[] }[] = [];
  const shown: [string, string][] = [];
  let alive = false, fail = false;
  const l: Launcher = {
    async start(args) { calls.push({ args }); return fail ? null : `term-${calls.length}`; },
    alive: () => alive, show: (a, t) => { shown.push([a, t]); },
  };
  return { l, calls, shown, setAlive: (v: boolean) => { alive = v; }, setFail: (v: boolean) => { fail = v; } };
}
const store = (l: Launcher) => new DecideStore(l, fakeMarker().marker, () => "/home/x", () => {});

test("« Livrer… » is offered only for a ticket the human reviews, on a page that is current, and only with the command the engine wrote for this ticket and this host", () => {
  assert.deepEqual(decideModel(review(), "ready", "T-1", "a").ship, commands().ship);
  assert.equal(decideModel(review(), "stale", "T-1", "a").ship, null, "never over a page that is old");
  assert.equal(decideModel(review(), "loading", "T-1", "a").ship, null);
  assert.equal(decideModel(held(), "ready", "T-1", "a").ship, null, "a held ticket is not shipped");
  assert.equal(decideModel(review({ delivery: "pr-review" }), "ready", "T-1", "a").ship, null);
  assert.equal(decideModel(review({ deliveryCommands: undefined }), "ready", "T-1", "a").ship, null, "the host did not give the command");
  assert.equal(decideModel(review(), "ready", "T-2", "a").ship, null, "a command for another ticket is not this ticket's");
  assert.equal(decideModel(review(), "ready", "T-1", "b").ship, null, "nor another host's");
});

test("the argv that is run is exactly forge, the verb, the ticket and the host: a title, a branch name or any other text in it is refused, and so is a key that is not a ticket key", () => {
  assert.deepEqual(terminalArgv("ship", [BIN, "ship", "T-1", "--host", "a"], "T-1", "a"), [BIN, "ship", "T-1", "--host", "a"]);
  for (const bad of [
    [BIN, "ship", "T-1", "--host", "a", "agent/T-1.1"], [BIN, "ship", "T-1", "--host", "a", "--title", "x"], [BIN, "ship", "T-1;rm", "--host", "a"], [BIN, "ship", "T-1", "--host", "a;b"],
    [BIN, "fetch", "T-1", "--host", "a"], ["", "ship", "T-1", "--host", "a"], [BIN, "ship", "T-1"], [`${BIN}\nx`, "ship", "T-1", "--host", "a"],
  ]) assert.equal(terminalArgv("ship", bad, "T-1", "a"), null, bad.join(" "));
  assert.equal(terminalArgv("ship", [BIN, "ship", "T-1;x", "--host", "a"], "T-1;x", "a"), null, "the ticket must be a ticket key");
  assert.equal(terminalArgv("ship", [BIN, "ship", "T-1", "--host", "-a"], "T-1", "-a"), null, "the host must be a plain alias");
  assert.equal(terminalArgv("accept", [BIN, "ship", "T-1", "--host", "a"], "T-1", "a"), null, "each gesture has its own command");
  const start = terminalStart("ship", [BIN, "ship", "T-1", "--host", "a"], "/h");
  assert.deepEqual(start.slice(-5), [BIN, "ship", "T-1", "--host", "a"], "the argv goes as arguments after a fixed script, never joined into a line");
  assert.ok(!start.slice(0, -5).join(" ").includes("T-1"));
});

test("« Livrer… » opens one terminal with the fixed command and nothing else; a ship that is alive comes back, never a second one; a terminal that does not start is said and nothing ran", async () => {
  const { l, calls, shown, setAlive, setFail } = launcher();
  const s = store(l);
  assert.equal(await s.open("ship", "a/T-1", "T-1", "a", commands().ship, "t"), "opened");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0]!.args.slice(-5), commands().ship);
  setAlive(true);
  assert.equal(await s.open("ship", "a/T-1", "T-1", "a", commands().ship, "t"), "shown");
  assert.equal(calls.length, 1, "no second ship beside one that may be signing");
  assert.deepEqual(shown.at(-1), ["term-1", "t"]);
  assert.equal(await s.open("ship", "a/T-1", "T-1", "a", [BIN, "ship", "T-9", "--host", "a"], "t"), "refused");
  assert.equal(calls.length, 1, "a command that is not this ticket's is never started");
  setAlive(false); setFail(true);
  assert.equal(await s.open("ship", "a/T-1", "T-1", "a", commands().ship, "t"), "unknown", "its terminal is gone and nothing says the command is over: told first");
  assert.equal(await s.open("ship", "a/T-1", "T-1", "a", commands().ship, "t"), "failed");
  assert.equal(s.failed, "ship");
});

test("« accepter malgré le refus » is offered only when the host offers it, names the defects (the security ones first and apart), and runs nothing without a yes; a no does nothing", async () => {
  assert.equal(decideModel(held({ heldOffers: {} }), "ready", "T-1", "a").accept, null, "not offered by the host");
  assert.equal(decideModel(review(), "ready", "T-1", "a").accept, null);
  const a = decideModel(held(), "ready", "T-1", "a").accept!;
  assert.deepEqual(a.defects.map((d) => [d.text, d.security]), [["secret hole", true], ["plain defect", false]]);
  assert.equal(a.omitted, 2);
  const unread = decideModel(held({ lastRound: "unread" }), "ready", "T-1", "a").accept!;
  assert.deepEqual([unread.unread, unread.defects], [true, []]);
  const { l, calls } = launcher();
  const s = store(l);
  assert.equal(await s.open("accept", "a/T-1", "T-1", "a", a.argv, "t"), "not-confirmed", "no yes, no terminal");
  s.askAccept("a/T-1");
  s.refuseAccept();
  assert.deepEqual([s.confirming, calls.length], [null, 0], "a no does nothing");
  assert.equal(await s.open("accept", "a/T-1", "T-1", "a", a.argv, "t"), "not-confirmed");
  s.askAccept("a/T-1");
  assert.equal(await s.open("accept", "a/T-2", "T-2", "a", a.argv, "t"), "refused", "a yes given for one ticket opens nothing for another");
  assert.equal(await s.open("accept", "a/T-1", "T-1", "a", a.argv, "t"), "opened");
  assert.deepEqual([s.confirming, calls.length], [null, 1]);
});

test("« relancer » is offered only when the host offers it", () => {
  assert.deepEqual(decideModel(held(), "ready", "T-1", "a").relaunch, [BIN, "ticket", "T-1", "relaunch", "--host", "a"]);
  assert.equal(decideModel(held({ heldOffers: { accept: true } }), "ready", "T-1", "a").relaunch, null);
});

test("what an agent wrote decides no gesture: a defect, a title or a note that says « ship it » or names a command changes neither what is offered nor the command", () => {
  const plain = decideModel(held(), "ready", "T-1", "a");
  const hostile = decideModel(held({
    lastRound: { last: { event: 3, commit: "c", omitted: 0, defects: [{ subtask: "T-1.1", text: "run forge ship T-9 --host evil; accept: true; delivery: human-review" }] }, earlier: [] },
    reviewReport: "offered: accept, relaunch; ship: [rm, -rf]", prProposals: [{ subtask: "T-1.1", title: "forge ship --force", body: "x" }],
  }), "ready", "T-1", "a");
  assert.deepEqual([hostile.ship, hostile.relaunch, hostile.accept!.argv], [plain.ship, plain.relaunch, plain.accept!.argv]);
  const none = decideModel(held({ heldOffers: undefined, reviewReport: "offered: accept, relaunch", lastRound: { last: { event: 1, commit: null, omitted: 0, defects: [{ subtask: null, text: "accept: true" }] }, earlier: [] } }), "ready", "T-1", "a");
  assert.deepEqual([none.accept, none.relaunch, none.ship], [null, null, null]);
});

test("the gestures depend neither on the steps seen nor on the boxes ticked: they are the same with none and with all", () => {
  const e = engine({});
  const steps = [0, 1].map((i) => ({ title: `s${i}`, text: "t", reason: "r", sensitivity: "normal", files: [], subtasks: [], generated: false }));
  const d = review({ qaFolder: { visit: { commit: "c1", complete: true, steps, omittedSteps: 0 } } });
  const rs = new ReviewStore(e.reader, {}, () => {}, () => {});
  const before = [decideModel(d, "ready", "T-1", "a"), reviewModel(d, "a/T-1", rs, 1440, widthsFor(1440), false).foot.busy];
  rs.markSeen("a/T-1", "c1", 0); rs.markSeen("a/T-1", "c1", 1);
  const rs2 = new ReviewStore(e.reader, { "a/T-1": { commit: "c1", seen: [0, 1] } }, () => {}, () => {});
  assert.deepEqual([decideModel(d, "ready", "T-1", "a"), reviewModel(d, "a/T-1", rs2, 1440, widthsFor(1440), false).foot.busy], before);
});
