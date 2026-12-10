import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { assertNoHostGitIn } from "../../tests/lib/host-git.ts";
import { cmdList } from "../src/commands/runtime/list.ts";

const LIST = JSON.stringify([
  { name: "agent-alice-project", status: "Running" },
  { name: "agent-acme-super-long-repository-name", status: "Stopped" },
]);

function ctx() {
  return fakeContext({
    rules: [
      { match: "image get-property", stdout: "bbbb2222" },
      { match: "agent-alice-project user.forge.image_commit", stdout: "aaaa1111" },
      { match: "agent-alice-project user.forge.repo", stdout: "alice/project" },
      { match: "agent-alice-project user.forge.mode", stdout: "autonomous" },
      { match: "agent-acme-super-long-repository-name user.forge.image_commit", stdout: "bbbb2222" },
      { match: "agent-acme-super-long-repository-name user.forge.repo", stdout: "acme/super-long-repository-name" },
      { match: "agent-acme-super-long-repository-name user.forge.mode", stdout: "supervised" },
      { match: "incus --project agent-forge list", stdout: LIST },
      { match: "git worktree list", stdout: "worktree /workspace\nworktree /workspace/.trees/cli\nworktree /workspace/.trees/docs\nworktree /workspace/.trees/api\n" },
      { match: "ps -u 1001 -o args=", stdout: "/bin/bash /usr/local/bin/forge-agent --forge-task agent-alice-project-cli\n" },
    ],
  });
}

test("a behind container is reported without the two sha", async () => {
  const c = ctx();
  await cmdList(c);
  assert.match(c.out_lines[1], /^alice\/project\s+autonomous\s+\?\s+Running\s+behind$/);
});

test("the two task states are distinguished", async () => {
  const c = ctx();
  await cmdList(c);
  assert.match(c.out_lines[2], /^ {2}cli\s+running$/);
  assert.match(c.out_lines[3], /^ {2}docs\s+stopped$/);
  assert.match(c.out_lines[4], /^ {2}api\s+stopped$/);
});

test("a stopped container yields no task rows and is not inspected", async () => {
  const c = ctx();
  await cmdList(c);
  assert.match(c.out_lines[5], /^acme\/super-long-repository-name\s+supervised\s+\?\s+Stopped\s+ok$/);
  assert.equal(c.out_lines.length, 6);
});

test("forge list runs a single incus list for the whole command", async () => {
  const c = ctx();
  await cmdList(c);
  const listings = c.calls.filter((call) => call.join(" ") === "incus --project agent-forge list -f json");
  assert.equal(listings.length, 1, `${listings.length} full listings instead of 1`);
});

test("a container with no repo metadata falls back to its name", async () => {
  const c = fakeContext({
    rules: [
      { match: "incus --project agent-forge list", stdout: JSON.stringify([{ name: "agent-orphan", status: "Stopped" }]) },
      { match: "image get-property", stdout: "" },
    ],
  });
  await cmdList(c);
  assert.match(c.out_lines[1], /^agent-orphan\s+-\s+\?\s+Stopped\s+unknown$/);
});

test("every container is compared against agent-base, read once", async () => {
  const c = ctx();
  await cmdList(c);
  const reads = c.calls.filter((call) => call.join(" ").includes("image get-property"));
  assert.deepEqual(reads.map((call) => call.slice(-2)), [["agent-base", "user.forge.commit"]]);
});

test("the EGRESS column comes from the effective NIC", async () => {
  const nic = (acl: string, egress: string) => ({ eth0: { type: "nic", "security.acls": acl, "security.acls.default.egress.action": egress } });
  const c = fakeContext({
    rules: [
      { match: "incus --project agent-forge list", stdout: JSON.stringify([
        { name: "agent-a", status: "Stopped", expanded_devices: nic("forge-egress-strict", "reject") },
        { name: "agent-b", status: "Stopped", expanded_devices: nic("forge-egress", "allow") },
        { name: "agent-c", status: "Stopped", expanded_devices: nic("mine", "allow") },
      ]) },
      { match: "image get-property", stdout: "" },
    ],
  });
  await cmdList(c);
  assert.match(c.out_lines[1], /^agent-a\s+-\s+strict\s+Stopped/);
  assert.match(c.out_lines[2], /^agent-b\s+-\s+open\s+Stopped/);
  assert.match(c.out_lines[3], /^agent-c\s+-\s+\?\s+Stopped/);
});

test("forge list runs no host git", async () => {
  const c = ctx();
  await cmdList(c);
  assertNoHostGitIn(c.calls, "/workspace");
  assert.ok(!c.calls.some((call) => call[0] === "git"));
});
