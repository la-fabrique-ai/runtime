import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { parseConfig } from "../src/services/config/config.ts";
import { diskProblems } from "../src/services/project/disk-state.ts";

// T-77, règle 3 : le problème se lève au seuil de 90 % (disque ou inodes), avec le chiffre, et se tait en dessous.
const cfg = parseConfig("/c.json", { project: { repositories: { web: { repo: "o/web" } }, executors: { count: 2 } } });
const df = (root: number, tmp: number) =>
  `Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/a 100 ${root} 1 ${root}% /\n/dev/b 100 ${tmp} 1 ${tmp}% /tmp\n`;

function host(rules: { match: string; stdout: string }[], stopped = false) {
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", "agent-executor-1", { status: stopped ? "Stopped" : "Running" });
  fake.addInstance("agent-forge", "agent-executor-2", { status: "Running" });
  return fakeContext({ incus: fake, rules });
}

test("an executor at 90 % of its inodes or more is a problem with the figure; 89 % is not", async () => {
  const at90 = host([{ match: "agent-executor-1 -- df -Pi", stdout: df(10, 90) }, { match: "df -P", stdout: df(10, 10) }]);
  const p = await diskProblems(at90, cfg);
  assert.equal(p.length, 1);
  assert.match(p[0]!, /agent-executor-1's inodes is 90% full/);
  const at89 = host([{ match: "df -Pi", stdout: df(89, 89) }, { match: "df -P", stdout: df(10, 10) }]);
  assert.deepEqual(await diskProblems(at89, cfg), []);
});

test("a full disk is named with its figure; a stopped executor and a silent read are no problem", async () => {
  const full = host([{ match: "df -Pi", stdout: df(10, 10) }, { match: "df -P", stdout: df(97, 20) }]);
  const p = await diskProblems(full, cfg);
  assert.equal(p.length, 2);
  assert.match(p[0]!, /disk is 97% full/);
  const stopped = await diskProblems(host([{ match: "df -P", stdout: df(99, 99) }], true), cfg);
  assert.ok(stopped.every((l) => !l.includes("executor-1")));
  assert.deepEqual(await diskProblems(host([{ match: "df -P", stdout: "garbage" }]), cfg), []);
});
