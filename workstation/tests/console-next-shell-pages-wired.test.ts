// A bug that happened (T-200.2): the `briefs:` line of the shell view was dropped from render() when `pilot:` was added, and the page « Briefs » came out blank
// (ShellView.briefs is optional, so the type check does not see it). Each page of the menu must have its view in the call to shell({...}).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const source = readFileSync(join(import.meta.dirname, "..", "console", "screen-next", "main.ts"), "utf8");

test("render() hands the shell a view for every page: you, ticket, tickets, briefs and pilot", () => {
  const start = source.indexOf("return shell({");
  assert.ok(start >= 0, "render() calls shell({...})");
  const call = source.slice(start, source.indexOf("\n    });", start));
  for (const page of ["you", "ticket", "tickets", "briefs", "pilot"]) {
    assert.match(call, new RegExp(`\\n      ${page}: `), `the shell view carries \`${page}\``);
  }
});
