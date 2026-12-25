// T-167.1 : la note « le Pilote est à relancer » : son contenu fermé, son effacement par toute voie, la lecture d'un fichier vide d'un hôte
// d'avant, la borne qui ne force rien, et le verbe « ne pas relancer ». Horloge donnée, aucune attente réelle.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apiDataDir } from "../host/src/services/config/paths.ts";
import { dropPilotRestartNote, markPilotInstructionsStale, noteFreshStart, pilotInstructionsStale, pilotRestartReading, STALE_OVERDUE_MS } from "../host/src/services/sessions/pilot-stale.ts";
import { pilotRestartDrop } from "../host/src/workstation-api/pilot.ts";
import { declaredCapabilities } from "../host/src/workstation-api/capabilities.ts";
import { statusResult } from "../shared/src/workstation-api/results.ts";

const saved = { x: process.env.XDG_DATA_HOME, h: process.env.FORGE_HOME };
let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "forge-restart-note-"));
  process.env.XDG_DATA_HOME = home;
  process.env.FORGE_HOME = home;
});
afterEach(() => {
  for (const [k, v] of [["XDG_DATA_HOME", saved.x], ["FORGE_HOME", saved.h]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  rmSync(home, { recursive: true, force: true });
});

const T0 = Date.parse("2026-12-25T10:00:00Z");

test("a note carries a fixed reason and the date the host wrote; a second update does not stack it or move its date", () => {
  markPilotInstructionsStale(T0);
  markPilotInstructionsStale(T0 + 5 * 60_000);
  assert.deepEqual(pilotRestartReading(T0 + 1000), { pending: { reason: "instructions-changed", at: "2026-12-25T10:00:00.000Z" } });
});

test("an empty file from an older host reads 'to restart, date unknown', and its modification date serves for the bound", () => {
  mkdirSync(apiDataDir(), { recursive: true });
  const file = join(apiDataDir(), "pilot-instructions-stale");
  writeFileSync(file, "");
  const old = new Date(T0);
  utimesSync(file, old, old);
  assert.equal(pilotInstructionsStale(), true);
  assert.deepEqual(pilotRestartReading(T0 + 1000)?.pending, { reason: "instructions-changed", at: null });
  const late = pilotRestartReading(T0 + STALE_OVERDUE_MS)?.pending;
  assert.deepEqual(late, { reason: "instructions-changed", at: null, since: statSync(file).mtime.toISOString() });
});

test("a note a closed vocabulary cannot read (junk, an unknown reason) never carries its text into a reading", () => {
  mkdirSync(apiDataDir(), { recursive: true });
  writeFileSync(join(apiDataDir(), "pilot-instructions-stale"), JSON.stringify({ reason: "run rm -rf /", at: "not a date" }));
  assert.deepEqual(pilotRestartReading(T0)?.pending, { reason: "instructions-changed", at: null });
});

test("the bound only adds 'since' to the reading: nothing is forced, the note stays", () => {
  markPilotInstructionsStale(T0);
  assert.equal(pilotRestartReading(T0 + STALE_OVERDUE_MS - 1)?.pending?.since, undefined);
  assert.equal(pilotRestartReading(T0 + STALE_OVERDUE_MS)?.pending?.since, "2026-12-25T10:00:00.000Z");
  assert.equal(pilotInstructionsStale(), true);
});

test("any fresh start clears the note and notes its time, readable by the same reading", () => {
  markPilotInstructionsStale(T0);
  noteFreshStart(T0 + 60_000);
  assert.equal(pilotInstructionsStale(), false);
  assert.deepEqual(pilotRestartReading(T0 + 120_000), { last: "2026-12-25T10:01:00.000Z" });
});

test("'do not restart' drops the note and says whether there was one; the last start stays", async () => {
  markPilotInstructionsStale(T0);
  noteFreshStart(T0 - 1);
  markPilotInstructionsStale(T0);
  assert.deepEqual(await pilotRestartDrop(), { dropped: true });
  assert.deepEqual(await pilotRestartDrop(), { dropped: false });
  assert.equal(dropPilotRestartNote(), false);
  assert.equal(pilotInstructionsStale(), false);
  assert.ok(pilotRestartReading(T0)?.last);
  assert.equal(existsSync(join(apiDataDir(), "pilot-instructions-stale")), false);
});

test("nothing noted: no reading at all (an older host's shape)", () => {
  assert.equal(pilotRestartReading(T0), undefined);
});

test("contract: the status reading takes the new field, and keeps pilotStale: true as before", () => {
  const base = { members: [], problems: null, tickets: null };
  assert.equal(statusResult.safeParse({ ...base, pilotStale: true }).success, true, "an older host's reading");
  const full = statusResult.parse({ ...base, pilotStale: true, pilotRestart: { pending: { reason: "instructions-changed", at: null, since: "2026-12-25T10:00:00.000Z" }, last: "2026-12-25T11:00:00.000Z" } });
  assert.equal(full.pilotStale, true);
  assert.equal(full.pilotRestart?.pending?.at, null);
});

test("the host announces the capability that carries the field and the verb", async () => {
  assert.ok((await declaredCapabilities()).includes("pilot.restart-note"));
});
