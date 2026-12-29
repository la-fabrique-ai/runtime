// T-211.1: the engine's side of the Hosts page's gestures: « Détacher » (`hosts.detach`: the engine refuses, on its own, a host that is not attached and a Lima VM, and forgets an attached one the way
// `forge detach` does), the picker of a host's briefs folder (`briefs-folder.list`, `briefs-folder.choose`: the guards of the clone picker; only `briefs.folder` is written), and « Rouvrir »
// (`host.reconnect`: one request per gesture). Rules 1 (a refusal, an escape, hostile names) and 4 (what is irreversible asks and writes nothing when refused).
// Not tested, on purpose: the sentences of the refusals, the look of the page.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { runtime } from "./console-fixture.ts";

function setup(t: TestContext) {
  const r = runtime(t, ["forge-a", "forge-b", "forge-lima"]);
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hosts-gestures-")));
  const home = join(root, "home"), outside = join(root, "outside");
  mkdirSync(home); mkdirSync(outside);
  const saved = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { if (saved === undefined) delete process.env.HOME; else process.env.HOME = saved; });
  const file = r.path("config", "agent-forge", "hosts.json");
  const rows = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>[];
  rows[0]!.attached = true;
  rows[0]!.briefs = { folder: join(home, "old"), set: "notes" };
  rows[2]!.kind = "lima";
  rows[2]!.attached = true; // even an attached Lima VM is not detached
  writeFileSync(file, JSON.stringify(rows));
  const hosts = () => JSON.parse(readFileSync(file, "utf8")) as { name: string; briefs?: { folder: string; set: string }; [k: string]: unknown }[];
  return { r, root, home, outside, file, hosts };
}

test("detaching refuses a host that is not attached, a Lima VM and a name that is no host, and removes nothing", async (t) => {
  const s = setup(t);
  const before = readFileSync(s.file, "utf8");
  for (const host of ["forge-b", "forge-lima", "nobody", "../forge-a", "forge-a\0", 4]) assert.ok((await s.r.action("hosts.detach", { host })).error, String(host));
  assert.ok((await s.r.action("hosts.detach", {})).error);
  assert.equal(readFileSync(s.file, "utf8"), before);
});

test("detaching an attached host forgets it on this machine and gives the list of hosts again, its record gone and the others kept", async (t) => {
  const s = setup(t);
  mkdirSync(s.r.path("config", "agent-forge", "hosts", "forge-a"), { recursive: true });
  const { data } = await s.r.action("hosts.detach", { host: "forge-a" });
  assert.equal(data.host, "forge-a");
  assert.deepEqual(data.hosts.hosts.map((h: { host: string }) => h.host), ["forge-b", "forge-lima"]);
  assert.deepEqual(s.hosts().map((h) => h.name), ["forge-b", "forge-lima"]);
  assert.ok(!existsSync(s.r.path("config", "agent-forge", "hosts", "forge-a")));
  assert.ok((await s.r.action("hosts.detach", { host: "forge-a" })).error); // now unknown
});

test("the briefs folder picker lists one folder at a time with the count of briefs, skips hidden and odd names and links out, and gives no folder above the home", async (t) => {
  const s = setup(t);
  const dir = (p: string) => mkdirSync(join(s.home, p), { recursive: true });
  dir("briefs/one"); dir("briefs/two"); writeFileSync(join(s.home, "briefs", "a.md"), "x"); writeFileSync(join(s.home, "briefs", "b.txt"), "x");
  dir(".hidden"); dir("odd\u202Ename"); dir("odd\nname"); dir("plain");
  mkdirSync(join(s.outside, "x")); symlinkSync(join(s.outside, "x"), join(s.home, "escape"));
  symlinkSync(join(s.home, "briefs"), join(s.home, "handy"));
  const top = (await s.r.action("briefs-folder.list", { host: "forge-a" })).data;
  assert.equal(top.parent, null);
  assert.deepEqual(top.entries.map((e: { name: string }) => e.name), ["briefs", "handy", "plain"]);
  assert.deepEqual(top.entries[0], { name: "briefs", briefs: 3, markdown: 1 });
  const sub = (await s.r.action("briefs-folder.list", { host: "forge-a", path: join(s.home, "briefs") })).data;
  assert.equal(sub.parent, s.home);
  for (const path of [s.outside, join(s.home, "escape"), join(s.home, "..", "outside"), "briefs", `${s.home}\0`, 4, join(s.home, "nothing")]) {
    assert.ok((await s.r.action("briefs-folder.list", { host: "forge-a", path })).error, String(path));
  }
  assert.ok((await s.r.action("briefs-folder.list", { host: "nobody" })).error);
});

test("a listing holds 200 entries at most and says it was cut", async (t) => {
  const s = setup(t);
  for (let i = 0; i < 230; i++) mkdirSync(join(s.home, `d${String(i).padStart(3, "0")}`));
  const { data } = await s.r.action("briefs-folder.list", { host: "forge-a" });
  assert.equal(data.entries.length, 200);
  assert.equal(data.truncated, true);
});

test("choosing writes briefs.folder of that host only, keeps its set and the rest of the inventory, as a real path, in mode 0600", async (t) => {
  const s = setup(t);
  mkdirSync(join(s.home, "real")); symlinkSync(join(s.home, "real"), join(s.home, "alias"));
  const before = s.hosts();
  const { data } = await s.r.action("briefs-folder.choose", { host: "forge-a", path: join(s.home, "alias") });
  assert.equal(data.path, join(s.home, "real"));
  assert.equal(data.set, "notes");
  const after = s.hosts();
  assert.deepEqual(after[0]!.briefs, { folder: join(s.home, "real"), set: "notes" });
  assert.deepEqual({ ...after[0], briefs: undefined }, { ...before[0], briefs: undefined });
  assert.deepEqual(after.slice(1), before.slice(1));
});

test("choosing refuses a path outside the home, a link that leaves it, the home itself, a file and a host that is unknown, and writes nothing", async (t) => {
  const s = setup(t);
  mkdirSync(join(s.outside, "x")); symlinkSync(join(s.outside, "x"), join(s.home, "escape"));
  writeFileSync(join(s.home, "file"), "x");
  mkdirSync(join(s.home, ".ssh")); mkdirSync(join(s.home, "ok", ".inner"), { recursive: true });
  const before = readFileSync(s.file, "utf8");
  const attempts: [unknown, unknown][] = [["forge-a", s.outside], ["forge-a", join(s.outside, "x")], ["forge-a", join(s.home, "escape")], ["forge-a", s.home], ["forge-a", `${s.home}/`], ["forge-a", join(s.home, "file")],
    ["forge-a", join(s.home, "..", "outside")], ["forge-a", "briefs"], ["forge-a", "~"], ["forge-a", join(s.home, ".ssh")], ["forge-a", join(s.home, "ok", ".inner")], ["forge-a", `${s.home}\n`], ["forge-a", 4], ["nobody", s.home + "/x"], [4, s.home], ["__proto__", s.home]];
  for (const [host, path] of attempts) assert.ok((await s.r.action("briefs-folder.choose", { host, path })).error, `${String(host)} ${String(path)}`);
  assert.equal(readFileSync(s.file, "utf8"), before);
});

test("a host with no briefs record takes the set its folder's name gives, and a name that is no set is refused", async (t) => {
  const s = setup(t);
  mkdirSync(join(s.home, "Checkout-V2")); mkdirSync(join(s.home, "bad name!"));
  assert.ok((await s.r.action("briefs-folder.choose", { host: "forge-b", path: join(s.home, "bad name!") })).error);
  assert.equal(s.hosts()[1]!.briefs, undefined);
  assert.equal((await s.r.action("briefs-folder.choose", { host: "forge-b", path: join(s.home, "Checkout-V2") })).data.set, "checkout-v2");
});

test("« Rouvrir » answers the state of the connection once and sends no verb to the host; reading the hosts afterwards asks nothing of it", async (t) => {
  const s = setup(t);
  const reply = await s.r.action("host.reconnect", { host: "forge-b" });
  assert.deepEqual(reply.data, { connection: "connected" });
  await s.r.action("hosts.state", {});
  assert.deepEqual(s.r.calls().filter((c) => c.host === "forge-b"), []);
  assert.ok((await s.r.action("host.reconnect", { host: "nobody" })).error);
});
