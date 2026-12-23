// T-132.4 : annuler un ticket ou une sous-tâche arrête les missions en cours par l'opération de l'hôte, au lieu de les
// retirer d'un coup ; l'annulation demande toujours un oui, et un non ne fait rien.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Socket } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { socketHost } from "../src/orchestrator/host-client.ts";
import { type ChannelDeps, handleChannel } from "../src/orchestrator/channel.ts";
import { FakeHost, memCursor, setup, status, turn } from "./orchestrator-tick-helpers.ts";

const deps = (tickets: Awaited<ReturnType<typeof setup>>["tickets"], host: FakeHost): ChannelDeps =>
  ({ tickets, host, problems: () => [], log: () => {} }) as unknown as ChannelDeps;
const send = (d: ChannelDeps, req: object) => handleChannel(d, JSON.stringify(req), "human");
const releases = (host: FakeHost) => host.calls.filter((c) => c.startsWith("release"));

// Règle 4 : annuler un ticket l'écrit tout de suite, et arrête ses missions (60 s) au lieu de les retirer d'un coup.
test("cancel a ticket: recorded at once, its missions are stopped, none is released; asked twice, still cancelled", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b", "c"]);
  await turn({ tickets, host, cursor: memCursor() });
  const held = host.executors.filter((e) => e.mission?.ticket === "T-2").map((e) => e.name).sort();
  assert.ok(held.length > 0);
  const r = await send(deps(tickets, host), { op: "cancel", id: "T-2" });
  assert.equal(r.ok, true);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "cancelled");
  assert.deepEqual(host.calls.filter((c) => c.startsWith("stop")).sort(), held.map((n) => `stop ${n} cancelled`));
  assert.deepEqual(releases(host), []);
  assert.equal(((await send(deps(tickets, host), { op: "cancel", id: "T-2" })) as { already?: boolean }).already, true);
});

// Règle 4 : un hôte qui ne répond pas ne défait pas l'annulation ; le tour arrête alors la mission, sans la retirer.
test("cancel a ticket while the host does not answer: cancelled anyway; the turn stops the mission, then the host's end frees it", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b", "c"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  host.failStop = true;
  const r = await send(deps(tickets, host), { op: "cancel", id: "T-2" });
  assert.equal(r.ok, true);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "cancelled");
  host.failStop = false;
  await turn({ tickets, host, cursor });
  assert.ok(host.calls.includes("stop a cancelled"));
  assert.deepEqual(releases(host), []);
  // La fin de l'arrêt : le compte rendu d'étape (ici, celui de l'hôte) est gardé, le passage fermé, rien n'est rouvert.
  host.stopped("a", "This mission was interrupted by forge. The agent gave no interim report.", false, "cancelled");
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.text.startsWith("[forge interim]")).length, 1);
  assert.equal(host.executors.find((e) => e.name === "a")!.mission, null);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "cancelled");
});

// Règle 4 : annuler une sous-tâche arrête sa mission, jamais un retrait d'un coup.
test("cancel a sub-task: its executor is stopped, not released", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b", "c"]);
  await turn({ tickets, host, cursor: memCursor() });
  const holder = host.executors.find((e) => e.mission?.subtask === "T-2.1")!.name;
  const r = await send(deps(tickets, host), { op: "cancel-subtask", id: "T-2", subtask: "T-2.1", reason: "Human decision.", confirm: true });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(await status(tickets, "T-2.1"), "cancelled");
  assert.ok(host.calls.includes(`stop ${holder} cancelled`));
  assert.deepEqual(releases(host), []);
});

// Règle 4 : un non ne fait rien. Une sous-tâche sous laquelle une autre est posée demande l'accord de l'humain ;
// sans lui (et avec un `confirm` qui n'est pas vrai), ni statut, ni arrêt.
test("cancel a sub-task without the yes: nothing is written, nothing is stopped", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b", "c"]);
  await turn({ tickets, host, cursor: memCursor() });
  host.calls.length = 0;
  const refused = await send(deps(tickets, host), { op: "cancel-subtask", id: "T-2", subtask: "T-2.1", reason: "Human decision." });
  const notTrue = await send(deps(tickets, host), { op: "cancel-subtask", id: "T-2", subtask: "T-2.1", reason: "Human decision.", confirm: false });
  assert.equal(refused.ok, false);
  assert.equal(notTrue.ok, false);
  assert.equal(await status(tickets, "T-2.1"), "in-dev");
  assert.deepEqual(host.calls.filter((c) => c.startsWith("stop") || c.startsWith("release")), []);
});

// Règle 4 : un exécuteur dont la sous-tâche est annulée sans que l'arrêt ait pu partir est arrêté au tour suivant, jamais retiré.
test("a cancelled sub-task still held: the turn stops it every turn until the host has ended the stop", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b", "c"]);
  const cursor = memCursor();
  await turn({ tickets, host, cursor });
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "cancelled" });
  await turn({ tickets, host, cursor });
  await turn({ tickets, host, cursor });
  assert.equal(host.calls.filter((c) => c === "stop a cancelled").length, 2);
  assert.deepEqual(releases(host), []);
});

// Règle 2 : un hôte d'avant le verbe (il ne connaît que `release`) continue de marcher : le geste d'avant.
test("an older host that knows only release: stop falls back to release", async () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-host-"));
  const path = join(dir, "host.sock");
  const ops: string[] = [];
  const sockets: Socket[] = [];
  const server = createServer((s) => {
    sockets.push(s);
    s.on("data", (b) => {
      const req = JSON.parse(b.toString().split("\n")[0]!) as { op: string };
      ops.push(req.op);
      s.write(JSON.stringify(req.op === "release" ? { ok: true } : { ok: false, error: `${req.op} is not a verb of the control container` }) + "\n");
    });
    s.on("error", () => {});
  });
  await new Promise<void>((r) => server.listen(path, r));
  try {
    assert.deepEqual(await socketHost(path).stop("e1", "cancelled"), { released: true });
    assert.deepEqual(ops, ["stop", "release"]);
  } finally {
    sockets.forEach((s) => s.destroy());
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});
