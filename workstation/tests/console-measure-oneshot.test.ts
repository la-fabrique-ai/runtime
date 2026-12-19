// measure.sh's cold reads run the engine's one-shot program: the payload travels in an @file, never in an argument
// (rule 2, a contract between two programs: one-shot.ts reads argv[3] as a payload only when it starts with « @»).
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { oneShot } from "../console/engine/measure.ts";

test("measure's cold read gets a reply from the engine, and leaves no request file behind", async () => {
  const home = mkdtempSync(join(tmpdir(), "measure-home-"));
  const before = readdirSync(tmpdir()).filter((f) => f.startsWith("forge-measure-req-")).length;
  const r = await oneShot({ ...process.env, HOME: home, FORGE_CONSOLE_HOME: join(home, "c"), NODE_NO_WARNINGS: "1" }, "issues.list", { host: "x" });
  // The payload was read: the engine answers about the host (unknown here), not with its generic failure.
  assert.equal(r.reply?.error?.message, "Hôte inconnu.");
  assert.equal(readdirSync(tmpdir()).filter((f) => f.startsWith("forge-measure-req-")).length, before);
});
