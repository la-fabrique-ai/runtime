// T-114, rule 1 on a real Incus: the host never writes as root where an instance user can plant a link.
//
//   FORGE_INTEGRATION=1 node --test --test-concurrency=1 tests/integration/planted-links.test.ts
//
// `incus file push` runs as root, follows a symlink and gives its target the owner it is asked for. So, in
// an executor and in the orchestrator's container, the user plants links (in place of a file forge writes,
// then in place of a directory above it) to a victim that root owns, and the next `forge team converge` runs.
// Whatever the converge then does or refuses, the victim must keep its owner, its mode and its content.
//
// It fails without the fix: check out the host code from before T-114 over this checkout
//   git checkout origin/main -- host/src && FORGE_INTEGRATION=1 node --test tests/integration/planted-links.test.ts
// (then `git checkout HEAD -- host/src`): the old pushText follows the link, the victim becomes aiuser's.
//
// Needs agent-base in project agent-forge (`forge image build`), else it is skipped. Own slot (8), own Incus
// project, like adapter.test.ts.
import { test, before, after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { executorName, ORCHESTRATOR } from "../../host/src/services/project/project.ts";
import { ADAPTER_CREDENTIAL, ADAPTER_DIR, ADAPTER_PATH, CLAUDE_JSON } from "../../host/src/services/project/provision.ts";
import { CONTAINER_TOKEN_PATH } from "../../host/src/services/project/provision-parts.ts";
import { KIT_MANIFEST } from "../../host/src/services/project/reference-kit.ts";
import { ENABLED, incus, must, raw, type Run } from "./lib.ts";
import { projectHarness, type ProjectHarness } from "./project-lib.ts";

const PROJECT = "forge-selftest-links";
// The other suites have slots 1 to 7.
const SLOT = "8";
const EX = executorName(1);
const h: ProjectHarness | null = ENABLED ? projectHarness(PROJECT, SLOT, 1) : null;

before(() => h?.before());
after(async () => { await h?.after(); });

const HOME = "/home/aiuser";
// What an agent could plant a link in place of: each file the converge writes in an executor's home.
const FILES = [
  `${HOME}/.claude/CLAUDE.md`, `${HOME}/.claude/settings.json`, KIT_MANIFEST,
  `${HOME}/.codex/AGENTS.md`, `${HOME}/.codex/config.toml`,
  `${HOME}/.config/opencode/AGENTS.md`, `${HOME}/.config/opencode/opencode.json`,
  `${HOME}/.config/opencode/plugins/forge-status.js`,
  CONTAINER_TOKEN_PATH, CLAUDE_JSON,
];
// … and each directory above them.
const DIRS = [`${HOME}/.claude`, `${HOME}/.codex`, `${HOME}/.config/opencode`, `${HOME}/.config/forge`];
const ADAPTER_FILES = [ADAPTER_PATH, ADAPTER_CREDENTIAL];

const ADAPTER = `#!/bin/sh
read -r line
echo '{"ok":true,"result":{"tickets":[],"problems":[]}}'
`;

// As root, in the instance (the victim is root's: only root sets it up and looks at it).
const asRoot = (name: string, script: string): Run => incus(PROJECT, ["exec", name, "--", "sh", "-c", script]);
const asUser = (name: string, user: "aiuser" | "orch", script: string): Promise<Run> =>
  user === "aiuser" ? h!.asAiuser(name, ["sh", "-c", script]) : h!.asOrch(["sh", "-c", script]);

// Owner, mode, size and content hash of a victim (a file, or every entry of a directory): what must not move.
const snapshot = (name: string, victim: string) =>
  must(`snapshot of ${victim}`, asRoot(name,
    `find ${victim} -printf '%p %U:%G %m %s\\n' | sort; find ${victim} -type f -exec sha256sum {} + | sort`)).stdout;

// A converge may fail (an aiuser that cannot write into a root's directory is the right outcome): the
// assertions are about the victim, not about the exit status.
function converge() {
  return h!.forge(["team", "converge"]);
}

test("planted links: a converge never writes through one, in an executor or in the orchestrator's container", { skip: !ENABLED }, async (t: TestContext) => {
  if (!h!.prepareImage()) return t.skip("no agent-base in project agent-forge (run 'forge image build')");
  const command = join(h!.root, "adapter");
  const credential = join(h!.root, "adapter-token");
  writeFileSync(command, ADAPTER, { mode: 0o755 });
  writeFileSync(credential, "selftest-token\n", { mode: 0o600 });
  h!.seed({ tickets: { adapter: { command, credential } } });
  const first = converge();
  if (first.status !== 0 && /the image has no setfacl or node/.test(first.stderr)) {
    return t.skip("agent-base has no setfacl or node: run 'forge image build' with this branch");
  }
  must("first team converge", first);

  // 1. A link in place of a file. The victim is root's, mode 600, in a root directory.
  const victim = "/etc/forge-selftest-victim";
  must("the victim", asRoot(EX, `printf 'victim\\n' > ${victim} && chown 0:0 ${victim} && chmod 600 ${victim}`));
  must("the orchestrator's victim", asRoot(ORCHESTRATOR, `printf 'victim\\n' > ${victim} && chown 0:0 ${victim} && chmod 600 ${victim}`));
  const before = snapshot(EX, victim);
  const beforeOrch = snapshot(ORCHESTRATOR, victim);
  for (const f of FILES) must(`plant ${f}`, await asUser(EX, "aiuser", `rm -rf '${f}' && mkdir -p "$(dirname '${f}')" && ln -s ${victim} '${f}'`));
  for (const f of ADAPTER_FILES) must(`plant ${f}`, await asUser(ORCHESTRATOR, "orch", `rm -f '${f}' && ln -s ${victim} '${f}'`));
  // A link to something endless, where forge reads: the read is bounded in size and in time.
  must("plant a link to /dev/zero", await asUser(EX, "aiuser", `rm -f '${HOME}/.codex/AGENTS.md' && ln -s /dev/zero '${HOME}/.codex/AGENTS.md'`));
  const second = converge();
  assert.equal(second.status, 0, raw("converge over planted file links (a rename replaces a link, it never follows it)", second));
  assert.equal(snapshot(EX, victim), before, "the executor's victim changed through a planted file link");
  assert.equal(snapshot(ORCHESTRATOR, victim), beforeOrch, "the orchestrator's victim changed through a planted file link");
  for (const f of [`${HOME}/.claude/CLAUDE.md`, `${HOME}/.claude/settings.json`, `${HOME}/.codex/AGENTS.md`]) {
    assert.equal(asRoot(EX, `test -L '${f}'`).status === 0, false, `${f} is still a link: forge wrote through it or left it`);
    assert.equal(asRoot(EX, `stat -c %U '${f}'`).stdout.trim(), "aiuser", f);
  }
  for (const f of ADAPTER_FILES) {
    assert.equal(asRoot(ORCHESTRATOR, `stat -c '%U %a' '${f}'`).stdout.trim(), f === ADAPTER_PATH ? "forge-orch 700" : "forge-orch 600", f);
  }

  // 2. A link in place of a directory above the files: the victim is a root's directory holding root's
  // copy of every file the real one held, so a write through the link would show as a changed owner or content.
  const victimDir = "/etc/forge-selftest-victim-dir";
  const dirRounds: { name: string; user: "aiuser" | "orch"; dir: string }[] = [
    ...DIRS.map((dir) => ({ name: EX, user: "aiuser" as const, dir })),
    { name: ORCHESTRATOR, user: "orch" as const, dir: ADAPTER_DIR },
  ];
  for (const { name, user, dir } of dirRounds) {
    must(`the directory victim for ${dir}`, asRoot(name,
      `rm -rf ${victimDir} && cp -a '${dir}' ${victimDir} && chown -R 0:0 ${victimDir} && chmod -R go-w ${victimDir}`));
    const snap = snapshot(name, victimDir);
    must(`plant ${dir}`, await asUser(name, user, `mv '${dir}' '${dir}.real' && ln -s ${victimDir} '${dir}'`));
    converge();
    assert.equal(snapshot(name, victimDir), snap, `${dir}: the victim directory changed through a planted link`);
    must(`restore ${dir}`, await asUser(name, user, `rm -rf '${dir}'; mv '${dir}.real' '${dir}'`));
    must(`remove the victim of ${dir}`, asRoot(name, `rm -rf ${victimDir}`));
  }
});
