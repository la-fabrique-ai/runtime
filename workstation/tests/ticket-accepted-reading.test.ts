// T-237.2 : un ticket dont le dernier refus est accepté se lit « à relire » : `forge ticket` ne dit plus « held after », `forge tickets` ne dit
// plus « after three failed QAs » (la valeur `held` est celle de l'hôte), la console offre « Livrer… » et « Relancer… » sans « Accepter… » et donne la marque.
// Un ticket retenu non accepté ne change en rien. Aucun test de mots exacts.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdTicket } from "../src/commands/ticket/show.ts";
import { waitsFor, type TicketLine } from "../src/services/host/reading.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { RPC } from "../../tests/lib/fake-rpc.ts";
import { decideModel } from "../console/screen-next/ticket/decide-model.ts";
import { runtime, whole as consoleWhole } from "./console-fixture.ts";
import { detail } from "./console-next-fixture.ts";

let tmp: string;
let saved: string | undefined;
beforeEach(() => {
  saved = process.env.FORGE_HOME;
  tmp = mkdtempSync(join(tmpdir(), "forge-ticket-accepted-"));
  process.env.FORGE_HOME = tmp;
  saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu", adminKey: "/keys/admin", exposure: "public", done: [] } as LaptopHost);
});
afterEach(() => {
  if (saved === undefined) delete process.env.FORGE_HOME; else process.env.FORGE_HOME = saved;
  rmSync(tmp, { recursive: true, force: true });
});

const accepted = { event: 3, by: "alice", at: "2026-12-20T10:00:00Z", defects: [{ subtask: "T-3.1", text: "SECRET-DEFECT-TEXT" }, { subtask: null, text: "another" }] };
const wholeOf = (extra: Record<string, unknown>) => ({
  ticket: { id: "T-3", title: "Cart", description: "x", status: "human-review", priority: 2, repositories: [{ name: "web", base: "main" }] },
  held: false, lastQa: "ko", briefs: [], subtasks: [], requests: [], comments: [], mission: { spec: null, answers: null, split: null }, actions: [], ...extra,
});
const show = async (extra: Record<string, unknown>): Promise<string> => {
  const ctx = fakeContext({ rules: [{ match: RPC, input: `"verb":"ticket.read"`, stdout: `${JSON.stringify({ v: 1, ok: true, data: wholeOf(extra) })}\n` }] });
  assert.equal(await cmdTicket(ctx, "T-3", { host: "forge-local" }), 0);
  return ctx.out_lines.join("\n");
};

test("forge ticket: an accepted refusal keeps its « accepted by » line and no longer says the ticket is held; a held ticket not accepted still does", async () => {
  const out = await show({ heldCause: "three-refusals", offered: ["relaunch"], accepted });
  assert.match(out, /accepted by alice/);
  assert.doesNotMatch(out, /held after/);
  const held = await show({ held: true, heldCause: "three-refusals", offered: ["relaunch", "accept"], accepted: null });
  assert.match(held, /held after/);
  assert.doesNotMatch(held, /accepted by/);
});

test("forge tickets: what the host says (held false) reads as a review; held true still reads as held", () => {
  const line = { id: "T-3", title: "Cart", status: "human-review", priority: 2, waiting: 0, held: false, lastQa: "ko", prs: [], subtasks: { ready: 0, inDev: 0, done: 0, cancelled: 0 } } as TicketLine;
  assert.match(waitsFor(line) ?? "", /review/);
  assert.match(waitsFor({ ...line, held: true }) ?? "", /three failed QAs/);
});

test("the console: an accepted ticket is offered « Livrer… » and « Relancer… », never « Accepter… »; a held one only the last two, never « Livrer… »", () => {
  const BIN = "/opt/forge/bin/forge";
  const cmd = (verb: string) => [BIN, ...(verb === "ship" || verb === "fetch" ? [verb] : ["ticket"]), "T-1", ...(verb === "ship" || verb === "fetch" ? [] : [verb]), "--host", "a"];
  const commands = { fetch: cmd("fetch"), ship: cmd("ship"), accept: cmd("accept"), relaunch: cmd("relaunch") };
  const reviewed = detail("T-1", { delivery: "human-review", heldOffers: { relaunch: true }, deliveryCommands: commands, acceptedRefusal: { by: "alice", at: "2026-12-20T10:00:00Z", defects: 2 } });
  const m = decideModel(reviewed, "ready", "T-1", "a");
  assert.deepEqual([m.ship, m.relaunch, m.accept], [commands.ship, commands.relaunch, null]);
  const gone = decideModel(detail("T-1", { delivery: "human-review", deliveryCommands: commands }), "ready", "T-1", "a");
  assert.equal(gone.relaunch, null, "the host does not offer it: not offered");
  const held = decideModel(detail("T-1", { delivery: "held", heldOffers: { accept: true, relaunch: true }, deliveryCommands: commands }), "ready", "T-1", "a");
  assert.deepEqual([held.ship, held.relaunch === null, held.accept === null], [null, false, false]);
});

test("the console engine: an accepted ticket is human-review, carries who, when and how many defects (never a defect's text), and relaunch; a held one is unchanged", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", consoleWhole("human-review", { held: false, offered: ["relaunch"], accepted }));
  const data = (await r.action("missions.show")).data;
  assert.equal(data.delivery, "human-review");
  assert.deepEqual(data.acceptedRefusal, { by: "alice", at: "2026-12-20T10:00:00Z", defects: 2 });
  assert.deepEqual(data.heldOffers, { relaunch: true });
  assert.equal(JSON.stringify(data).includes("SECRET-DEFECT-TEXT"), false);
  assert.ok(data.deliveryCommands.relaunch);
  assert.equal(data.deliveryCommands.accept, undefined);

  r.put("ticket-T-3", consoleWhole("human-review", { held: true, offered: ["relaunch", "accept"], accepted: null }));
  const heldOne = (await r.action("missions.show")).data;
  assert.equal(heldOne.delivery, "held");
  assert.equal(heldOne.acceptedRefusal, undefined);
  assert.deepEqual(heldOne.heldOffers, { accept: true, relaunch: true });
});
