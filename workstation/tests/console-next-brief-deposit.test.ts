// « Déposer un brief » of the new console (T-170.3): the folder is picked by the system, `briefs.push` takes it as given; a name the host refuses gives a
// step of naming; an outcome not known is read back before another deposit; a deposit whose notice to the Pilot did not go is told. Stand-in engine and picker.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BriefDeposit, isSetName, setNameFrom } from "../console/screen-next/store/brief-deposit.ts";
import { engine, refused } from "./console-next-fixture.ts";

function deposit(handlers: Record<string, (p: any) => any>, picked: string | null = "/home/x/Design notes") {
  const e = engine(handlers);
  const said: { text: string; tone: string }[] = [];
  let shown: string | null = "a";
  const d = new BriefDeposit(e.reader, e.reader, async () => picked, () => shown, (text, tone) => said.push({ text, tone }), () => {});
  return { d, said, ...e, move: (host: string | null) => { shown = host; } };
}

test("a set name is derived from a folder's name and is always a valid one", () => {
  assert.equal(setNameFrom("Design notes"), "design-notes");
  assert.equal(setNameFrom("Été 2026"), "ete-2026");
  for (const folder of ["Design notes", "2026", "###", "Été 2026", ""]) assert.ok(isSetName(setNameFrom(folder)), folder);
});

test("a folder is deposited as given, for the host shown; a folder name the host refuses gives a naming step, then the name goes with it", async () => {
  const t = deposit({ "briefs.push": (p) => (p.name ? { host: "a", set: p.name } : refused("invalid_brief_set_name", "nom refusé")) });
  await t.d.start("a");
  assert.equal(t.d.state.phase, "naming");
  assert.ok(t.d.state.phase === "naming" && t.d.state.proposed === "design-notes" && t.d.state.folder === "/home/x/Design notes");
  assert.deepEqual(t.calls[0]!.payload, { host: "a", folder: "/home/x/Design notes" });
  await t.d.name("design-notes");
  assert.deepEqual(t.calls[1]!.payload, { host: "a", folder: "/home/x/Design notes", name: "design-notes" });
  assert.equal(t.d.state.phase, "idle");
  assert.equal(t.said.at(-1)!.tone, "info");
});

test("cancelling the picker sends nothing; a project changed while the folder was picked sends nothing to either host; no host sends nothing", async () => {
  const none = deposit({ "briefs.push": () => ({}) }, null);
  await none.d.start("a");
  assert.equal(none.count("briefs.push"), 0);
  let moved: ReturnType<typeof deposit>;
  const e = engine({ "briefs.push": () => ({}) });
  let shown: string | null = "a";
  const said: string[] = [];
  const d = new BriefDeposit(e.reader, e.reader, async () => { shown = "b"; return "/x/y"; }, () => shown, (text) => said.push(text), () => {});
  await d.start("a");
  assert.equal(e.count("briefs.push"), 0);
  assert.equal(said.length, 1);
  moved = deposit({}, "/x"); await moved.d.start(null);
  assert.equal(moved.count("briefs.push"), 0);
});

test("a deposit whose notice to the Pilot did not go is told as a warning, and is still a deposit", async () => {
  const t = deposit({ "briefs.push": () => ({ host: "a", set: "notes", pilotNotified: false }) }, "/x/notes");
  await t.d.start("a");
  assert.equal(t.said.at(-1)!.tone, "warning");
  assert.equal(t.d.state.phase, "idle");
});

test("a deposit not confirmed is read back before another goes; nothing is sent in the meantime, and a set found on the host is told as present, not as deposited", async () => {
  let sets: { set: string }[] = [];
  const t = deposit({ "briefs.push": () => refused("outcome_unknown", "no ack"), "briefs.sets": () => ({ host: "a", sets }) }, "/x/notes");
  await t.d.start("a");
  assert.ok(t.d.pending);
  assert.equal(t.said.at(-1)!.tone, "warning");
  // the host does not answer the read-back as having the set: it did not happen, a deposit may go again
  await t.d.start("a");
  assert.equal(t.count("briefs.push"), 1, "the read-back came first, nothing was sent");
  assert.equal(t.d.pending, false);
  await t.d.start("a");
  assert.equal(t.count("briefs.push"), 2);
  assert.ok(t.d.pending);
  sets = [{ set: "notes" }];
  await t.d.start("a");
  assert.equal(t.count("briefs.push"), 2);
  assert.equal(t.d.pending, false);
});

test("a refusal other than the name is told, and a name the host refuses again keeps the naming step with its reason", async () => {
  const t = deposit({ "briefs.push": (p) => refused("invalid_brief_set_name", "refusé") });
  await t.d.start("a");
  await t.d.name("Bad Name");
  assert.ok(t.d.state.phase === "naming" && t.d.state.reason === "refusé");
  const other = deposit({ "briefs.push": () => refused("failed", "disque plein") });
  await other.d.start("a");
  assert.equal(other.d.state.phase, "idle");
  assert.ok(other.said.at(-1)!.text.includes("disque plein"));
});

test("a read-back after an unknown outcome names the set that was read back, not the folder picked since", async () => {
  const e = engine({ "briefs.push": () => refused("outcome_unknown", "no ack"), "briefs.sets": () => ({ host: "a", sets: [{ set: "a" }] }) });
  const said: string[] = [];
  const folders = ["/x/a", "/x/b"];
  const d = new BriefDeposit(e.reader, e.reader, async () => folders.shift() ?? null, () => "a", (text) => said.push(text), () => {});
  await d.start("a");
  await d.start("a");
  assert.equal(e.count("briefs.push"), 1, "B was never sent");
  assert.ok(said.at(-1)!.includes("a") && !said.at(-1)!.includes("« b »") && !/\bb\b/.test(said.at(-1)!), said.at(-1));
});
