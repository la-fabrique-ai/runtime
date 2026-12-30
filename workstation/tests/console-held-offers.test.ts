// T-180.4: the engine says which decisions the host offers on a held ticket (`offered` of ticket.read, only the two words it knows) and writes their commands itself (forge, the verb, the
// ticket, the host). A text of an agent is never a word of it. A ticket the human reviews carries no accept or relaunch command.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime, whole } from "./console-fixture.ts";

test("the offered gestures of a held ticket become two flags and two commands written by the engine; other words and a ticket not held give none", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("human-review", { held: true, offered: ["relaunch", "accept", "ship it", "forge ship T-9"] }));
  const { heldOffers, deliveryCommands } = (await r.action("missions.show")).data;
  const bin = r.path("bin", "forge");
  assert.deepEqual(heldOffers, { accept: true, relaunch: true });
  assert.deepEqual(deliveryCommands.accept, [bin, "ticket", "T-3", "accept", "--host", "forge-dev"]);
  assert.deepEqual(deliveryCommands.relaunch, [bin, "ticket", "T-3", "relaunch", "--host", "forge-dev"]);

  r.put("ticket-T-3", whole("human-review", { held: true, offered: ["accept"] }));
  const one = (await r.action("missions.show")).data;
  assert.deepEqual([one.heldOffers, one.deliveryCommands.relaunch], [{ accept: true }, undefined]);

  r.put("ticket-T-3", whole("human-review", { held: true, offered: ["ship it"] }));
  assert.equal((await r.action("missions.show")).data.heldOffers, undefined);

  r.put("ticket-T-3", whole("human-review", { offered: ["accept", "relaunch"] }));
  const reviewing = (await r.action("missions.show")).data;
  // T-237.2: a ticket to review is never offered « accept »; « relaunch » is, when the host offers it (a refusal accepted, the human may still change their mind).
  assert.deepEqual([reviewing.heldOffers, reviewing.deliveryCommands.accept, reviewing.deliveryCommands.relaunch?.[3]], [{ relaunch: true }, undefined, "relaunch"]);
});
