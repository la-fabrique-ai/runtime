// Écrire des valeurs de colonne (plan 2026-12-27-studio-base-columns.md) : le geste de l'humain par le canal réservé,
// un conflit relu puis rejoué, un refus dit une fois (règles 1, 2 et 3).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { writeBriefColumns } from "../containers/control/src/studio/brief-columns.ts";
import { SETTLE_MS } from "../containers/control/src/studio/briefs.ts";
import { handleChannel, type ChannelDeps } from "../containers/control/src/orchestrator/channel.ts";
import { fixture } from "./lib/studio-briefs-fixture.ts";
import { BasesStudio } from "./lib/studio-bases-fixture.ts";

const PATH = "Needs/Export.md";
async function held(t: TestContext) {
  const studio = new BasesStudio();
  const f = fixture(t, { studio });
  const base = studio.add("folder", "Needs", f.brief.id);
  const row = studio.row("Export", base.id, "# Export\n", { Priority: "High", Note: null, Count: 1 });
  studio.add("document", "PRD", f.brief.id, "# PRD\n");
  const pass = async () => {
    studio.clock += SETTLE_MS + 10_000; // les révisions des valeurs avancent d’une milliseconde à chaque écriture
    return f.run();
  };
  await pass();
  studio.asked.length = 0;
  const write = (values: unknown, path = PATH, set = "checkout", send: typeof fetch = studio.send) => writeBriefColumns({
    settings: { origin: "https://studio.example", backlog: "PLAN", epic: "PLAN-1", repository: "demo", credential: f.credential, briefs: { folder: "Brief", set: "checkout" } },
    stateFile: f.stateFile, send, wait: async () => {},
  }, set, path, values);
  return { ...f, studio, row, pass, write, values: () => studio.rows.get(row.id)!.values };
}
const patches = (s: BasesStudio) => s.asked.filter((a) => a.startsWith("PATCH")).length;

test("values are written with the revision of the last read; the text does not move, the state is not touched, the next pass refreshes the file", async (t) => {
  const { studio, row, write, values, pass, read, stateFile } = await held(t);
  const before = [row.revision, row.updatedAt, readFileSync(stateFile, "utf8")];
  assert.deepEqual(await write({ Priority: "Low", Type: "brief" }), { ok: true, columns: ["Priority"], ignored: ["Type"], reread: false });
  assert.deepEqual([studio.asked.length, values().Priority, values().Count], [1, "Low", 1]);
  assert.deepEqual([row.revision, row.updatedAt, readFileSync(stateFile, "utf8")], before);
  await pass();
  assert.match(read(PATH)!, /\nPriority: Low\n/);
});

test("a conflict is read again then sent again; values that keep changing end in a refusal, not in a loop", async (t) => {
  const { studio, write, values } = await held(t);
  studio.races = 1;
  assert.deepEqual(await write({ Priority: "Low" }), { ok: true, columns: ["Priority"], ignored: [], reread: true });
  assert.equal(values().Priority, "Low");
  assert.notEqual(values().Count, 1, "the other person's column stays");
  studio.asked.length = 0;
  studio.races = 99;
  const r = await write({ Priority: "High" });
  assert.deepEqual([r.ok, !r.ok && r.code, patches(studio), values().Priority], [false, "refused", 3, "Low"]);
});

test("invalid values are a final refusal: said once with the columns, cleaned, and no pass sends them again", async (t) => {
  const { studio, write, values, pass } = await held(t);
  const r = await write({ Priority: "Low", Nope: 1 });
  assert.equal(r.ok, false);
  assert.ok(!r.ok && r.code === "refused" && /Nope.*unknown_column.*Priority/.test(r.error) && !r.error.includes("\u202E"));
  assert.equal(values().Priority, "High");
  assert.equal(patches(studio), 1);
  assert.deepEqual((await pass()).problems, []);
  assert.equal(patches(studio), 1);
});

test("nothing is sent for another set, a file the sync does not hold, a path that leaves the set, or values that are not an object", async (t) => {
  const { studio, write } = await held(t);
  const codes = [];
  for (const r of [await write({ Priority: "Low" }, PATH, "other"), await write({ Priority: "Low" }, "Needs/Absent.md"), await write({ Priority: "Low" }, "../x.md"),
    await write([]), await write({}), await write(JSON.parse('{"__proto__": 1}'))]) codes.push(r.ok ? "ok" : r.code);
  assert.deepEqual(codes, ["refused", "not-found", "refused", "refused", "refused", "refused"]);
  assert.deepEqual(studio.asked, []);
  // Hors d'une base, le Studio ne donne aucune révision des valeurs : rien n'est écrit.
  assert.equal((await write({ Priority: "Low" }, "PRD.md")).ok, false);
  assert.equal(patches(studio), 0);
});

test("a quota says nothing is written; an answer lost after the write says it may be", async (t) => {
  const { studio, write } = await held(t);
  const quota = await write({ Priority: "Low" }, PATH, "checkout", async () => new Response("{}", { status: 429, headers: { "retry-after": "12" } }));
  assert.ok(!quota.ok && quota.code === "refused" && /12 seconds/.test(quota.error));
  const lost = await write({ Priority: "Low" }, PATH, "checkout", async (input, init) => {
    await studio.send(input, init);
    throw new TypeError("connection reset");
  });
  assert.ok(!lost.ok && lost.code === "connector");
});

test("the reserved channel alone has the verb: the Pilot's channel refuses it, and nothing is written", async () => {
  const asked: unknown[][] = [];
  const logs: string[] = [];
  const d = { tickets: {}, problems: () => [], log: (l: string) => logs.push(l), briefColumns: async (...a: unknown[]) => {
    asked.push(a);
    return { ok: true, columns: ["Note"], ignored: [], reread: false };
  } } as unknown as ChannelDeps;
  const line = JSON.stringify({ op: "brief-columns", set: "checkout", path: PATH, values: { Note: "private words" } });
  assert.equal((await handleChannel(d, line)).ok, false);
  assert.deepEqual(asked, []);
  assert.equal((await handleChannel(d, line, "human")).ok, true);
  assert.deepEqual(asked, [["checkout", PATH, { Note: "private words" }]]);
  assert.doesNotMatch(logs.join("\n"), /private/);
});
