// T-206.2 (rule 1, a security boundary): the folder picker of the Project page, `folders.list`. It lists ONE folder of this machine, from the home folder, and says for each name whether it
// is a clone of the project's repository. It reads names of folders and the address of an origin; it opens no file, follows no link out of the home folder and runs nothing in a folder.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pickerSetup } from "./console-folders-fixture.ts";

const ORIGIN = "git@github.com:acme/widgets.git";
type Entry = { name: string; state: string; choosable: boolean };
const states = (entries: Entry[]) => Object.fromEntries(entries.map((e) => [e.name, e.state + (e.choosable ? "+" : "")]));

test("each folder says what it is, and only a clone of the right repository can be chosen", async (t) => {
  const p = pickerSetup(t);
  p.repo("clone-ssh", ORIGIN);
  p.repo("clone-https", "https://github.com/Acme/Widgets");
  p.repo("clone-url", "ssh://git@github.com/acme/widgets.git");
  const main = p.repo("clone-main", ORIGIN);
  p.worktree(main, "tree-of-it");
  p.repo("other-repo", "git@github.com:acme/other.git");
  p.repo("elsewhere", "git@gitlab.com:acme/widgets.git");
  p.repo("no-origin", null);
  mkdirSync(join(p.home, "plain"));
  writeFileSync(join(p.home, "a-file.txt"), "x");
  const { data } = await p.r.action("folders.list", { repository: "web" });
  assert.deepEqual(states(data.entries), {
    "clone-https": "clone+", "clone-main": "clone+", "clone-ssh": "clone+", "clone-url": "clone+", elsewhere: "other", "no-origin": "other", "other-repo": "other", plain: "not-git", "tree-of-it": "worktree",
  });
  assert.equal(data.repo, "acme/widgets");
  assert.equal(data.parent, null);
  assert.equal(data.path, p.home);
});

test("one folder at a time: a clone inside a plain folder is seen when that folder is listed, not before; a folder inside a repository is no repository", async (t) => {
  const p = pickerSetup(t);
  p.repo("group/inner", ORIGIN);
  p.repo("outer", ORIGIN);
  mkdirSync(join(p.home, "outer", "sub"));
  assert.deepEqual(states((await p.r.action("folders.list", { repository: "web" })).data.entries), { group: "not-git", outer: "clone+" });
  const group = await p.r.action("folders.list", { repository: "web", path: join(p.home, "group") });
  assert.deepEqual(states(group.data.entries), { inner: "clone+" });
  assert.equal(group.data.parent, p.home);
  // `sub` is inside a clone but is not one: git would find the parent's repository from there, the picker must not.
  assert.deepEqual(states((await p.r.action("folders.list", { repository: "web", path: join(p.home, "outer") })).data.entries), { sub: "not-git" });
});

test("a link that leaves the home folder is not listed and cannot be listed; a link that stays is followed to its real folder", async (t) => {
  const p = pickerSetup(t);
  const out = p.repo(join(p.outside, "real-clone"), ORIGIN);
  const inside = p.repo("real", ORIGIN);
  p.link("escape", out);
  p.link("escape-dir", p.outside);
  p.link("stay", inside);
  const { data } = await p.r.action("folders.list", { repository: "web" });
  assert.deepEqual(states(data.entries), { real: "clone+", stay: "clone+" });
  for (const path of [join(p.home, "escape"), join(p.home, "escape-dir"), p.outside, join(p.home, ".."), "/", `${p.home}/../outside`]) {
    assert.ok((await p.r.action("folders.list", { repository: "web", path })).error, path);
  }
});

test("a path that is not an absolute folder of the home, and a repository the host does not have, are refused before anything is read", async (t) => {
  const p = pickerSetup(t);
  p.repo("clone", ORIGIN);
  for (const path of ["clone", "~/clone", "", 3, null, `${p.home}/clone\0x`, `${p.home}/nope`, join(p.home, "clone", ".git", "config")]) {
    assert.ok((await p.r.action("folders.list", { repository: "web", path })).error, String(path));
  }
  for (const repository of ["api", "__proto__", "../web", 7, undefined]) assert.ok((await p.r.action("folders.list", { repository })).error, String(repository));
  assert.deepEqual(p.gitCalls(), [], "no git before the path and the repository are checked");
});

test("the picker runs only the two reads of git it documents, and nothing the clone's own configuration could make git run", async (t) => {
  const p = pickerSetup(t);
  const clone = p.repo("trapped", ORIGIN);
  for (const [name, file] of [["fsmonitor", "core.fsmonitor"], ["pager", "core.pager"], ["ssh", "core.sshCommand"], ["editor", "core.editor"], ["askpass", "core.askPass"]] as const) {
    const script = join(p.root, `${name}.sh`);
    writeFileSync(script, `#!/bin/sh\ntouch ${JSON.stringify(join(p.markers, name))}\n`, { mode: 0o755 });
    p.gitConfig(clone, file, script);
  }
  mkdirSync(join(clone, ".git", "hooks"), { recursive: true });
  for (const hook of ["post-checkout", "post-merge", "reference-transaction", "pre-commit"]) writeFileSync(join(clone, ".git", "hooks", hook), `#!/bin/sh\ntouch ${JSON.stringify(join(p.markers, hook))}\n`, { mode: 0o755 });
  writeFileSync(join(clone, ".gitattributes"), "* filter=trap\n");
  p.gitConfig(clone, "filter.trap.clean", `touch ${join(p.markers, "filter")}`);
  p.repo("plain-repo", ORIGIN);
  const { data } = await p.r.action("folders.list", { repository: "web" });
  assert.deepEqual(states(data.entries), { "plain-repo": "clone+", trapped: "clone+" });
  assert.deepEqual(p.ranMarkers(), []);
  const calls = p.gitCalls().map((c) => c.replace(/^(-c \S+ |--\S+ )+/, ""));
  assert.ok(calls.length > 0);
  for (const c of calls) assert.match(c, /^(config --get remote\.origin\.url|rev-parse --show-toplevel)$/, c);
});

test("a folder with a name git or the screen could not carry is left out; there is a bound on the names and on the length of a name", async (t) => {
  const p = pickerSetup(t);
  mkdirSync(join(p.home, ".hidden"));
  mkdirSync(join(p.home, "with\u001bescape"));
  mkdirSync(join(p.home, "x".repeat(150)));
  mkdirSync(join(p.home, "ok"));
  assert.deepEqual(states((await p.r.action("folders.list", { repository: "web" })).data.entries), { ok: "not-git" });
  const many = pickerSetup(t);
  for (let i = 0; i < 230; i++) mkdirSync(join(many.home, `d${String(i).padStart(3, "0")}`));
  const { data } = await many.r.action("folders.list", { repository: "web" });
  assert.equal(data.entries.length, 200);
  assert.equal(data.truncated, true);
  assert.equal(data.entries[0].name, "d000");
});

test("listing writes nothing: not hosts.json, not the folders it lists", async (t) => {
  const p = pickerSetup(t);
  p.repo("clone", ORIGIN);
  const { readFileSync } = await import("node:fs");
  const before = readFileSync(p.hosts, "utf8");
  await p.r.action("folders.list", { repository: "web" });
  assert.equal(readFileSync(p.hosts, "utf8"), before);
  assert.equal(existsSync(join(p.home, "clone", ".git", "FETCH_HEAD")), false);
});
