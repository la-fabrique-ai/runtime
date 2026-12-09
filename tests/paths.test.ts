import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { allowlistPath, apiDataDir, configPath, forgeCommand, forgeHome, mirrorPath, repoRoot, workspacesDir } from "../host/src/services/config/paths.ts";
// Read-only, for the one test below: the workstation's copy of the formulas.
import * as workstation from "../workstation/src/services/install/paths.ts";
import { relayClientConfigPath } from "../contributor/src/relay/client.ts";

const KEYS = ["FORGE_HOME", "FORGE_REPO_DIR", "FORGE_WORKSPACES", "FORGE_MIRRORS", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_INVOKED_AS"];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

test("the home is the caller's, never a fixed path", () => {
  delete process.env.FORGE_HOME;
  assert.equal(forgeHome(), homedir());
});

test("the repo root is the directory above host/", () => {
  delete process.env.FORGE_REPO_DIR;
  assert.equal(repoRoot(), resolve(import.meta.dirname, ".."));
});

test("workspaces live in the home", () => {
  delete process.env.FORGE_WORKSPACES;
  process.env.FORGE_HOME = "/h";
  assert.equal(workspacesDir(), "/h/workspaces");
});

test("the config file honours XDG_CONFIG_HOME", () => {
  process.env.XDG_CONFIG_HOME = "/x";
  assert.equal(configPath(), join("/x", "agent-forge", "config.json"));
});

test("the allowlist sits next to the config and honours XDG_CONFIG_HOME", () => {
  process.env.XDG_CONFIG_HOME = "/x";
  assert.equal(allowlistPath(), join("/x", "agent-forge", "egress-allowlist"));
  process.env.XDG_CONFIG_HOME = "";
  process.env.FORGE_HOME = "/h";
  assert.equal(allowlistPath(), "/h/.config/agent-forge/egress-allowlist");
});

test("an empty XDG_CONFIG_HOME means unset", () => {
  process.env.XDG_CONFIG_HOME = "";
  process.env.FORGE_HOME = "/h";
  assert.equal(configPath(), "/h/.config/agent-forge/config.json");
});

test("FORGE_MIRRORS overrides the mirrors directory", () => {
  process.env.FORGE_MIRRORS = "/m";
  assert.equal(mirrorPath("agent-x"), "/m/agent-x.git");
});

test("mirrors default to the home's local share", () => {
  delete process.env.FORGE_MIRRORS;
  delete process.env.XDG_DATA_HOME;
  process.env.FORGE_HOME = "/h";
  assert.equal(mirrorPath("agent-x"), "/h/.local/share/agent-forge/mirrors/agent-x.git");
});

test("mirrors honour XDG_DATA_HOME", () => {
  delete process.env.FORGE_MIRRORS;
  process.env.XDG_DATA_HOME = "/d";
  assert.equal(mirrorPath("agent-x"), "/d/agent-forge/mirrors/agent-x.git");
});

test("an empty XDG_DATA_HOME means unset", () => {
  delete process.env.FORGE_MIRRORS;
  process.env.XDG_DATA_HOME = "";
  process.env.FORGE_HOME = "/h";
  assert.equal(mirrorPath("agent-x"), "/h/.local/share/agent-forge/mirrors/agent-x.git");
});

test("forgeCommand is the invoked path, made absolute but not resolved", () => {
  process.env.FORGE_INVOKED_AS = "./cli/forge";
  assert.equal(forgeCommand(), resolve("./cli/forge"));
});

test("forgeCommand falls back to the shim of this checkout, never a bare forge", () => {
  delete process.env.FORGE_INVOKED_AS;
  assert.equal(forgeCommand(), resolve(repoRoot(), "host", "forge-host"));
});

// The two programs each own their paths (plan des sous-projets, tâche 1b.1): the formulas they share are
// copied, and must stay in agreement. The relay's client has a third copy of the configuration folder
// (relay/client.ts: the contributor imports neither program's paths).
test("the workstation's, the host's and the relay client's path formulas agree", () => {
  const environments: Record<string, string | undefined>[] = [
    { FORGE_HOME: undefined, XDG_CONFIG_HOME: undefined, XDG_DATA_HOME: undefined },
    { FORGE_HOME: "/h", XDG_CONFIG_HOME: "/c", XDG_DATA_HOME: "/d" },
    { FORGE_HOME: "/h", XDG_CONFIG_HOME: "", XDG_DATA_HOME: "" },
  ];
  for (const env of environments) {
    for (const [k, v] of Object.entries(env)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    assert.equal(workstation.forgeHome(), forgeHome(), JSON.stringify(env));
    assert.equal(workstation.configPath(), configPath(), JSON.stringify(env));
    assert.equal(workstation.laptopDataDir(), dirname(apiDataDir()), JSON.stringify(env));
    assert.equal(relayClientConfigPath(), join(dirname(configPath()), "relay.json"), JSON.stringify(env));
    assert.equal(relayClientConfigPath(), join(dirname(workstation.configPath()), "relay.json"), JSON.stringify(env));
  }
});

