// T-205.2: what the engine relays of `project.read` for the Project page (`host.size`): the settings T-205.1 added, each kept only when it has its documented shape, and
// absent from a host that does not give them. A boundary (rule 1) for the texts the host or the project's config holds (a name, an identity, a connector): cleaned and bounded.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime } from "./console-fixture.ts";

const read = (more: object = {}, project: object = {}) => ({
  project: { repositories: { web: { repo: "acme/widgets", deployKey: true, base: null, contributor: false, ...project } }, executors: { count: 2, memory: "4GiB", kind: "vm", disk: "40GiB", packages: [] }, control: { memory: "2GiB" } },
  vm: true, host: { memoryBytes: 8_589_934_592, cpus: 4, reserveBytes: 1, rootDisk: "50GiB" }, bases: { web: "main" }, read: { web: true }, studio: null, ...more,
});
const settings = (more: object = {}) => ({
  repositories: { web: { lfs: true, specDir: "docs/specs" } }, executors: { strict: true, egressExceptions: 3 },
  tickets: { connector: "studio", prefix: "T", gitIdentity: { name: "Ada", email: "ada@example.org" } }, briefs: { dir: "~/briefs", studio: { folder: "~/studio", set: "studio" } }, ...more,
});

test("the settings of the host are relayed one by one: the CI, Git LFS and the specs folder of each repository, the strict mode and the number of exceptions, the connector, the prefix, the identity, the briefs", async (t) => {
  const r = runtime(t);
  r.put("project.read", read({ settings: settings() }, { ci: { command: "pnpm test", timeoutSeconds: 180 } }));
  const { data } = await r.action("host.size", {});
  assert.deepEqual(data.repositories[0], { name: "web", repo: "acme/widgets", base: "main", readable: true, deployKey: true, contributor: false, ci: { command: "pnpm test", timeoutSeconds: 180 }, lfs: true, specDir: "docs/specs" });
  assert.deepEqual(data.settings, {
    executors: { strict: true, egressExceptions: 3 },
    tickets: { connector: "studio", prefix: "T", gitIdentity: { name: "Ada", email: "ada@example.org" } },
    briefs: { dir: "~/briefs", studio: { folder: "~/studio", set: "studio" } },
  });
});

test("a host without the settings gives none of them: no field of a repository, no `settings`, nothing invented", async (t) => {
  const r = runtime(t);
  r.put("project.read", read());
  const { data } = await r.action("host.size", {});
  assert.deepEqual(data.repositories[0], { name: "web", repo: "acme/widgets", base: "main", readable: true, deployKey: true, contributor: false });
  assert.equal("settings" in data, false);
  assert.equal("command" in data.repositories[0], false);
});

// The protocol's schema (results.ts) already refuses a whole answer whose settings are out of its bounds; the engine keeps its own, stricter, reading of what passes it.
test("a value the schema lets through but the engine does not read is absent, never corrected: a prefix that is not a ticket prefix, an identity or a folder that is only control or invisible characters", async (t) => {
  const r = runtime(t);
  r.put("project.read", read({ settings: settings({
    repositories: { web: { lfs: false, specDir: "\u001b\u200B" } },
    tickets: { connector: "markdown", prefix: "t-1", gitIdentity: { name: "\u200B\u202E", email: "x@y" } }, briefs: { dir: "\u0007", studio: { folder: "\u200B", set: "s" } },
  }) }));
  const { data } = await r.action("host.size", {});
  assert.equal("specDir" in data.repositories[0], false);
  assert.deepEqual(data.repositories[0].lfs, false);
  assert.deepEqual(data.settings, { executors: { strict: true, egressExceptions: 3 }, tickets: { connector: "markdown" }, briefs: {} });
});

test("hostile texts come out cleaned and bounded: a repository name with markup is not listed, an identity loses its control and invisible characters and is cut, a folder is cut", async (t) => {
  const r = runtime(t);
  const body = read({
    settings: settings({ repositories: { web: { lfs: false, specDir: `docs/\u001b[2J\u202Especs${"x".repeat(150)}` }, "<b>x</b>": { lfs: true, specDir: null } },
      tickets: { connector: "adapter", prefix: "T", gitIdentity: { name: `Ada\u001b]0;pwned\u0007\u200B${"n".repeat(400)}`, email: `a\u202E@b${"e".repeat(400)}` } } }),
  }, { ci: { command: "pnpm test", timeoutSeconds: 60 } });
  (body.project.repositories as Record<string, unknown>)["<b>x</b>"] = { repo: "acme/x", deployKey: false, base: null };
  r.put("project.read", body);
  const { data } = await r.action("host.size", {});
  assert.deepEqual(data.repositories.map((one: { name: string }) => one.name), ["web"]);
  const id = data.settings.tickets.gitIdentity;
  assert.ok(id.name.length <= 100 && id.email.length <= 200, `${id.name.length} ${id.email.length}`);
  // eslint-disable-next-line no-control-regex
  for (const text of [id.name, id.email, data.repositories[0].specDir]) assert.ok(!/[\u0000-\u001f\u007f-\u009f\u200b\u202e]/.test(text), JSON.stringify(text));
  assert.ok(id.name.startsWith("Ada") && data.repositories[0].specDir.startsWith("docs/"));
});

test("a repository the engine cannot name is still left out, as before, and the host's size fields are unchanged", async (t) => {
  const r = runtime(t);
  r.put("project.read", read({ settings: settings() }));
  const { data } = await r.action("host.size", {});
  assert.deepEqual([data.executors, data.control, data.machine, data.vm, data.packages],
    [{ count: 2, memory: "4GiB", cpu: null, kind: "vm", disk: "40GiB" }, { memory: "2GiB" }, { memoryBytes: 8_589_934_592, cpus: 4, reserveBytes: 1 }, true, []]);
});
