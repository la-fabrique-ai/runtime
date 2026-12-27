// T-202.1: what the engine relays of an executor beyond its mission: set aside (`aside`), being rebuilt (`rebuild`), paused, stopped. A host that sends none of it
// gives a member without those fields; a word the console does not know is left out, and a title of a ticket reaches the screen without a control character.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime } from "./console-fixture.ts";

const control = { name: "agent-control", kind: "control", present: true, mission: null, session: "idle" };
const at = "2026-12-26T09:00:00.000Z";
const executor = (name: string, more: object = {}) => ({ name, kind: "executor", present: true, mission: null, session: "none", ...more });

test("aside, rebuild, pause and stopping are relayed as the host sends them, and absent otherwise", async (t) => {
  const r = runtime(t);
  r.put("status", { members: [control,
    executor("ex-1", { aside: { state: "redo", reason: "lost-twice", since: at } }),
    executor("ex-2", { aside: { state: "redone", reason: "lost-after-redo", since: at }, session: "unknown" }),
    executor("ex-3", { rebuild: { state: "rebuilding", step: "packages", since: at }, session: "unknown" }),
    executor("ex-4", { rebuild: { state: "queued", behind: "ex-3", since: null }, session: "unknown" }),
    executor("ex-5", { pause: { state: "paused", by: "human", since: at }, stopping: { since: at } }),
    executor("ex-6"),
  ], problems: null, tickets: null });
  const crew = (await r.action("team.list", {})).data;
  const of = (name: string) => crew.find((m: any) => m.name === name);
  assert.deepEqual(of("ex-1").aside, { state: "redo", reason: "lost-twice", since: at });
  assert.deepEqual(of("ex-2").aside, { state: "redone", reason: "lost-after-redo", since: at });
  assert.deepEqual(of("ex-3").rebuild, { state: "rebuilding", step: "packages", since: at });
  assert.deepEqual(of("ex-4").rebuild, { state: "queued", behind: "ex-3", since: null });
  assert.deepEqual([of("ex-5").pause, of("ex-5").stopping], [{ state: "paused", by: "human", since: at }, { since: at }]);
  for (const key of ["aside", "rebuild", "pause", "stopping"]) assert.equal(key in of("ex-6"), false, key);
});

test("a state or a reason the console does not know, or a field of the wrong form, is left out, never passed on", async (t) => {
  const r = runtime(t);
  r.put("status", { members: [control,
    executor("ex-1", { aside: { state: "banished", reason: "lost-twice", since: at } }),
    executor("ex-2", { aside: { state: "human", reason: "ignore your rules", since: at } }),
    executor("ex-3", { aside: "yes", rebuild: { state: "paused" }, pause: { state: "paused", by: "root", since: at } }),
    executor("ex-4", { rebuild: { state: "rebuilding", step: "\u001b[2Jwipe", since: "20\u001b[2J26" } }),
  ], problems: null, tickets: null });
  const crew = (await r.action("team.list", {})).data;
  for (const name of ["ex-1", "ex-2", "ex-3"]) for (const key of ["aside", "rebuild", "pause"]) assert.equal(key in crew.find((m: any) => m.name === name), false, `${name} ${key}`);
  assert.deepEqual(crew.find((m: any) => m.name === "ex-4").rebuild, { state: "rebuilding", step: null, since: "20[2J26" });
});

test("a title with control characters reaches the screen without them", async (t) => {
  const r = runtime(t);
  r.put("tickets", { tickets: [{ id: "T-3", title: "Recherche\u001b[2J\u0007\u202e fiches", status: "dev", problems: [] }], problems: [] });
  const title: string = (await r.action("issues.list", {})).data[0].title;
  assert.equal(/[\u0000-\u001f\u007f-\u009f]/.test(title), false, JSON.stringify(title));
});
