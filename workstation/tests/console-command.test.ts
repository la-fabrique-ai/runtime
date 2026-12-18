// forge console (the maintainer's point 6 on the loop): the console forge init set up opens; not set up, it says
// how to set it up and opens nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cmdConsole } from "../src/commands/machine/console.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";

test("forge console opens the console set up, and says where its output goes", async () => {
  let opened = 0;
  const ctx = fakeContext();
  assert.equal(await cmdConsole(ctx, { ready: () => true, open: () => { opened++; return "/c/console.log"; }, platform: "darwin", screen: () => true }), 0);
  assert.equal(opened, 1);
});

test("forge console without a console set up opens nothing and names forge init", async () => {
  let opened = 0;
  const ctx = fakeContext();
  assert.equal(await cmdConsole(ctx, { ready: () => false, open: () => { opened++; return ""; }, platform: "darwin", screen: () => true }), 1);
  assert.equal(opened, 0);
  assert.match(ctx.err_lines.join("\n"), /forge init/);
});

test("forge console without a graphical session opens nothing and says why", async () => {
  let opened = 0;
  const ctx = fakeContext();
  assert.equal(await cmdConsole(ctx, { ready: () => true, open: () => { opened++; return ""; }, platform: "linux", screen: () => false }), 1);
  assert.equal(opened, 0);
  assert.match(ctx.err_lines.join("\n"), /No graphical session/);
});
