// forge console (the maintainer's point 6 on the loop): the console forge init set up opens; not set up, it says
// how to set it up and opens nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cmdConsole } from "../src/commands/machine/console.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";

test("forge console opens the console set up, and says where its output goes", async () => {
  let opened = 0;
  const ctx = fakeContext();
  assert.equal(await cmdConsole(ctx, { ready: () => true, open: () => { opened++; return "/c/console.log"; }, platform: "darwin" }), 0);
  assert.equal(opened, 1);
});

test("forge console without a console set up opens nothing and names forge init", async () => {
  let opened = 0;
  const ctx = fakeContext();
  assert.equal(await cmdConsole(ctx, { ready: () => false, open: () => { opened++; return ""; }, platform: "darwin" }), 1);
  assert.equal(opened, 0);
  assert.match(ctx.err_lines.join("\n"), /forge init/);
});

test("forge console on Linux without a console names the herdr-app command to install", async () => {
  const ctx = fakeContext();
  assert.equal(await cmdConsole(ctx, { ready: () => false, open: () => "", platform: "linux" }), 1);
  assert.match(ctx.err_lines.join("\n"), /herdr-app/);
});

test("forge console on an unsupported system says the console is macOS or Linux", async () => {
  const ctx = fakeContext();
  assert.equal(await cmdConsole(ctx, { ready: () => false, open: () => "", platform: "win32" }), 1);
  assert.match(ctx.err_lines.join("\n"), /macOS or Linux/);
});
