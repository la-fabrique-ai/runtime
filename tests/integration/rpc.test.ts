// `forge rpc` (le protocole d'un écran) sur un Incus jetable, opt-in : après un
// converge, une requête par appel, une ligne de réponse.
//
//   FORGE_INTEGRATION=1 node --test --test-concurrency=1 tests/integration/rpc.test.ts
import { test, before, after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { parseAnswer } from "../../shared/src/workstation-api/envelope.ts";
import { ENABLED, FORGE, must, raw } from "./lib.ts";
import { pause, projectHarness, runAsync, type ProjectHarness } from "./project-lib.ts";

const PROJECT = "forge-selftest-rpc";
// Les sept slots (1 à 7, host/src/services/incus/objects.ts) sont pris : celui de channel (6), que
// cette suite partage. Les suites tournent une à une (--test-concurrency=1) et
// chacune défait son projet.
const SLOT = "6";

const h: ProjectHarness | null = ENABLED ? projectHarness(PROJECT, SLOT, 1) : null;

before((t) => {
  if (!ENABLED) return (t as TestContext).skip("set FORGE_INTEGRATION=1 to run against a test Incus");
  h!.before();
});

after(async () => {
  if (h) await h.after();
});

// `forge rpc` en hôte, la requête sur l'entrée. Asynchrone : l'API que le contrôle
// interroge tourne dans le process de la suite, qu'un appel synchrone bloquerait.
const rpc = async (req: object) => {
  const r = await runAsync("env", [`XDG_RUNTIME_DIR=${join(h!.root, "xdg-runtime")}`, FORGE, "rpc"], JSON.stringify(req));
  assert.equal(r.status, 0, raw("forge rpc", r));
  const a = parseAnswer(r.stdout.trimEnd());
  assert.ok(a !== null, raw("forge rpc answered no line", r));
  return a;
};

test("forge rpc: hello, tickets.list, and a gesture on an unknown ticket is not-found", { skip: !ENABLED }, async (t: TestContext) => {
  if (!h!.prepareImage()) return t.skip("no agent-base in project agent-forge (run 'forge image build')");
  const cfg = h!.seed();
  const converged = h!.forge(["team", "converge"]);
  if (converged.status !== 0 && /the image has no forge-orch user/.test(converged.stderr)) {
    return t.skip("agent-base has no forge-orch user: run 'forge image build' with this branch");
  }
  must("team converge", converged);
  await h!.waitOrchestratorActive();
  await h!.serve(cfg);

  const hello = await rpc({ v: 1, verb: "hello" });
  assert.ok(hello.ok && (hello.data as { protocol: number }).protocol === 1, JSON.stringify(hello));

  // Le canal s'ouvre au démarrage du service.
  let listed = await rpc({ v: 1, verb: "tickets.list" });
  for (let i = 0; i < 30 && !listed.ok; i++) {
    await pause(1000);
    listed = await rpc({ v: 1, verb: "tickets.list" });
  }
  assert.equal(listed.ok, true, JSON.stringify(listed));

  const approve = await rpc({ v: 1, verb: "ticket.approve", params: { id: "T-404", file: "spec", revision: 1 } });
  assert.equal(approve.ok === false && approve.error.code, "not-found", JSON.stringify(approve));

  // An older workstation types `forge` on a newer host (plan des sous-projets, tâche 3a.5): there, forge is a
  // link to forge-host, as /usr/local/bin/forge → current/cli/forge-host, and still answers.
  const bin = mkdtempSync(join(h!.root, "bin-"));
  symlinkSync(FORGE, join(bin, "forge"));
  const env = `XDG_RUNTIME_DIR=${join(h!.root, "xdg-runtime")}`;
  const old = await runAsync("env", [env, join(bin, "forge"), "rpc"], JSON.stringify({ v: 1, verb: "hello" }));
  assert.equal(old.status, 0, raw("forge rpc through forge", old));
  assert.equal(parseAnswer(old.stdout.trimEnd())?.ok, true, raw("forge rpc through forge", old));
  const status = await runAsync("env", [env, join(bin, "forge"), "team", "status", "--json"], "");
  assert.equal(status.status, 0, raw("forge team status through forge", status));
  assert.ok(Array.isArray((JSON.parse(status.stdout) as { members?: unknown }).members), raw("forge team status through forge", status));
});
