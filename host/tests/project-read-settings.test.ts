// project.read : les réglages de plus (T-205.1, capacité `project.settings`) et la CI, qui sort de la liste blanche.
// Un contrat entre l'hôte et le poste (règle 2) et une frontière (règle 1) : la lecture nomme ses champs un à un, bornés
// par le schéma ; aucun jeton, aucune clé, aucune liste de sortie ne sort.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";
import { MAX_CI_COMMAND_BYTES } from "../../shared/src/config/project-config.ts";
import { answerLine } from "../src/workstation-api/server.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { home, useHome } from "../../tests/lib/control-fixture.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";

useHome();

const write = (project: unknown) => writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify({ project }));
const read = async () => {
  const text = await answerLine(fakeContext(), JSON.stringify({ v: 1, verb: "project.read" }),
    { handlers: HANDLERS, project: () => loadConfig(configPath()).project, commit: () => null });
  const a = JSON.parse(text);
  assert.equal(a.ok, true, text);
  return { text, data: a.data };
};

test("the capability that announces the settings is declared, and the CI keeps its own", async () => {
  const caps = await declaredCapabilities();
  assert.ok(caps.includes("project.settings"));
  assert.ok(caps.includes("project.ci"));
});

test("project.read gives the CI with its time, and each setting by name", async () => {
  const keyDir = join(home, "agent-forge", "deploy-keys");
  mkdirSync(keyDir, { recursive: true });
  write({
    repositories: {
      web: { repo: "o/web", lfs: true, specDir: "docs/specs", ci: { command: "pnpm test", timeoutSeconds: 600 } },
      api: { repo: "o/api" },
    },
    executors: { count: 1, strict: true },
    egress: { allowlist: ["a.example", ".b.example", "c.example"] },
    tickets: { prefix: "X", studio: { origin: "https://studio.example", backlog: "BK", epic: "BK-1", repository: "web", credential: "/secret/token" } },
    briefs: { dir: "/srv/briefs", studio: { folder: "Specs/Web", set: "web" } },
    gitIdentity: { name: "Ada Dev", email: "ada@example.test" },
  });
  const { data } = await read();
  assert.equal(VERBS["project.read"].result.safeParse(data).success, true, JSON.stringify(data));
  assert.deepEqual(data.project.repositories.web.ci, { command: "pnpm test", timeoutSeconds: 600 });
  assert.equal(data.project.repositories.api.ci, undefined);
  assert.deepEqual(data.settings, {
    repositories: { web: { lfs: true, specDir: "docs/specs" }, api: { lfs: false, specDir: null } },
    executors: { strict: true, egressExceptions: 3 },
    tickets: { connector: "studio", prefix: "X", gitIdentity: { name: "Ada Dev", email: "ada@example.test" } },
    briefs: { dir: "/srv/briefs", studio: { folder: "Specs/Web", set: "web" } },
  });
});

test("project.read: Markdown tickets, no identity, no strict mode, an adapter is named by kind only", async () => {
  write({ repositories: { web: { repo: "o/web" } }, executors: { count: 1 } });
  const plain = (await read()).data.settings;
  assert.equal(plain.tickets.connector, "markdown");
  assert.equal(plain.tickets.prefix, "T");
  assert.equal(plain.tickets.gitIdentity, null);
  assert.deepEqual(plain.executors, { strict: false, egressExceptions: 0 });
  assert.equal(plain.briefs.studio, undefined);
  write({ repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { adapter: { command: "/opt/adapter-bin", credential: "/secret/adapter-token" } } });
  const { text, data } = await read();
  assert.equal(data.settings.tickets.connector, "adapter");
  for (const s of ["adapter-bin", "adapter-token"]) assert.ok(!text.includes(s), s);
});

// Une frontière : une configuration piégée ne laisse sortir ni le jeton du Studio, ni une clé, ni la liste de sortie.
test("project.read lets no token, key or egress entry out of a configuration that holds them", async () => {
  const key = join(home, "agent-forge", "deploy-keys", "web");
  mkdirSync(join(home, "agent-forge", "deploy-keys"), { recursive: true });
  writeFileSync(key, "PRIVATE-KEY-MATERIAL\n", { mode: 0o600 });
  writeFileSync(`${key}.pub`, "ssh-ed25519 AAAAPUBLICKEYMATERIAL forge-deploy\n");
  write({
    repositories: { web: { repo: "o/web", deployKey: key, ci: { command: "pnpm test" } } },
    executors: { count: 1, strict: true },
    egress: { allowlist: ["secret-registry.example", ".internal-cdn.example"] },
    tickets: { studio: { origin: "https://studio.example", backlog: "BK", epic: "BK-1", repository: "web", credential: "/secret/studio-token" } },
  });
  const { text, data } = await read();
  for (const s of ["PRIVATE-KEY-MATERIAL", "AAAAPUBLICKEYMATERIAL", "ssh-ed25519", key, "studio-token", "credential", "secret-registry", "internal-cdn", "allowlist"]) {
    assert.ok(!text.includes(s), s);
  }
  assert.equal(data.settings.executors.egressExceptions, 2);
  assert.equal(data.publicKeys, undefined);
  assert.equal(data.kept, undefined);
});

test("the schema bounds the values: a CI command of one line, a time from 1 to 7200, short strings", () => {
  const base = {
    vm: false, host: { memoryBytes: 1, cpus: 1, reserveBytes: 0 }, bases: {}, read: {}, studio: null,
    project: { repositories: {}, executors: { count: 1, memory: null }, control: { memory: null } },
  };
  const withCi = (ci: unknown) => ({ ...base, project: { ...base.project, repositories: { web: { repo: "o/web", deployKey: false, base: null, ci } } } });
  const ok = (ci: unknown) => VERBS["project.read"].result.safeParse(withCi(ci)).success;
  assert.equal(ok({ command: "pnpm test", timeoutSeconds: 7200 }), true);
  assert.equal(ok({ command: "pnpm test" }), true);
  for (const bad of [{ command: "a\nb" }, { command: "" }, { command: "x".repeat(MAX_CI_COMMAND_BYTES + 1) },
    { command: "pnpm test", timeoutSeconds: 0 }, { command: "pnpm test", timeoutSeconds: 7201 }, { command: "pnpm test", timeoutSeconds: 1.5 }]) {
    assert.equal(ok(bad), false, JSON.stringify(bad));
  }
  const settings = (over: Record<string, unknown>) => ({
    ...base,
    settings: {
      repositories: {}, executors: { strict: false, egressExceptions: 0 }, tickets: { connector: "markdown", prefix: "T", gitIdentity: null },
      briefs: { dir: "/b" }, ...over,
    },
  });
  const sOk = (over: Record<string, unknown>) => VERBS["project.read"].result.safeParse(settings(over)).success;
  assert.equal(sOk({}), true);
  assert.equal(sOk({ tickets: { connector: "other", prefix: "T", gitIdentity: null } }), false);
  assert.equal(sOk({ tickets: { connector: "markdown", prefix: "x".repeat(101), gitIdentity: null } }), false);
  assert.equal(sOk({ executors: { strict: false, egressExceptions: -1 } }), false);
  assert.equal(sOk({ repositories: { web: { lfs: true, specDir: "x".repeat(201) } } }), false);
  // A host older than the capability gives no `settings`: the answer stays valid.
  assert.equal(VERBS["project.read"].result.safeParse(base).success, true);
});
