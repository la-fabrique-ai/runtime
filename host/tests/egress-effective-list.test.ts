import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseProject } from "../../shared/src/config/project-config.ts";
import { allowlistReaches } from "../src/services/egress/allowlist.ts";
import { closedListFor, effectiveList, forgeNeeds } from "../src/services/egress/effective-list.ts";
import { allowlistText } from "../src/services/egress/proxy.ts";

let home: string;
let saved: string | undefined;
beforeEach(() => {
  saved = process.env.FORGE_HOME;
  home = mkdtempSync(join(tmpdir(), "forge-home-"));
  process.env.FORGE_HOME = home;
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  if (saved === undefined) delete process.env.FORGE_HOME; else process.env.FORGE_HOME = saved;
});

const project = (extra: Record<string, unknown> = {}) =>
  parseProject("config.json", { repositories: { web: { repo: "o/web" } }, executors: { count: 1, strict: true }, ...extra });

// Raison 1 : la liste n'est écrite que par l'humain (fichier de l'hôte ou réglages du projet).
test("the project's list adds to the host's file and to what forge needs, and nothing else adds", () => {
  const p = project({ egress: { allowlist: ["registry.example.org", ".corp.example"] } });
  const list = closedListFor(["api.anthropic.com", "registry.npmjs.org"], p);
  for (const e of ["registry.npmjs.org", "registry.example.org", ".corp.example", "platform.claude.com", "downloads.claude.ai"]) {
    assert.ok(list.entries.includes(e), e);
  }
  assert.equal(list.entries.length, 6);
  assert.deepEqual(closedListFor([], null).entries.sort(), ["api.anthropic.com", "downloads.claude.ai", "platform.claude.com"]);
});

test("the project's list comes from the config only: a project key that is not valid is refused, whoever wrote it", () => {
  assert.throws(() => project({ egress: { allowlist: ["Example.COM"] } }), /egress\.allowlist\[0\]/);
  assert.throws(() => project({ egress: { allowlist: ["10.0.0.1"] } }), /IP address/);
  assert.throws(() => project({ egress: { allowlist: ["a.example.org", ".example.org"] } }), /overlaps/);
  assert.throws(() => project({ egress: { other: [] } }), /unknown key/);
  assert.deepEqual(project()?.egress, undefined);
});

test("forge adds the domain of the tools of the host's logins and of the Studio, each with a reason", () => {
  const need = forgeNeeds({ codexAuth: { tokens: {} }, opencodeAuth: {}, studioOrigin: "https://Studio.Example:8443" });
  for (const h of ["api.anthropic.com", "chatgpt.com", "auth.openai.com", "opencode.ai", "studio.example"]) assert.ok(h in need, h);
  assert.ok(Object.values(need).every((w) => w.startsWith("forge: ")));
  assert.ok(!("chatgpt.com" in forgeNeeds({ codexAuth: null, opencodeAuth: null, studioOrigin: null })));
  const text = allowlistText(["studio.example"], { "studio.example": need["studio.example"] });
  assert.match(text, /^# forge: the Studio.*\nstudio\.example\n$/);
});

// A mission is refused (requireEgress) when the list does not reach the tool's host: forge adds it, so it is not.
test("a Codex login's hosts are reached by the list although the host's file lacks them", () => {
  mkdirSync(join(home, ".config", "agent-forge"), { recursive: true });
  writeFileSync(join(home, ".config", "agent-forge", "codex-auth.json"), JSON.stringify({ tokens: { id: "x" } }));
  const base = ["api.anthropic.com"];
  assert.equal(allowlistReaches(base, "chatgpt.com"), false);
  const list = closedListFor(base, project());
  assert.equal(allowlistReaches(list.entries, "chatgpt.com"), true);
  assert.equal(allowlistReaches(list.entries, "auth.openai.com"), true);
});

test("layers never duplicate: a wider entry replaces the narrower ones, a covered one is dropped", () => {
  const l = effectiveList({ base: ["a.example.org", "b.example.org"], forge: { "c.example.org": "why" }, project: [".example.org", "x.example.org"] });
  assert.deepEqual(l.entries, [".example.org"]);
  assert.deepEqual(l.why, {});
  const k = effectiveList({ base: [".example.org"], forge: { "c.example.org": "why" }, project: [] });
  assert.deepEqual(k.entries, [".example.org"]);
});
