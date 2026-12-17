// The final block (workstation/src/ui/next-steps.ts). Contract (rule 2): the
// people and scripts that read a command's output (a pipe, a log, `--json`
// callers, a terminal under NO_COLOR) never get a colour code. Shared logic
// (rule 7): several reasons for one command are one action; no action, no block.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeActions, nextStepsBlock, wantsColor } from "../src/ui/next-steps.ts";

const ESC = "\x1b[";
const install = (why: string, cost?: string) => ({ todo: "run the whole playbook", command: "forge install --host h", why: [why], cost });

test("no colour code off a terminal, under NO_COLOR, with --json, or on a dumb terminal", () => {
  assert.equal(wantsColor({ isTTY: false, env: {} }), false);
  assert.equal(wantsColor({ isTTY: true, env: { NO_COLOR: "1" } }), false);
  assert.equal(wantsColor({ isTTY: true, env: {}, json: true }), false);
  assert.equal(wantsColor({ isTTY: true, env: { TERM: "dumb" } }), false);
  assert.equal(wantsColor({ isTTY: true, env: { TERM: "xterm" } }), true);
  const plain = nextStepsBlock([install("a"), { ...install("b"), warning: true }], { color: wantsColor({ isTTY: false, env: {} }) });
  assert.ok(plain.length > 0 && !plain.join("\n").includes(ESC));
});

test("several reasons for one command are one action", () => {
  const block = nextStepsBlock([install("a"), install("b", "rebuilds an image: long"), install("a")]);
  assert.equal(block.filter((l) => l.includes("forge install --host h")).length, 1);
  assert.ok(block.join("\n").includes("a; b"));
  assert.equal(mergeActions([install("a"), { ...install("c"), command: "forge x" }]).length, 2);
});

test("no action gives no block", () => {
  assert.deepEqual(nextStepsBlock([]), []);
});

test("the block starts on a blank line and the command stands alone on its line", () => {
  const block = nextStepsBlock([install("a")]);
  assert.equal(block[0], "");
  assert.equal(block.at(-1), "    forge install --host h");
});
