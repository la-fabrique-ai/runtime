// T-205.3: `host.size` says, for each repository, the clone this machine has registered (`hosts.json`, `clones`): a path as a text, nothing else. A reading: the file is not written and
// no `git` runs (the engine runs `git` in git-read.ts only). The path is the human's own, shown on their own console, cleaned of control and invisible characters and bounded.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { test } from "node:test";
import { runtime } from "./console-fixture.ts";

const read = { project: { repositories: { web: { repo: "acme/widgets", deployKey: true, base: null, contributor: false } }, executors: { count: 1, memory: "4GiB", kind: "vm", disk: "40GiB", packages: [] }, control: { memory: "2GiB" } }, vm: true, host: { memoryBytes: 8_589_934_592, cpus: 4, reserveBytes: 1 }, bases: { web: "main" }, read: { web: true }, studio: null };
function clones(r: ReturnType<typeof runtime>, value: Record<string, string>): string {
  const path = r.path("config", "agent-forge", "hosts.json");
  const [first] = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, JSON.stringify([{ ...first, clones: value }]));
  return path;
}

test("the clone registered for a repository is its `clone`, with the home folder written as ~; a repository with none has no field", async (t) => {
  const r = runtime(t);
  r.put("project.read", { ...read, project: { ...read.project, repositories: { web: read.project.repositories.web, api: { repo: "acme/api", deployKey: false, base: null, contributor: false } } } });
  clones(r, { web: `${homedir()}/Workspace/web`, other: "/srv/x" });
  const { data } = await r.action("host.size", {});
  assert.equal(data.repositories.find((one: { name: string }) => one.name === "web").clone, "~/Workspace/web");
  assert.equal("clone" in data.repositories.find((one: { name: string }) => one.name === "api"), false);
});

test("a hostile path comes out cleaned and bounded, and hosts.json is not written", async (t) => {
  const r = runtime(t);
  r.put("project.read", read);
  const file = clones(r, { web: `/tmp/\u001b[2Jw\u202Ee\u200Bb${"x".repeat(900)}` });
  const before = readFileSync(file, "utf8");
  const { data } = await r.action("host.size", {});
  const shown: string = data.repositories[0].clone;
  assert.match(shown, /^\/tmp\/\[2Jweb/);
  assert.ok(!/[\u0000-\u001f\u200b\u202e]/.test(shown));
  assert.ok([...shown].length <= 300);
  assert.equal(readFileSync(file, "utf8"), before);
});
