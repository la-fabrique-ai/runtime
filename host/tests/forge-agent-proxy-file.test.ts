import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { proxyPlan } from "../../shared/src/system/ipv4.ts";
import { instanceEnv, profileScript } from "../src/services/egress/strict.ts";

// The contract between the two sides of T-250: what forge writes as root (profileScript) and what the
// launcher accepts. The launcher runs in an environment without any proxy variable, as under a terminal
// core that the system started at boot. The launcher's own cases (refusals, text-only values) are in
// containers/common/tests/test-forge-agent-proxy.sh.
const LAUNCHER = resolve(import.meta.dirname, "../../containers/common/forge-agent");

test("a session started without the instance environment gets every variable forge writes", () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-agent-proxy-"));
  const bin = join(dir, "bin");
  const file = join(dir, "agent-forge-proxy.sh");
  const token = join(dir, "token");
  writeFileSync(token, "tok\n");
  writeFileSync(file, profileScript(instanceEnv(proxyPlan("10.77.0.1/24", 0))));
  chmodSync(file, 0o644);
  spawnSync("mkdir", [bin]);
  writeFileSync(join(bin, "claude"), "#!/bin/bash\nenv\n");
  chmodSync(join(bin, "claude"), 0o755);
  const r = spawnSync("bash", [LAUNCHER, "--forge-task", "agent-x-a"], {
    encoding: "utf8",
    env: {
      PATH: `${bin}:${process.env.PATH}`, FORGE_TOKEN_FILE: token, FORGE_ENV_FILE: join(dir, "none"), FORGE_HOME_DIR: join(dir, "home"),
      FORGE_PROXY_FILE: file, FORGE_PROXY_OWNER_UID: String(process.getuid!()),
    },
  });
  assert.equal(r.status, 0, r.stderr);
  const got = Object.fromEntries(r.stdout.split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  for (const [k, v] of Object.entries(instanceEnv(proxyPlan("10.77.0.1/24", 0)))) assert.equal(got[k], v, k);
});
