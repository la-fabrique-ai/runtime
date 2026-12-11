// forge review setup (la-fabrique-ai/runtime#335): the review command set from a model, written where forge review
// reads it, and an existing one replaced only after a yes.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { ForgeError } from "../../shared/src/system/context.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { cmdReviewSetup } from "../src/commands/git/review-setup.ts";
import { loadReviewCommand, reviewSettingsPath } from "../src/services/review/command.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;

beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-review-setup-"));
  process.env.FORGE_HOME = tmp;
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});

const existing = (): string => {
  mkdirSync(dirname(reviewSettingsPath()), { recursive: true });
  const text = `${JSON.stringify({ command: ["mine", "{base}...{head}"] })}\n`;
  writeFileSync(reviewSettingsPath(), text);
  return text;
};

// 5: the nominal case, read back as forge review reads it.
test("forge review setup writes the model's command where forge review reads it", async () => {
  const ctx = fakeContext({ tty: true, answers: [2, "my-tool --flag"] });
  assert.equal(await cmdReviewSetup(ctx), 0);
  assert.deepEqual(loadReviewCommand(), ["my-tool", "--flag", "{tree}", "{base}"]);
});

// 4: an existing command is replaced only after a yes; a no, or no answer, writes nothing.
test("forge review setup keeps an existing command on a no or no answer, and replaces it on a yes", async () => {
  const text = existing();
  for (const answer of [false, null]) {
    const ctx = fakeContext({ tty: true, answers: [answer, 1, "other"] });
    assert.equal(await cmdReviewSetup(ctx), 0);
    assert.equal(readFileSync(reviewSettingsPath(), "utf8"), text);
    assert.ok(!ctx.err_lines.some((l) => l.startsWith("Your review command>")), "no model offered");
  }
  const ctx = fakeContext({ tty: true, answers: [true, 1, "other"] });
  assert.equal(await cmdReviewSetup(ctx), 0);
  assert.deepEqual(loadReviewCommand(), ["other", "{base}...{head}"]);
});

// 5: the failure, an unknown placeholder in the user's own words: nothing written.
test("forge review setup refuses an unknown placeholder and writes nothing", async () => {
  const ctx = fakeContext({ tty: true, answers: [3, "tool {nope}"] });
  await assert.rejects(cmdReviewSetup(ctx), (e) => e instanceof ForgeError && /\{nope\}/.test(e.message));
  assert.ok(!existsSync(reviewSettingsPath()));
});
