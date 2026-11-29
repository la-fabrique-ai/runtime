// Les liens d'un ticket vers ses fichiers de brief (plan b des briefs, tâche 1).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashBrief, linksPath, readLinks, ticketsOf, writeLinks } from "../cli/lib/orchestrator/links.ts";
import { ConnectorError } from "../cli/lib/tickets/model.ts";

let store: string;
beforeEach(() => {
  store = mkdtempSync(join(tmpdir(), "forge-links-"));
  mkdirSync(join(store, "shop", "epics"), { recursive: true });
  writeFileSync(join(store, "shop", "epics", "e1.md"), "epic\n");
  writeFileSync(join(store, "shop", "story.md"), "story\n");
});
afterEach(() => rmSync(store, { recursive: true, force: true }));

test("links are written then read back; none is an empty list; a damaged file names its path", () => {
  assert.deepEqual(readLinks(store, "T-1"), []);
  const links = [{ path: "shop/story.md", hash: hashBrief(store, "shop/story.md") }, { path: "shop/gone.md", hash: null }];
  writeLinks(store, "T-1", links);
  assert.deepEqual(readLinks(store, "T-1"), links);
  assert.equal(linksPath(store, "T-1"), join(store, ".forge", "links", "T-1.json"));
  writeFileSync(linksPath(store, "T-2"), "{");
  // A refusal of the connector (its message reaches the Pilot), naming the file inside the store, never a host path.
  assert.throws(() => readLinks(store, "T-2"),
    (e: Error) => e instanceof ConnectorError && e.message === "the brief links of T-2 (.forge/links/T-2.json) are damaged");
});

test("hashBrief: a regular file of the store; null for a folder, a symbolic link, ../x and a path under .forge", () => {
  assert.match(hashBrief(store, "shop/story.md")!, /^[0-9a-f]{64}$/);
  symlinkSync(join(store, "shop", "story.md"), join(store, "shop", "link.md"));
  symlinkSync(join(store, "shop", "epics"), join(store, "shop", "via"));
  mkdirSync(join(store, ".forge"), { recursive: true });
  writeFileSync(join(store, ".forge", "x.md"), "");
  for (const bad of ["shop/epics", "shop/link.md", "shop/via/e1.md", "../x", "shop/../shop/story.md", ".forge/x.md", "shop/.forge/x", "Shop/story.md", "shop/none.md"]) {
    assert.equal(hashBrief(store, bad), null, bad);
  }
});

test("ticketsOf finds the tickets that point to a file", () => {
  writeLinks(store, "T-1", [{ path: "shop/story.md", hash: "a" }]);
  writeLinks(store, "T-3", [{ path: "shop/epics/e1.md", hash: "b" }, { path: "shop/story.md", hash: "a" }]);
  writeLinks(store, "T-2", [{ path: "shop/epics/e1.md", hash: "b" }]);
  assert.deepEqual(ticketsOf(store, "shop/story.md"), ["T-1", "T-3"]);
  assert.deepEqual(ticketsOf(store, "shop/none.md"), []);
});
