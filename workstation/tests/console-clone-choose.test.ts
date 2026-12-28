// T-206.2 (rule 1 and rule 4): `clone.choose` records the folder the maintainer picked as this machine's clone of a repository (`hosts.json`, `clones`). The engine checks the folder again, on
// its own, whatever the screen offered: a folder that is not a clone of the right repository is refused by the engine, and a refusal writes nothing.
import assert from "node:assert/strict";
import { readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pickerSetup } from "./console-folders-fixture.ts";

const ORIGIN = "git@github.com:acme/widgets.git";

test("a clone of the right repository is recorded as its real path, in hosts.json, in mode 0600, the rest of the file kept", async (t) => {
  const p = pickerSetup(t);
  const real = p.repo("work/web", ORIGIN);
  p.link("handy", real);
  const before = JSON.parse(readFileSync(p.hosts, "utf8"));
  const { data } = await p.r.action("clone.choose", { repository: "web", path: join(p.home, "handy") });
  assert.equal(data.repository, "web");
  assert.equal(data.path, realpathSync(real));
  const after = JSON.parse(readFileSync(p.hosts, "utf8"));
  assert.deepEqual(after[0].clones, { web: realpathSync(real) });
  assert.deepEqual({ ...after[0], clones: undefined }, { ...before[0], clones: undefined });
  assert.equal(statSync(p.hosts).mode & 0o777, 0o600);
});

test("what the engine refuses, it refuses without writing: another repository, a working tree, a plain folder, a folder outside the home, a link out, a path that is not absolute, an unknown repository", async (t) => {
  const p = pickerSetup(t);
  const main = p.repo("main", ORIGIN);
  const tree = p.worktree(main, "tree");
  const other = p.repo("other", "git@github.com:acme/other.git");
  const plain = join(p.home, "plain");
  p.repo("plain/sub", ORIGIN); // a clone inside it: `plain` itself is still no repository
  const out = p.repo(join(p.outside, "clone"), ORIGIN);
  p.link("escape", out);
  const sub = join(main, "sub");
  writeFileSync(join(main, "file"), "x");
  const before = readFileSync(p.hosts, "utf8");
  const attempts: [string, unknown, unknown][] = [
    ["web", other, "another repository"], ["web", tree, "a working tree"], ["web", plain, "a plain folder"], ["web", out, "outside the home"], ["web", join(p.home, "escape"), "a link out"],
    ["web", join(p.home, "..", "outside", "clone"), "a dotted path"], ["web", "main", "relative"], ["web", "~/main", "tilde"], ["web", join(main, "file"), "a file"], ["web", sub, "missing"],
    ["web", `${main}\0`, "a NUL"], ["web", 4, "a number"], ["web", p.home, "the home itself"], ["api", main, "unknown repository"], ["__proto__", main, "a prototype name"],
  ];
  for (const [repository, path, why] of attempts) assert.ok((await p.r.action("clone.choose", { repository, path })).error, String(why));
  assert.equal(readFileSync(p.hosts, "utf8"), before);
});

test("the folder is read again when it is chosen: a clone whose origin changed after it was listed is refused", async (t) => {
  const p = pickerSetup(t);
  const dir = p.repo("moved", ORIGIN);
  assert.equal((await p.r.action("folders.list", { repository: "web" })).data.entries[0].choosable, true);
  p.gitConfig(dir, "remote.origin.url", "git@github.com:acme/other.git");
  const before = readFileSync(p.hosts, "utf8");
  assert.ok((await p.r.action("clone.choose", { repository: "web", path: dir })).error);
  assert.equal(readFileSync(p.hosts, "utf8"), before);
});
