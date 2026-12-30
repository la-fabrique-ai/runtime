// forge install (spec "Sub-project 3: guided install"): installs or updates a
// forge host from the laptop, the Lima VM forge-local or a remote VM
// forge-<name>. Each step is recorded in hosts.json when it succeeds and
// skipped on a re-run, so that a re-run picks up after a failure; a re-run of
// a finished host is an update (playbook, setup and image again).
import {
  chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, rmSync,
  statSync, symlinkSync, writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { isAgentKind, ROLES, type AgentKind } from "../../../../shared/src/config/agent.ts";
import type { AgentsRead } from "../../../../shared/src/workstation-api/results.ts";
import { request } from "../../services/host/answered.ts";
import { forgeHome, herdrAppDir, herdrAppModsDir, laptopDataDir, limaHome, repoRoot, sshDir } from "../../services/install/paths.ts";
import {
  ensureClaudeToken, ensureCodexAuth, ensureGitIdentity, ensureImage, ensureOpencodeAuth, runSetup,
} from "../../services/install/host-steps.ts";
import { loadAgentChoice } from "../../services/config/agent-choice.ts";
import { renderInventory, writeInventoryOnce } from "../../services/install/inventory.ts";
import { chooseKey, githubAgent, keyLabel, listAgentKeys } from "../../services/install/keys.ts";
import {
  ensureLimaVm, forgetHostKeys, HOST_KEY_ALIAS, LIMA_DEFAULT_PORT, LIMA_NAME, limaInstance, type LimaInstance,
  type LimaOptions,
} from "../../services/install/lima.ts";
import { anchorForgeBar } from "../../services/herdr/bar.ts";
import { checkPrerequisites } from "../../services/install/prereqs.ts";
import { adminExec, HostUnreachable } from "../../services/host/remote.ts";
import { ansibleSshEnv, closeAdminConnections, ensureAdminConnection, keyOnCard } from "../../services/host/admin-connection.ts";
import { ensureConnection } from "../../services/host/connection.ts";
import { CONTROL, EXECUTOR_MIN, gib, HOST_RESERVE, sizeLines } from "../../services/install/sizing.ts";
import {
  addInclude, forgeSshConfigDefines, forgeSshConfigPath, hostDefinedElsewhere, INCLUDE_LINE, includeState,
  overriddenSettings, removeOldForgeSshConfig, rewriteForgeSshConfig, writeKeepingMode,
} from "../../services/install/ssh-config.ts";
import {
  forgeKeyPath, forgetHost, hostDir, inventoryPath, knownHostsPath, loadDeclined, loadHosts, PERSIST,
  saveDeclined, saveHost, selectHost, validHostName, type InstallStep, type LaptopHost, type Question,
} from "../../services/host/state.ts";
import { hasProject } from "../team/up.ts";
import { takeHostLock, type HostLock } from "../../services/host/update-lock.ts";
import { stepsWriter, type StepsWriter } from "../../services/host/steps-writer.ts";
import { clearRedo } from "../../services/host/last-update.ts";
import { printNextSteps, type NextAction } from "../../ui/next-steps.ts";
import { ensureHostCertificate, takesCertificate, trustAuthority, writeCertificateVars } from "../../services/install/host-cert.ts";
import { certifyingKey } from "../../services/install/host-key.ts";

// `lima` lets the tests skip ensureLimaVm's waits.
export type InstallOptions = {
  remote?: string; host?: string; checkout?: string; lima?: LimaOptions; sshPersist?: string;
  now?: () => Date; askAgain?: boolean;
  // Install over a host that is already a forge (T-40.2), after a yes.
  reinstall?: boolean;
  // Où la commande annonce ses étapes à un programme (shared/src/steps/steps-file.ts) ; absent : rien n'est écrit.
  stepsFile?: string;
};

type Outcome = "done" | "already there" | "declined";
type Target = { kind: LaptopHost["kind"]; listed?: LaptopHost; address: string };

export const INSTALL_STEPS: InstallStep[] = ["vm", "inventory", "playbook", "ssh", "identity", "claude", "setup", "image"];
// What a re-run of a finished host runs again: re-running is updating.
const UPDATE: InstallStep[] = ["playbook", "setup", "image"];
const LABELS: Record<InstallStep, string> = {
  vm: "VM", inventory: "inventory", playbook: "playbook", ssh: "SSH configuration", identity: "git identity",
  claude: "Claude token", setup: "forge setup", image: "agent-base image",
};
const USER_NAME = /^[a-z_][a-z0-9_-]*$/;
// A host name or an IP address: never an ssh option, never user@host.
const ADDRESS = /^[A-Za-z0-9][A-Za-z0-9.:-]*$/;
// A remote's VM step is its first connection (it has no VM to create). The
// credential step keeps its id "claude" in the done list (resume
// compatibility); its label names the chosen agent (spec
// 2026-12-14-opencode-first-init-design). The image step names the images
// the host builds: the VM image too on a host that starts VM executors.
const label = (step: InstallStep, kind: LaptopHost["kind"], agent: string, vmImage = false): string =>
  step === "vm" && kind === "remote" ? "first SSH connection"
    : step === "claude" ? `credential: ${agent}`
    : step === "image" && vmImage ? "agent-base and agent-base-vm images" : LABELS[step];

// The command that resumes a host's install.
export const resumeCommand = (host: LaptopHost): string =>
  host.kind === "remote" ? `forge install --host ${host.name}` : "forge install";

// The agent a host already runs, read on the host (agents.read): every role
// must name the same one, else null (a mixed host falls back to the laptop's
// choice). A host that does not answer — not installed yet — is null too.
async function hostAgentKind(ctx: Context, host: LaptopHost): Promise<AgentKind | null> {
  try {
    const read = (await request(ctx, host, "agents.read", {})) as unknown as AgentsRead;
    const agents = ROLES.map((r) => read.settings?.roles?.[r]?.agent);
    const first = agents[0];
    return first !== undefined && isAgentKind(first) && agents.every((a) => a === first) ? first : null;
  } catch {
    return null;
  }
}

export async function cmdInstall(ctx: Context, opts: InstallOptions = {}): Promise<number> {
  // The admin's connection forge opens (once, before the playbook) is closed when the install ends, however it ends.
  const steps = stepsWriter(opts.stepsFile, "install");
  const held: { lock?: HostLock } = {};
  try {
    const code = await install(ctx, opts, steps, held);
    steps.finish(code === 0);
    return code;
  } catch (e) {
    steps.finish(false);
    throw e;
  } finally {
    await held.lock?.release();
    await closeAdminConnections(ctx);
  }
}

async function install(ctx: Context, opts: InstallOptions, steps: StepsWriter, held: { lock?: HostLock }): Promise<number> {
  const checkout = opts.checkout ?? repoRoot();
  if (opts.sshPersist !== undefined && !PERSIST.test(opts.sshPersist)) {
    throw new ForgeError(`--ssh-persist takes a number and s, m, h, d or w (30m, 8h, 2d), not ${opts.sshPersist}`);
  }
  // 1-3. Which host, the laptop's tools, the key GitHub accepts.
  const target = await whichHost(ctx, opts);
  // Before any question or change: a host that is already a forge is attached, not installed again.
  if (target.listed?.attached) {
    throw new ForgeError(`${target.listed.name} was attached to this machine, not installed from it: the machine that installed it updates it. ` +
      `forge detach ${target.listed.name} takes it off this machine.`);
  }
  if (target.kind === "remote" && target.listed === undefined) await refuseExistingForge(ctx, target.address, opts.reinstall === true);
  await checkPrerequisites(ctx, target.kind);
  // A remote only: a Lima host's VM step simply runs again.
  if (target.kind === "remote" && target.listed && !target.listed.done.includes("vm")) {
    await retryOrForget(ctx, target.listed);
  }
  const { key, agent } = await forgeKey(ctx, target.listed);
  // A key on a card asks for a touch at each signature: said before anything starts.
  if (keyOnCard(key)) {
    ctx.out(`The key ${keyLabel(key)} is on a card: forge asks for a PIN or a touch when it opens each connection (the admin's, then the host's), and reuses them.`);
  }
  // 4-5. A new host is saved, with its key, before anything is created.
  let host: LaptopHost;
  let vm: LimaInstance | null = null;
  if (target.kind === "lima") ({ host, vm } = await limaHost(ctx, target.listed, key, agent));
  else host = target.listed ?? (await newRemoteHost(ctx, target.address, key, agent));

  // Before the first gesture on a host already listed (the same lock as forge update: one run at a time, from any machine);
  // a host that does not announce `host.update-lock`, or that is not reachable yet, has none.
  if (target.listed !== undefined) held.lock = await takeHostLock(ctx, host, "install");

  // The agent this host already runs (agents.read on the host): forge install
  // --host asks for that agent's credential, not the laptop's last choice. The
  // laptop's agent.json stays a proposal for forge init only.
  const agentKind = (await hostAgentKind(ctx, host)) ?? loadAgentChoice();

  // The shared SSH connection's duration, kept on the host record: the ssh
  // step below writes it into forge's SSH file.
  if (opts.sshPersist !== undefined && host.sshPersist !== opts.sshPersist) {
    host.sshPersist = opts.sshPersist;
    saveHost(host);
  }

  const finished = INSTALL_STEPS.every((s) => host.done.includes(s));
  const resume = resumeCommand(host);
  // A remote's first connection tests its answers: the next run offers to change them.
  const next = (s: InstallStep): string => s === "vm" && host.kind === "remote"
    ? `the next ${resume} offers to try again or to change these answers.`
    : `run ${resume} to resume there.`;
  const outcomes: [InstallStep, Outcome][] = [];
  // Skipped when recorded (unless `always`), recorded when it succeeds. A
  // failure names the step and the command that resumes there.
  const step = async (s: InstallStep, run: () => Promise<Outcome>, always = false): Promise<void> => {
    if (!always && host.done.includes(s)) { outcomes.push([s, "already there"]); return; }
    let outcome: Outcome;
    steps.begin(s);
    try {
      outcome = await run();
    } catch (e) {
      steps.fail(s);
      if (!(e instanceof ForgeError)) throw e;
      const Failure = e instanceof HostUnreachable ? HostUnreachable : ForgeError;
      throw new Failure(`${e.message}\nThe ${label(s, host.kind, agentKind, host.vmSupport === true)} step failed: ${next(s)}`);
    }
    steps.end(s);
    host.done = INSTALL_STEPS.filter((x) => x === s || host.done.includes(x));
    saveHost(host);
    outcomes.push([s, outcome]);
  };

  // 5-6. The machine: the Lima VM (started again when it is stopped, after a
  // reboot), or the remote's first connection.
  const machine = (): Promise<Outcome> => (host.kind === "lima" ? limaVm(ctx, host, checkout, opts.lima)
    : firstConnection(ctx, host, host.address));
  await step("vm", machine, vm !== null && vm.status !== "Running");
  // 7. Every run, so that a deleted inventory comes back; an existing one is
  // kept, with the developer's edits.
  await step("inventory", async () => {
    const text = renderInventory(host, {
      forgeKey: key, adminKeyFile: host.adminKey, knownHosts: knownHostsPath(), vmSupport: host.vmSupport === true,
    });
    return writeInventoryOnce(inventoryPath(host.name), text) === "written" ? "done" : "already there";
  }, true);
  // 8. On a finished host, on a checkout that moved since the playbook last
  // deployed it (a git pull after a failed step), or on inventories edited
  // since (the fix of a failed step), the update's steps are run and recorded
  // again. A HEAD or an inventory that cannot be read counts as changed.
  const head = await checkoutHead(ctx, checkout);
  const inventories = inventoryFingerprint(host);
  if (finished || (host.done.includes("playbook")
    && (!head || head !== host.deployed || !inventories || inventories !== host.deployedInventory))) {
    host.done = host.done.filter((s) => !UPDATE.includes(s));
    saveHost(host);
  }
  await step("playbook", async () => {
    await playbook(ctx, host, checkout);
    host.playbookAt = (opts.now ?? (() => new Date()))().toISOString();
    if (head) host.deployed = host.playbookDeployed = head; else { delete host.deployed; delete host.playbookDeployed; }
    if (inventories) host.deployedInventory = inventories; else delete host.deployedInventory;
    return "done";
  });
  // 9. Every run: forge's file follows the list of hosts.
  await step("ssh", () => sshConfig(ctx, host), true);
  // The shared connection to the forge user, opened once and without the agent now that the alias exists:
  // the steps below, and every command after them, reuse it.
  await ensureConnection(ctx, host);
  // 10. The host's account and runtime, over the alias.
  await step("identity", async () => ((await ensureGitIdentity(ctx, host)) === "set" ? "done" : "already there"));
  // Every run: a host installed before the credential has this step recorded
  // done with a login and no file. The call probes first, so a host that has
  // its credential is not asked again. Which credential: the agent this host
  // runs (agents.read), else the one chosen by forge init on this machine
  // (default claude).
  await step("claude", async () => {
    const r = agentKind === "opencode" ? await ensureOpencodeAuth(ctx, host)
      : agentKind === "codex" ? await ensureCodexAuth(ctx, host)
      : await ensureClaudeToken(ctx, host);
    return r === "stored" ? "done" : r === "none" ? "declined" : "already there";
  }, true);
  await step("setup", async () => { await runSetup(ctx, host); return "done"; });
  await step("image", async () => ((await ensureImage(ctx, host, checkout)) === "built" ? "done" : "already there"));
  // 11. Not recorded steps: asked while the link, or Herdr App's telemetry
  // setting, are missing, unless the human answered no once (preferences.json;
  // --ask-again forgets those answers).
  if (opts.askAgain) saveDeclined([]);
  const declined = new Set(loadDeclined());
  const decline = (q: Question): void => { declined.add(q); saveDeclined([...declined]); };
  await linkForge(ctx, checkout, declined.has("link"), () => decline("link"));
  const telemetry = await herdrAppTelemetry(ctx, declined.has("telemetry"), () => decline("telemetry"));
  const mod = installForgeMod();
  const bar = await anchorForgeBar(ctx, { declined: declined.has("layout"), decline: () => decline("layout") });

  // 12. What was done, what was already there, what was declined; then what
  // comes next. Nothing is opened (decision 59).
  ctx.out(`${host.name}:`);
  for (const [s, outcome] of outcomes) ctx.out(`  ${label(s, host.kind, agentKind, host.vmSupport === true)}: ${outcome}`);
  ctx.out(`  Herdr App telemetry: ${telemetry}`);
  ctx.out(`  Herdr App forge mod: ${mod}`);
  ctx.out(`  Herdr App forge bar: ${bar}`);
  if (declined.size > 0) {
    const what = QUESTION_LABELS.filter(([q]) => declined.has(q)).map(([, l]) => l).join(", ");
    ctx.out(`  declined: ${what} (forge install --ask-again asks again)`);
  }
  // forge install did what the list of the last forge update asked: that list is empty now (the rest of the file stays).
  clearRedo(host.name);
  printNextSteps(ctx, [await nextAction(ctx, host)]);
  return 0;
}

// A host whose SSH key one of this machine's agent keys has certified is a forge this human installed (T-40.1):
// forge install stops, before any question, and points to forge attach. Asked of OpenSSH on a scratch known_hosts,
// with no key offered, so that nothing is written and nothing on the host runs. --reinstall goes on after a yes.
async function refuseExistingForge(ctx: Context, address: string, reinstall: boolean): Promise<void> {
  const probe = { name: "forge-probe", address, port: 22, user: userInfo().username } as LaptopHost;
  let keys: string[] = [];
  try { keys = await listAgentKeys(ctx, await githubAgent(ctx)); } catch { /* no agent: the install says so later */ }
  const certified = await certifyingKey(ctx, probe, keys);
  if (certified === null) return;
  const how = `${address} is already a forge host: its SSH key is certified by your key ${keyLabel(certified.key)}` +
    `${certified.state === "expired" ? " (the certificate has expired: forge update renews it)" : ""}. ` +
    `forge attach ${address} attaches this machine to it, without installing anything. ` +
    `forge install --remote ${address} --reinstall installs over it.`;
  if (!reinstall) throw new ForgeError(how);
  const yes = await ctx.prompt.confirm(`${address} is already a forge host. Install over it, and run its playbook again?`);
  if (yes === null) throw new ForgeError(`nothing was changed: forge asks before it installs over a forge host, and got no answer.\n${how}`);
  if (!yes) throw new ForgeError(`${address} is left as it is.`);
}

const QUESTION_LABELS: [Question, string][] = [
  ["link", "the ~/.local/bin/forge link"], ["telemetry", "turning Herdr App's telemetry off"],
  ["layout", "the layout that shows the forge bar"],
];

// What comes after an install: the team, once the host has a project.
async function nextAction(ctx: Context, host: LaptopHost): Promise<NextAction> {
  return (await hasProject(ctx, host))
    ? { todo: "start the team", command: `forge team up --host ${host.name}`, why: ["the host has a project that no team runs yet"], canWait: true }
    : { todo: "describe the project", command: `forge project --host ${host.name}`, why: ["the host has no project yet"], canWait: true };
}

// No option: forge-local when it is listed or nothing is (a first install),
// else a question: never a VM nobody asked for. --host: an installed host, of
// any kind. --remote: the installed remote with that address, or a new one.
async function whichHost(ctx: Context, opts: InstallOptions): Promise<Target> {
  if (opts.remote !== undefined && opts.host !== undefined) {
    throw new ForgeError("--remote and --host do not go together: --remote <address> for a new host, --host <name> for an installed one");
  }
  if (opts.host !== undefined) {
    const listed = await selectHost(ctx, opts.host);
    return { kind: listed.kind, listed, address: listed.address };
  }
  const hosts = loadHosts();
  if (opts.remote !== undefined) {
    if (!ADDRESS.test(opts.remote)) throw new ForgeError(`--remote takes a host name or an IP address, not ${opts.remote}`);
    return { kind: "remote", listed: hosts.find((h) => h.kind === "remote" && h.address === opts.remote), address: opts.remote };
  }
  const local = hosts.find((h) => h.name === LIMA_NAME);
  if (local || hosts.length === 0) return { kind: "lima", listed: local, address: "127.0.0.1" };
  const i = await ctx.prompt.pick("Install or update which host?", [...hosts.map((h) => h.name), `a new local VM (${LIMA_NAME})`]);
  if (i === null) {
    throw new ForgeError("no host chosen: pass --host <name> for an installed host, or --remote <address> for a new remote one");
  }
  return i <= hosts.length ? { kind: hosts[i - 1].kind, listed: hosts[i - 1], address: hosts[i - 1].address } : { kind: "lima", address: "127.0.0.1" };
}

// A fingerprint of the inventory the playbook runs with: "" when it cannot be read (a missing file).
function inventoryFingerprint(host: LaptopHost): string {
  try {
    return createHash("sha256").update(readFileSync(inventoryPath(host.name))).update("\0").digest("hex");
  } catch { return ""; }
}

// The commit the playbook deploys; "" when the checkout cannot tell (not a git checkout).
export async function checkoutHead(ctx: Context, checkout: string): Promise<string> {
  const r = await ctx.exec(["git", "-C", checkout, "rev-parse", "HEAD"]);
  return r.code === 0 ? r.stdout.trim() : "";
}

// The key GitHub accepts, which is also the forge user's only key on the host.
// A re-run reads it back from the host's directory and asks nothing.
async function forgeKey(ctx: Context, listed?: LaptopHost): Promise<{ key: string; agent?: string }> {
  if (listed) {
    let saved = "";
    try { saved = readFileSync(forgeKeyPath(listed.name), "utf8").trim(); } catch { /* chosen again below */ }
    if (saved) return { key: saved, agent: listed.identityAgent };
  }
  const agent = listed ? listed.identityAgent : await githubAgent(ctx);
  const key = await chooseKey(ctx, await listAgentKeys(ctx, agent));
  if (listed) writeKey(listed.name, key);
  return { key, agent };
}

// A public key: 0644, in the host's 0700 directory.
function writeKey(name: string, key: string): void {
  mkdirSync(hostDir(name), { recursive: true, mode: 0o700 });
  writeFileSync(forgeKeyPath(name), `${key}\n`, { mode: 0o644 });
  chmodSync(forgeKeyPath(name), 0o644); // the umask may have narrowed the mode above
}

function saveNewHost(host: LaptopHost, key: string): void {
  saveHost(host);
  writeKey(host.name, key);
}

// Only the forge-local forge created. A listed VM deleted by hand is, on
// request, forgotten and installed again.
async function limaHost(
  ctx: Context, listed: LaptopHost | undefined, key: string, agent: string | undefined,
): Promise<{ host: LaptopHost; vm: LimaInstance | null }> {
  const vm = await limaInstance(ctx, LIMA_NAME);
  if (!listed && vm) {
    throw new ForgeError(
      `a Lima VM named ${LIMA_NAME} exists, but forge install did not create it. Retrieve its work first ` +
      `(its workspaces live inside it), then remove it with limactl delete ${LIMA_NAME} and run forge install again.`,
    );
  }
  // A VM that was never created (its creation failed) is simply created.
  if (listed && !vm && listed.done.includes("vm")) {
    const i = await ctx.prompt.pick(`${LIMA_NAME}'s Lima VM is gone`, ["forget it and install a new one", "stop"]);
    if (i !== 1) throw new ForgeError(`${LIMA_NAME} stays listed: run forge install again to forget it and start over`);
    await forgetLimaHost(ctx, listed);
    listed = undefined;
  }
  if (listed) return { host: listed, vm };
  await refuseHandDefined(ctx, LIMA_NAME);
  // Port and admin are placeholders until ensureLimaVm reads them back.
  const host: LaptopHost = {
    name: LIMA_NAME, kind: "lima", address: "127.0.0.1", port: LIMA_DEFAULT_PORT, user: "forge", admin: "",
    adminKey: join(limaHome(), "_config", "user"), exposure: "local", ...(agent ? { identityAgent: agent } : {}),
    done: [],
  };
  saveNewHost(host, key);
  return { host, vm };
}

// Its host keys (the new VM has new ones, which accept-new would refuse under
// the old names), then its directory and entry: a failure halfway leaves it
// listed, and the next run offers to forget it again.
async function forgetLimaHost(ctx: Context, host: LaptopHost): Promise<void> {
  await forgetHostKeys(ctx, [host.name, HOST_KEY_ALIAS, `[${host.address}]:${host.port}`]);
  forgetEntry(host.name);
}

// A remote whose first connection never succeeded: nothing exists on it yet,
// and its answers (admin account, key) may be what failed. Forgetting them
// removes its entry and its directory (its key), nothing else.
async function retryOrForget(ctx: Context, host: LaptopHost): Promise<void> {
  const i = await ctx.prompt.pick(`${host.name}: the first connection never succeeded`, [
    `try again with the saved answers (admin ${host.admin}, key ${host.adminKey})`, "forget these answers",
  ]);
  if (i !== 2) return;
  forgetEntry(host.name);
  throw new ForgeError(`${host.name}'s answers are forgotten: run forge install --remote ${host.address} to answer again`);
}

// Its directory (inventory and key), its entry, and its block in forge's SSH
// file when that file exists.
function forgetEntry(name: string): void {
  rmSync(hostDir(name), { recursive: true, force: true });
  forgetHost(name);
  if (existsSync(forgeSshConfigPath())) writeSshFile();
}

const writeSshFile = rewriteForgeSshConfig;

// forge never touches a host it did not create: a Host block someone else
// wrote for this name stops the run (unless forge's own file has it, R7).
async function refuseHandDefined(ctx: Context, name: string): Promise<void> {
  if (!forgeSshConfigDefines(name) && (await hostDefinedElsewhere(ctx, name))) {
    throw new ForgeError(
      `Host ${name} is already defined in your SSH configuration (~/.ssh/config or a file it includes), not by forge: remove that entry`,
    );
  }
}

// Executors that are VMs (#347) need QEMU on the host: off unless asked, and no
// answer (no terminal) is a no. Asked of a new remote host, never of the
// local Lima VM: VM executors are for a machine dedicated to that work. An
// installed host's inventory is kept as it is: incus_vm_support goes there by hand.
async function askVmSupport(ctx: Context): Promise<boolean> {
  const answer = await ctx.prompt.pick(
    "Can this host start VMs for executors? It installs QEMU (the full incus package); for a machine whose agents run Incus, Lima or the playbook's tests",
    ["no", "yes"]);
  return answer === 2;
}

// A new host's name, forge-<name>: free, and no Host block of the developer's.
export async function askHostName(ctx: Context): Promise<string> {
  const answer = (await ctx.prompt.ask("Host name: forge-<name>"))?.trim();
  if (!answer) throw new ForgeError("a remote host needs a name: forge-<name>, as forge-acme");
  const name = answer.startsWith("forge-") ? answer : `forge-${answer}`;
  if (!validHostName(name)) {
    throw new ForgeError(`${name} is not a valid host name: forge- then lowercase letters, digits and dashes, as forge-acme`);
  }
  if (name === LIMA_NAME) throw new ForgeError(`${LIMA_NAME} is the local VM's name: choose another one`);
  if (loadHosts().some((h) => h.name === name)) {
    throw new ForgeError(`${name} is already installed: forge install --host ${name} updates it`);
  }
  await refuseHandDefined(ctx, name);
  return name;
}

async function askForgeUser(ctx: Context, admin: string): Promise<string> {
  const login = userInfo().username;
  const user = (await ctx.prompt.ask(`Forge user name (default ${login})`))?.trim() || login;
  if (!USER_NAME.test(user)) throw new ForgeError(`${user} is not a valid user name: lowercase letters, digits, _ and -`);
  if (user === admin) throw new ForgeError(`the forge user must differ from the admin account (${admin})`);
  return user;
}

// What a remote host needs and forge cannot guess, asked once.
async function newRemoteHost(ctx: Context, address: string, key: string, agent: string | undefined): Promise<LaptopHost> {
  const name = await askHostName(ctx);
  const admin = (await ctx.prompt.ask("Admin account (default ubuntu)"))?.trim() || "ubuntu";
  if (!USER_NAME.test(admin)) throw new ForgeError(`${admin} is not a valid account name`);
  const exposure = await ctx.prompt.pick("Exposure", ["public: a machine with a public address", "lan: a machine on your network"]);
  if (exposure === null) throw new ForgeError("no exposure chosen: public or lan");
  const user = await askForgeUser(ctx, admin);
  const vmSupport = await askVmSupport(ctx);
  const host: LaptopHost = {
    name, kind: "remote", address, port: 22, user, admin, adminKey: await adminKey(ctx, name, key),
    exposure: exposure === 1 ? "public" : "lan", ...(agent ? { identityAgent: agent } : {}), ...(vmSupport ? { vmSupport } : {}), done: [],
  };
  saveNewHost(host, key);
  return host;
}

// The GitHub key (its public half, which IdentityFile names while the private
// half stays in the agent), or a private key file the provider generated.
async function adminKey(ctx: Context, name: string, key: string): Promise<string> {
  const i = await ctx.prompt.pick("Key the admin account accepts", [keyLabel(key), "a private key file"]);
  if (i !== 2) return forgeKeyPath(name);
  const answer = (await ctx.prompt.ask("Private key file"))?.trim();
  if (!answer) throw new ForgeError("no private key file given");
  const path = resolve(answer.startsWith("~/") ? join(forgeHome(), answer.slice(2)) : answer);
  if (!existsSync(path) || !statSync(path).isFile()) throw new ForgeError(`${path}: no such key file`);
  return path;
}

async function limaVm(ctx: Context, host: LaptopHost, checkout: string, lima?: LimaOptions): Promise<Outcome> {
  const vm = await ensureLimaVm(ctx, join(checkout, "host", "ansible", "lima", "forge.yaml"), lima);
  // Lima names its admin after the laptop login, which may be forge.
  if (vm.admin === host.user) {
    throw new ForgeError(`${LIMA_NAME}'s admin account is ${vm.admin}, the name of the forge user it would create: the two must differ`);
  }
  Object.assign(host, { port: vm.port, admin: vm.admin, adminKey: vm.adminKey });
  return "done";
}

// In the terminal, so that OpenSSH asks about the new machine's key once, in
// the open; exactly one key is offered (sshd allows two attempts, fail2ban bans).
async function firstConnection(ctx: Context, host: LaptopHost, address: string): Promise<Outcome> {
  mkdirSync(dirname(knownHostsPath()), { recursive: true, mode: 0o700 });
  // The admin connection the playbook and the later admin calls reuse: opened here, where the host's key is asked about.
  await ensureAdminConnection(ctx, host, address);
  await requireRoom(ctx, host, address);
  return "done";
}

// Un hôte qui ne tient pas le contrôle et un exécuteur au minimum est dit dès
// sa première connexion, avant le playbook (spec first-install, §6.3, étape 3).
// Une mémoire illisible ne bloque rien : le projet la relira. Un hôte distant
// seulement : un hôte Lima a la taille de sa VM.
async function requireRoom(ctx: Context, host: LaptopHost, address: string): Promise<void> {
  if (host.kind !== "remote") return;
  const mem = await adminExec(ctx, host, address, ["cat", "/proc/meminfo"]);
  const kb = /^MemTotal:\s+(\d+) kB/m.exec(mem.stdout)?.[1];
  if (mem.code !== 0 || kb === undefined) return;
  const cpus = Number((await adminExec(ctx, host, address, ["nproc"])).stdout.trim()) || 1;
  const memoryBytes = Number(kb) * 1024;
  if (sizeLines({ memoryBytes, cpus, local: false }, HOST_RESERVE).length > 0) return;
  throw new ForgeError(
    `${host.name} has ${gib(memoryBytes)} of memory: too small for the control container (${gib(CONTROL)}) and one executor of ` +
    `${gib(EXECUTOR_MIN)}, with ${gib(HOST_RESERVE)} kept for the host. Use a machine with more memory.`);
}

// From the checkout, whose HEAD the playbook deploys (its directory too: an
// ansible.cfg wherever forge was run from is never read); the collections
// live in forge's data directory. The playbook is site.yml.
// With `tags` (forge update), only its tagged tasks run: they deploy forge.
// --skip-tags always: devsec's roles tag tasks `always`, which --tags alone runs.
export async function playbook(
  ctx: Context, host: LaptopHost, checkout: string, popts: { tags?: string[]; now?: Date } = {},
): Promise<void> {
  // The host's certificate (T-40.1), signed here, through the agent, over the key ssh pinned; Ansible only
  // installs the public result. A signing that did not happen leaves the host as it was.
  let certified = false;
  const certificate = async (): Promise<string[]> => {
    if (!takesCertificate(host)) return [];
    const c = await ensureHostCertificate(ctx, host, popts.now ?? new Date());
    if (c.status === "skipped") {
      ctx.err(`${host.name}: no SSH certificate for its host key (${c.reason}): it keeps its pinned key. forge update tries again.`);
      return [];
    }
    certified = true;
    return ["-e", `@${writeCertificateVars(host.name, c.certificate)}`];
  };
  const collections = join(laptopDataDir(), "collections");
  const opts = { env: { ANSIBLE_COLLECTIONS_PATH: collections, ANSIBLE_PIPELINING: "True" }, cwd: checkout };
  const requirements = join(checkout, "host", "ansible", "requirements.yml");
  const galaxy = await ctx.attach(["ansible-galaxy", "collection", "install", "-r", requirements, "-p", collections], opts);
  if (galaxy !== 0) throw new ForgeError(`ansible-galaxy collection install failed (exit code ${galaxy})`);
  // The admin's connection to the machine the playbook is for, opened once in front of a message, and the
  // playbook reuses it (the environment tells Ansible where it is; the inventory does not).
  const run = async (inventory: string, file: string, address: string, ...extra: string[]): Promise<void> => {
    await ensureAdminConnection(ctx, host, address);
    const play = await ctx.attach(["ansible-playbook", "-i", inventory, join(checkout, "host", "ansible", file), ...extra],
      { ...opts, env: { ...opts.env, ...ansibleSshEnv(host, address) } });
    // 4: a host did not answer.
    if (play === 4) throw new HostUnreachable(`${host.name} does not answer: ansible-playbook ${file} could not reach it (exit code 4)`);
    if (play !== 0) throw new ForgeError(`ansible-playbook ${file} failed (exit code ${play})`);
  };
  // The authority is trusted for this host once the host offers the certificate, not before.
  const trust = (): void => { if (certified) trustAuthority(host); };
  if (popts.tags) {
    await run(inventoryPath(host.name), "site.yml", host.address, "--tags", popts.tags.join(","), "--skip-tags", "always", ...(await certificate()));
    return trust();
  }
  await run(inventoryPath(host.name), "site.yml", host.address, ...(await certificate()));
  trust();
}

// forge's own file is rewritten freely. ~/.ssh/config is left alone when an
// Include of the developer's already reads that file for every host and
// `ssh -G` shows forge's values in effect; otherwise it gains the one Include,
// at its top, after a confirmation. The old config.d/agent-forge goes only
// once ssh is known to read the new file: until then it keeps the alias
// working.
export async function sshConfig(ctx: Context, host: LaptopHost): Promise<Outcome> {
  // Checked again: a block may have been written by hand since the install began.
  await refuseHandDefined(ctx, host.name);
  writeSshFile();
  const path = join(sshDir(), "config");
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (includeState(text) === "covered") {
    const overridden = await overriddenSettings(ctx, host, { knownHosts: knownHostsPath(), keyPath: forgeKeyPath });
    if (overridden.length === 0) {
      removeOldForgeSshConfig();
      return host.done.includes("ssh") ? "already there" : "done";
    }
    // Settings read before forge's file win over its block (ssh keeps the
    // first value): with the Include at the top, forge's values come first.
    for (const line of overridden) ctx.out(line);
    ctx.out(`With ${INCLUDE_LINE} at the top of ~/.ssh/config, ssh reads forge's file first and forge's values win.`);
    await addIncludeOrStop(ctx, path, text,
      `the alias ${host.name} would not work as installed: settings of your SSH configuration win over forge's (above). ` +
      `Add ${INCLUDE_LINE} at the top of ~/.ssh/config, or answer yes on the next forge install`);
  } else {
    await addIncludeOrStop(ctx, path, text,
      `without ${INCLUDE_LINE} at the top of ~/.ssh/config (or an Include of yours that reads it for every host), ` +
      `ssh never reads forge's file: the alias ${host.name} cannot work`);
  }
  removeOldForgeSshConfig();
  return "done";
}

// The one Include, at the top of ~/.ssh/config, after a confirmation; a
// refusal stops the run with `refusal`.
async function addIncludeOrStop(ctx: Context, path: string, text: string, refusal: string): Promise<void> {
  const yes = await ctx.prompt.pick(`Add \`${INCLUDE_LINE}\` at the top of ~/.ssh/config?`, ["yes", "no"]);
  if (yes !== 1) throw new ForgeError(refusal);
  writeKeepingMode(path, addInclude(text));
}


// Herdr App sends anonymous usage data unless its settings file says
// `"telemetry": false`: ~/.config/herdr-app/settings.json, the key and the path
// as the app's own guide gives them (defaults/AGENTS.md of herdrdev/herdr-app, read
// on 2026-11-12; the guide states no version). A file outside forge's directories:
// written after a confirmation, the other settings of the file kept, and a file
// forge cannot read as a JSON object left alone. Declining is not an error. Not a
// recorded step: asked on each run until it is there.
async function herdrAppTelemetry(ctx: Context, declined: boolean, decline: () => void): Promise<string> {
  const file = herdrAppSettingsPath();
  let settings: Record<string, unknown> = {};
  if (existsSync(file)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not a JSON object");
      settings = parsed as Record<string, unknown>;
    } catch (e) {
      ctx.out(`${file}: ${(e as Error).message}; Herdr App's telemetry left as it is`);
      return "left as it is";
    }
    if (settings.telemetry === false) return "already off";
  }
  if (declined) return "declined";
  const answer = await ctx.prompt.pick(herdrAppQuestion(), ["yes", "no"]);
  if (answer !== 1) {
    // Without a terminal there is no answer: asked again next time.
    if (answer === 2) decline();
    ctx.out("Herdr App's telemetry stays as it is: it sends anonymous usage data until it is turned off in its Settings.");
    return "declined";
  }
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ ...settings, telemetry: false }, null, 2)}\n`);
  } catch (e) {
    ctx.out(`${file}: ${(e as Error).message}; Herdr App's telemetry left as it is`);
    return "left as it is";
  }
  return "off";
}

// The forge mod (workstation/console/forge-bar): copied on every run into Herdr App's mods
// directory. The mod's directory is forge's own: it is replaced whole, so a file
// an older forge shipped (the inbox) goes with it. Nothing else in the mods
// directory is touched, and keys.json never is: any edit makes that file the
// person's and stops Herdr App's default updates of it.
function installForgeMod(): string {
  const source = join(repoRoot(), "workstation", "console", "forge-bar");
  const target = join(herdrAppModsDir(), "forge");
  try {
    rmSync(target, { recursive: true, force: true });
    mkdirSync(target, { recursive: true });
    cpSync(source, target, { recursive: true, force: true });
  } catch (e) {
    throw new ForgeError(`could not copy the forge mod from ${source} to ${target}: ${(e as Error).message}`);
  }
  return `copied to ${target}`;
}

export const herdrAppSettingsPath = (): string => join(herdrAppDir(), "settings.json");
export const herdrAppQuestion = (): string => `Turn Herdr App's telemetry off in ${herdrAppSettingsPath()}?`;

// ~/.local/bin/forge → the checkout's cli/forge, after a confirmation; any
// other file there is left alone.
async function linkForge(ctx: Context, checkout: string, declined: boolean, decline: () => void): Promise<void> {
  const bin = join(forgeHome(), ".local", "bin");
  const link = join(bin, "forge");
  const target = join(checkout, "cli", "forge");
  let present = true;
  try { lstatSync(link); } catch { present = false; }
  if (!present) {
    if (declined) return;
    const answer = await ctx.prompt.pick(`Link ~/.local/bin/forge to ${target}?`, ["yes", "no"]);
    if (answer === 2) decline();
    if (answer !== 1) return;
    mkdirSync(bin, { recursive: true });
    symlinkSync(target, link);
  } else if (!lstatSync(link).isSymbolicLink() || resolve(bin, readlinkSync(link)) !== target) {
    ctx.out(`~/.local/bin/forge is not a link to ${target}: left as it is`);
    return;
  }
  const onPath = (process.env.PATH ?? "").split(":").some((d) => d !== "" && resolve(d) === bin);
  if (!onPath) {
    ctx.out("~/.local/bin is not on your PATH: add this line to your shell's rc file (~/.zshrc, ~/.bashrc):");
    ctx.out('export PATH="$HOME/.local/bin:$PATH"');
  }
}
