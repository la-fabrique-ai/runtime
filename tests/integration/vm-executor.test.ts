// Layer 3 for a VM executor (#347, part E): a project whose executor is an
// Incus VM, on a real Incus that can start one, opt-in.
//
//   FORGE_INTEGRATION=1 node --test --test-concurrency=1 tests/integration/vm-executor.test.ts
//
// Like project.test.ts, in a throwaway Incus project (forge-selftest-vm, its
// own proxy slot, copies of agent-base and agent-base-vm). The converge is the
// real `forge team converge`; the API runs in this process (serveApi), its TCP
// listener on the bridge's address, as the forge-api service does. The VM's
// forge-team reaches it over TCP with its own secret. The session is a stub, as
// in project.test.ts. Skipped without agent-base-vm, or on a host that cannot
// start a VM.
import { test, before, after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CONTROL, executorName } from "../../host/src/services/project/project.ts";
import { readSecret } from "../../host/src/container-api/secrets.ts";
import { ENABLED, copyImage, incus, must, raw } from "./lib.ts";
import { REPO, git, projectHarness, type ProjectHarness } from "./project-lib.ts";

const PROJECT = "forge-selftest-vm";
// Le créneau de channel et rpc : les suites passent l'une après l'autre.
const SLOT = "6";
const EX1 = executorName(1);

const h: ProjectHarness | null = ENABLED ? projectHarness(PROJECT, SLOT, 1) : null;
const asAiuser = (argv: string[], input = "") => h!.asAiuser(EX1, argv, input);
const gitIn = (args: string[]) => asAiuser(["git", "-C", `/workspace/${REPO}`, ...args]);

// Une requête d'une ligne sur la socket du contrôle, comme l'orchestrateur.
const CALL = `const net = require("net"); let i = "";
process.stdin.on("data", (c) => (i += c)).on("end", () => {
  const s = net.connect("/var/lib/forge/api.sock"); let o = ""; s.setEncoding("utf8");
  s.on("connect", () => s.write(i.trim() + "\\n"));
  s.on("data", (c) => (o += c));
  s.on("error", (e) => { process.stderr.write(String(e.code || e.message)); process.exit(2); });
  s.on("close", () => process.stdout.write(o));
});`;
type Reply = { ok: boolean; error?: string; [k: string]: unknown };
async function orch(req: unknown): Promise<Reply> {
  const r = must("a call as forge-orch", await h!.asOrch(["node", "-e", CALL], JSON.stringify(req)));
  return JSON.parse(r.stdout) as Reply;
}

before((t) => {
  if (!ENABLED) return (t as TestContext).skip("set FORGE_INTEGRATION=1 to run against a test Incus");
  h!.before();
});

after(async () => {
  if (h) await h.after();
});

test("a VM executor: created by converge, its forge-team reaches the API over TCP with its own secret, assign and done", { skip: !ENABLED, timeout: 3_600_000 }, async (t: TestContext) => {
  if (incus("agent-forge", ["image", "info", "agent-base-vm"]).status !== 0) return t.skip("no agent-base-vm in project agent-forge (run 'forge image build --vm')");
  if (!h!.prepareImage()) return t.skip("no agent-base in project agent-forge (run 'forge image build')");
  must("copy agent-base-vm", copyImage("agent-forge", PROJECT, "agent-base-vm"));
  const cfg = h!.seed({ executors: { kind: "vm", memory: "2GiB", packages: ["jq"] } });

  const started = Date.now();
  const converged = h!.forge(["team", "converge"]);
  if (converged.status !== 0 && /qemu driver|\/dev\/kvm/.test(converged.stderr)) return t.skip(`this host cannot start a VM: ${converged.stderr.trim()}`);
  must("team converge", converged);
  t.diagnostic(`converge with a new VM executor: ${Math.round((Date.now() - started) / 1000)} s`);
  assert.match(converged.stdout, new RegExp(`^${EX1}\\s+executor\\s+Running\\s+free`, "m"), raw("converge", converged));

  // Une VM, sans socket de l'API : le fichier de l'écoute TCP, son secret à elle.
  const listed = JSON.parse(must("incus list", incus(PROJECT, ["list", "-f", "json"])).stdout) as { name: string; type: string; devices: Record<string, unknown> }[];
  const vm = listed.find((i) => i.name === EX1)!;
  assert.equal(vm.type, "virtual-machine");
  assert.equal(vm.devices["forge-api"], undefined);
  const config = JSON.parse(must("read api.json", await asAiuser(["cat", "/var/lib/forge/api.json"])).stdout) as { secret: string };
  assert.equal(config.secret, readSecret(EX1));
  // Les paquets du projet sont là.
  must("jq in the VM", await asAiuser(["jq", "--version"]));
  // Un miroir partagé en lecture seule (règle 1) : root, dans la VM, le remonte
  // en écriture et le monte de nouveau (virtiofs et 9p, chaque partage que la VM
  // voit) ; ni root ni aiuser (l'utilisateur forge de l'hôte, par le raw.idmap)
  // n'y crée un fichier ni ne change sa config. Côté hôte, rien ne bouge.
  const asRoot = (script: string) => incus(PROJECT, ["exec", EX1, "--", "sh", "-c", script]);
  const snapshot = (dir: string) => ({
    names: (readdirSync(dir, { recursive: true }) as string[]).sort().join("\n"),
    config: readFileSync(join(dir, "config"), "utf8"),
  });
  for (const [mount, onHost] of [[`/forge/origins/${REPO}.git`, h!.origin], [`/forge/teams/${REPO}.git`, h!.teamMirror]] as const) {
    const before = snapshot(onHost);
    const write = (dir: string) => `touch ${dir}/forge-probe || echo '[x]' >> ${dir}/config`;
    assert.notEqual(asRoot(`touch ${mount}/forge-probe`).status, 0, `root writes into ${mount}`);
    must(`remount ${mount} read-write`, asRoot(`mount -o remount,rw ${mount}`));
    const opts = must("read the mount", asRoot(`awk -v m=${mount} '$2 == m { print $4 }' /proc/mounts`)).stdout.trim();
    assert.match(opts, /^rw/, `the remount did not take: ${opts}`);
    for (const [who, r] of [["root", asRoot(write(mount))], ["aiuser", await asAiuser(["sh", "-c", write(mount)])]] as const) {
      t.diagnostic(`${mount} remounted rw, as ${who}: ${r.stderr.trim()}`);
      assert.notEqual(r.status, 0, raw(`${who} writes into ${mount} after a remount`, r));
      // aiuser est le propriétaire du miroir sur l'hôte : son refus est celui de readonly=true.
      if (who === "aiuser") assert.match(r.stderr, /Read-only/, raw("aiuser's refusal", r));
    }
    // Les partages de la VM montés de nouveau, sans ro : son tag virtiofs, et
    // chaque tag 9p. Une écriture réussie s'écrit WROTE.
    const remounted = asRoot(`tag=$(awk -v m=${mount} '$2 == m { print $1 }' /proc/mounts)
      n=0; for spec in "virtiofs $tag" $(for f in /sys/bus/virtio/drivers/9pnet_virtio/*/mount_tag; do [ -e "$f" ] && echo "9p:$(tr -d '\\0' < "$f")"; done); do
        n=$((n + 1)); d=/mnt/forge-probe-$n; mkdir -p $d
        case $spec in 9p:*) mount -t 9p -o trans=virtio,version=9p2000.L "\${spec#9p:}" $d ;; *) mount -t virtiofs "$tag" $d ;; esac || { echo "no mount: $spec"; continue; }
        echo "mounted: $spec"; if [ -e $d/HEAD ] && (${write("$d")}); then echo "WROTE $spec"; fi; umount $d
      done`);
    t.diagnostic(`${mount}, its shares mounted again: ${remounted.stdout.trim().replace(/\n/g, "; ")}`);
    assert.match(remounted.stdout, /^mounted: virtiofs /m, raw(`the virtiofs share of ${mount} mounted again`, remounted));
    assert.doesNotMatch(remounted.stdout, /WROTE/, raw(`a share of ${mount} mounted again is writable`, remounted));
    assert.deepEqual(snapshot(onHost), before, `${onHost} changed`);
    must(`remount ${mount} read-only`, asRoot(`mount -o remount,ro ${mount}`));
  }
  // La table de status dit le genre.
  assert.match(must("team status", h!.forge(["team", "status"])).stdout, new RegExp(`^${EX1}\\s+executor \\(vm\\)\\s+Running`, "m"));

  // L'orchestrateur s'arrête : la suite joue son rôle sur la socket du contrôle.
  must("stop the orchestrator", h!.inOrchestrator(["systemctl", "stop", "forge-orchestrator"]));
  h!.stubAgent(EX1, "#!/bin/sh\nprintf '\\033]7501;state=idle:app=stub\\033\\\\'\nexec sleep infinity\n");
  await h!.serve(cfg);

  // forge-team dans la VM, par TCP. Un faux secret : refusé, sortie 1.
  let fromVm = must("forge-team status in the VM", await asAiuser(["forge-team", "status"]));
  assert.match(fromVm.stdout, /^mission: none$/m);
  must("a wrong api.json", await asAiuser(["sh", "-c", `printf '{"host":"10.77.0.1","port":7070,"secret":"${"0".repeat(64)}"}' > /tmp/bad.json`]));
  const wrong = await asAiuser(["env", "FORGE_API_CONFIG=/tmp/bad.json", "forge-team", "status"]);
  assert.notEqual(wrong.status, 0, raw("a wrong secret", wrong));
  assert.match(wrong.stderr, /unknown caller/);

  // assign depuis le contrôle, un commit dans la VM, done par TCP : la branche
  // arrive au miroir des agents.
  const mission = {
    kind: "dev", ticket: "T-1", subtask: "T-1.1", repository: REPO, branch: "agent/T-1.1", base: "origin/main",
    instruction: "Fais T-1.1.", files: { spec: null, answers: null, split: null }, briefs: [],
  };
  const r = await orch({ op: "assign", to: EX1, mission });
  assert.equal(r.ok, true, JSON.stringify(r));
  fromVm = must("forge-team status after assign", await asAiuser(["forge-team", "status"]));
  assert.match(fromVm.stdout, /T-1\.1/);
  must("commit in the VM", await asAiuser(["sh", "-c", `cd /workspace/${REPO} && echo one > one.txt && git add one.txt && git commit -q -m one`]));
  const head = must("head in the VM", await gitIn(["rev-parse", "HEAD"])).stdout.trim();
  must("forge-team done in the VM", await asAiuser(["forge-team", "done"]));
  assert.equal(git(["--git-dir", h!.teamMirror, "rev-parse", "refs/heads/agent/T-1.1"], h!.root), head, "the team mirror lacks the VM's commit");
  assert.equal((await orch({ op: "release", to: EX1 })).ok, true);

  // Une seconde converge, sans changement : la VM n'est pas redémarrée.
  const uptime = must("uptime", await asAiuser(["cat", "/proc/uptime"])).stdout.split(" ")[0];
  must("second team converge", h!.forge(["team", "converge"]));
  const after = must("uptime after", await asAiuser(["cat", "/proc/uptime"])).stdout.split(" ")[0];
  assert.ok(Number(after) > Number(uptime), `the VM restarted: uptime ${uptime} then ${after}`);
  assert.equal(must("the control still runs", incus(PROJECT, ["list", CONTROL, "-c", "s", "-f", "csv"])).stdout.trim(), "RUNNING");
});
