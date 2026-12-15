// Briefs in the loop (the maintainer's point 7 on the loop): pulling into a folder that does not carry a set's name
// pulls nothing, and the loop stays in the Briefs menu.
import { test } from "node:test";
import assert from "node:assert/strict";
import { briefsMenu } from "../src/commands/guide/briefs.ts";
import type { LaptopHost } from "../src/services/host/state.ts";
import { requests, rpcAnswers } from "../../tests/lib/fake-rpc.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";

const HOST: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [],
};
const SETS = rpcAnswers("briefs.list", { sets: [{ set: "notes-v2", files: 1, bytes: 10, modified: "2026-12-01T10:00:00.000Z", pilot: 1 }] });

test("a pull into a folder not named as a set pulls nothing, and the Briefs menu comes back", async () => {
  // Pull; a folder of another name; then Back from the menu shown again.
  const ctx = fakeContext({ rules: [SETS], answers: [3, "/tmp/somewhere-else", 4] });
  assert.equal(await briefsMenu(ctx, HOST), "back");
  const remote = ctx.calls.map((c) => c.join(" "));
  assert.equal(requests(ctx).filter((r) => r.verb === "briefs.list").length, 2);
  assert.ok(!remote.some((c) => c.includes("briefs-send")), remote.join("\n"));
});
