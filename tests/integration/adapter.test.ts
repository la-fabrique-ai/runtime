// A ticket adapter plugged into a real control container (project.tickets.adapter):
// converge copies its executable and its credential file under forge-orch's
// home, out of aiuser's reach; the Markdown base is neither created nor
// mounted; the Pilot's channel reads the tickets through the adapter.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONTROL, ORCHESTRATOR } from "../../host/src/services/project/project.ts";
import { ENABLED, must, raw } from "./lib.ts";
import { projectHarness, type ProjectHarness } from "./project-lib.ts";

const PROJECT = "forge-selftest-adapter";
// The other suites have slots 1 to 6.
const SLOT = "7";
const h: ProjectHarness | null = ENABLED ? projectHarness(PROJECT, SLOT, 1) : null;

before(() => h?.before());
after(async () => { await h?.after(); });

// The adapter: one line in, one line out. It answers listTickets with no
// ticket, only when its credential file holds the token; anything else is refused.
const ADAPTER = `#!/bin/sh
read -r line
[ "$(cat "$FORGE_ADAPTER_CREDENTIAL_FILE" 2>/dev/null)" = "selftest-token" ] || { echo '{"ok":false,"error":"no credential"}'; exit 0; }
case "$line" in
  *'"op":"listTickets"'*) echo '{"ok":true,"result":{"tickets":[],"problems":[]}}' ;;
  *) echo '{"ok":false,"error":"not in this test"}' ;;
esac
`;

test("an adapter: forge-orch's executable and credential, unreadable by aiuser; no ticket base; the channel reads through it", { skip: !ENABLED }, async (t) => {
  if (!h!.prepareImage()) return t.skip("no agent-base in project agent-forge (run 'forge image build')");
  const command = join(h!.root, "adapter");
  const credential = join(h!.root, "adapter-token");
  writeFileSync(command, ADAPTER, { mode: 0o755 });
  writeFileSync(credential, "selftest-token\n", { mode: 0o600 });
  h!.seed({ tickets: { adapter: { command, credential } } });
  must("team converge", h!.forge(["team", "converge"]));
  await h!.waitOrchestratorActive();

  assert.equal(existsSync(h!.ticketBase), false, "no ticket base on the host");
  assert.notEqual(h!.inOrchestrator(["test", "-e", "/var/lib/forge-orch/tickets"]).status, 0, "nothing mounted at the ticket base's place");
  const mode = must("the adapter's files", h!.inOrchestrator(["stat", "-c", "%n %a %U", "/var/lib/forge-orch/adapter",
    "/var/lib/forge-orch/adapter/adapter", "/var/lib/forge-orch/adapter/credential"])).stdout.trim().split("\n");
  assert.deepEqual(mode, [
    "/var/lib/forge-orch/adapter 700 forge-orch",
    "/var/lib/forge-orch/adapter/adapter 700 forge-orch",
    "/var/lib/forge-orch/adapter/credential 600 forge-orch",
  ]);
  for (const file of ["/var/lib/forge-orch/adapter/adapter", "/var/lib/forge-orch/adapter/credential"]) {
    const r = await h!.asAiuser(ORCHESTRATOR, ["cat", file]);
    assert.notEqual(r.status, 0, raw(`aiuser reads ${file}`, r));
    assert.ok(!r.stdout.includes("selftest-token"), file);
  }
  // The Pilot's container never holds the connector's credential.
  assert.notEqual(h!.inControl(["test", "-e", "/var/lib/forge-orch/adapter"]).status, 0, "no adapter folder in the control");
  // The Pilot's channel lists the tickets through the adapter, run by forge-orch with its credential.
  const listed = await h!.asAiuser(CONTROL, ["forge-team", "tickets", "--json"]);
  assert.equal(listed.status, 0, raw("forge-team tickets", listed));
  assert.equal(listed.stdout.trim(), "[]");
});
