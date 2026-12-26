// forge setup (spec "forge setup"): converges everything forge owns inside
// Incus. Idempotent: run it once per host, and again after changing the
// config. Every mode runs it (a VM provisioned by Ansible, remote or Lima); a
// bare-metal run outside Ansible warns that no VM protects this machine.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { networkInterfaces, type NetworkInterfaceInfo } from "node:os";
import type { Context } from "../../../../shared/src/system/context.ts";
import { loadConfig } from "../../services/config/config.ts";
import { converge, ensureProject, type Outcome } from "../../services/incus/converge.ts";
import { loadAllowlist } from "../../services/egress/allowlist.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import {
  checkHost, checkIpForward, checkStoragePool, detectVirt, exposedHostAddresses,
  requireStrictIncus, runsOnBareMetalOutsideAnsible, type ProcPaths,
} from "../../services/incus/host-contract.ts";
import { forgeProject, listInstances, vmSupport } from "../../services/incus/incus.ts";
import { parseCidr, formatAddress, proxyPlan } from "../../../../shared/src/system/ipv4.ts";
import {
  ACL, BRIDGE, PROFILE, PROXY_PROFILE, desiredAcl, desiredBridge, desiredProject,
  desiredProxyAcl, desiredProxyProfile, desiredStrictAcl, desiredRelayAcl, desiredRelayProfile, relayInstance, RELAY_PROFILE, effectiveEgress, egressNames, proxyInstance, lowLevelAllowed,
  VM_ACL, VM_PROFILE, desiredVmAcl, desiredVmProfile,
} from "../../services/incus/objects.ts";
import { allowlistPath, configPath, herdrConfigPath, repoRoot } from "../../services/config/paths.ts";
import { convergeAgentProfile } from "../../services/egress/agent-profile.ts";
import { closedListFor } from "../../services/egress/effective-list.ts";
import { convergeProxy } from "../../services/egress/proxy.ts";
import { asideName, convergeRelay } from "../../services/relay/relay.ts";

export type SetupOptions = {
  proc?: ProcPaths;
  ids?: { uid: number; gid: number };
  interfaces?: () => NodeJS.Dict<NetworkInterfaceInfo[]>;
  // Retry budget for the proxy's first apt-get update (tests set aptDelayMs: 0),
  // and the pause between probes of squid's port after a reload.
  aptAttempts?: number;
  aptDelayMs?: number;
  waitDelayMs?: number;
  virt?: () => string | null;
  releaseRoot?: string;
  // The device vmSupport looks for (tests point it at a file of their own).
  kvm?: string;
  // `forge-host setup --relay`: make the relay container although no repository is in contributor mode yet
  // (the first step of the contributor journey needs it, and the mode is only set at its end).
  withRelay?: boolean;
};

export async function cmdSetup(ctx: Context, opts: SetupOptions = {}): Promise<number> {
  const ids = opts.ids ?? { uid: process.getuid!(), gid: process.getgid!() };
  const project = forgeProject();
  const report = (kind: string, name: string, outcome: Outcome) => ctx.out(`${kind} ${name}: ${outcome}`);

  // 0. No VM between the containers and this machine (spec sub-project 5,
  // "forge setup on bare metal"): only the Lima VM is documented locally. Said
  // first, before the host contract asks for changes that weaken the machine.
  if (runsOnBareMetalOutsideAnsible(opts.releaseRoot ?? repoRoot(), (opts.virt ?? detectVirt)())) {
    ctx.err("WARNING: forge runs directly on this machine, not in a VM: an agent that escapes its container " +
      "lands here, with this machine's keys and sessions. The supported local mode is a Lima VM (see docs/install.md).");
  }

  // 1-2. The host contract, then the config. The pool comes from the config,
  // so it is checked right after it; IPv4 forwarding comes last (step 4).
  await checkHost(ctx, { proc: opts.proc, uid: ids.uid });
  const file = configPath();
  const config = loadConfig(file);
  await checkStoragePool(ctx, config.storagePool, file);

  // 2b. forge-proxy is made in every project and a container's only way out is through it: an Incus too old
  // for it is refused here, before the project, the bridge, the ACLs or the profile exist or change.
  await requireStrictIncus(ctx);

  // 3. The objects, in order: the profile uses the bridge and the ACL.
  const projectState = await ensureProject(ctx, project, desiredProject());
  report("project", project, projectState.outcome);

  const bridge = await converge(ctx, "network", BRIDGE, desiredBridge(config));
  report("network", BRIDGE, bridge.outcome);
  if (bridge.outcome === "updated" && bridge.previous?.config?.["ipv4.address"] !== config.network.ipv4Address) {
    const running = (await listInstances(ctx)).filter((i) => i.status === "Running").map((i) => i.name);
    if (running.length > 0) {
      ctx.err(`WARNING: ${BRIDGE}'s address changed while ${running.join(", ")} run on it: ` +
        "they have no network until restarted (forge stop, then forge team converge).");
    }
  }

  report("network acl", ACL, (await converge(ctx, "network acl", ACL, desiredAcl())).outcome);

  const lowLevel = lowLevelAllowed(projectState.config);
  if (!lowLevel) {
    ctx.err(`NOTICE: project ${project} is restricted without restricted.containers.lowlevel=allow, so the ` +
      "profile goes without raw.lxc and v1's capability drops are lost there (defense in depth only: the " +
      "agent's user holds no capabilities), and without limits.memory.swap=false: a container may swap at its " +
      "memory limit, which prolongs the slowdown before the memory watchdog acts.");
  }
  // The agent profile follows the proxy's rule (step 4b), once the ACL exists and no container keeps the old card.

  // 3b. VM executors (#347): their ACL and profile, only on a host that can
  // start a VM. Elsewhere they are neither created nor touched.
  if ((await vmSupport(ctx, { kvm: opts.kvm })).ok) {
    const bridgeAddress = formatAddress(parseCidr(config.network.ipv4Address)!.address);
    report("network acl", VM_ACL, (await converge(ctx, "network acl", VM_ACL, desiredVmAcl(bridgeAddress))).outcome);
    report("profile", VM_PROFILE, (await converge(ctx, "profile", VM_PROFILE, desiredVmProfile(config, ids))).outcome);
  }

  // 4. IPv4 forwarding, now that the bridge exists.
  checkIpForward(opts.proc);

  // 4b. The proxy: the two ACLs, the proxy profile, the allowlist and the proxy itself, in every project
  // (the Incus version was checked before anything was created).
  {
    const names = egressNames(project);
    const plan = proxyPlan(config.network.ipv4Address, names.slot);
    report("network acl", names.proxyAcl, (await converge(ctx, "network acl", names.proxyAcl, desiredProxyAcl(plan))).outcome);
    report("network acl", names.strictAcl, (await converge(ctx, "network acl", names.strictAcl, desiredStrictAcl(plan))).outcome);
    // The profile's card changes last: while a container still has the old direct rule it inherits it, and a
    // change would switch it at once, mission included. The passage (forge update) moves them one by one.
    const agentProfile = await convergeAgentProfile(ctx, config, ids, { lowLevel });
    report("profile", PROFILE, agentProfile.outcome);
    if (agentProfile.waiting === null) {
      ctx.err(`WARNING: the containers could not be listed: ${PROFILE} keeps its old card (forge update moves the containers, then changes it).`);
    } else if (agentProfile.waiting.length > 0) {
      ctx.err(`NOTICE: ${agentProfile.waiting.join(", ")} still ${agentProfile.waiting.length === 1 ? "has" : "have"} the old direct rule, so ${PROFILE} keeps it for now: ` +
        "forge update moves them behind the proxy one by one, and changes the profile last.");
    }
    const proxyProfile = desiredProxyProfile(config, names, { lowLevel });
    report("profile", PROXY_PROFILE, (await converge(ctx, "profile", PROXY_PROFILE, proxyProfile)).outcome);

    // The allowlist is validated before anything touches the proxy.
    const base = loadAllowlist(allowlistPath());
    // One list per proxy, and the proxy is the project's: `executors.strict` chooses which. True: the closed
    // list (the host's file, what forge needs, the project's own domains). False, the default: every public name.
    const anyPublicName = config.project?.executors.strict !== true;
    const closed = anyPublicName ? { entries: [], why: {} } : closedListFor(base.entries, config.project);
    if (anyPublicName) ctx.out("allowlist: every public name on ports 80 and 443 (executors.strict is false)");
    else if (base.created) ctx.out(`allowlist: created (default list, ${base.entries.length} entries), ${closed.entries.length} in all`);
    else ctx.out(`allowlist: ${closed.entries.length} entries (${base.entries.length} from the host's file)`);

    // Another container sitting on the proxy's fixed address would shadow it.
    const instances = await listInstances(ctx);
    const holder = instances.find((i) => i.name !== proxyInstance() && i.ipv4.includes(plan.proxyAddress));
    if (holder) {
      throw new ForgeError(`${holder.name} holds ${plan.proxyAddress}, the address reserved for ${proxyInstance()}. ` +
        `Stop it, then restart it (forge stop, forge team converge) so it takes a DHCP address, and run forge setup again.`);
    }

    const nic = { ...proxyProfile.devices.eth0, "ipv4.address": plan.proxyAddress };
    const proxy = await convergeProxy(ctx, { plan, entries: closed.entries, why: closed.why, anyPublicName, nic },
      { aptAttempts: opts.aptAttempts, aptDelayMs: opts.aptDelayMs, waitDelayMs: opts.waitDelayMs });
    report("instance", proxyInstance(), proxy.outcome);

    // The relay container (contributor mode): its ACL and profile, then the instance, after the proxy
    // whose relay port it needs.
    report("network acl", names.relayAcl, (await converge(ctx, "network acl", names.relayAcl, desiredRelayAcl(plan))).outcome);
    const relayProfile = desiredRelayProfile(config, names, { lowLevel });
    report("profile", RELAY_PROFILE, (await converge(ctx, "profile", RELAY_PROFILE, relayProfile)).outcome);
    // The instance only where it serves: a repository in contributor mode, a relay already there (it keeps
    // converging: it holds a key), or the human asking for it. Never removed here: the key is not lost
    // without being asked (the removal is the erase of the key). A relay that cannot be made must not stop a
    // host that never uses contributor mode: said, and contributor mode refuses until it exists (requireRelay).
    const wanted = opts.withRelay === true || Object.values(config.project?.repositories ?? {}).some((r) => r.contributor === true) ||
      instances.some((i) => i.name === relayInstance() || i.name === asideName(relayInstance()));
    if (wanted) {
      try {
        const relay = await convergeRelay(ctx, { plan, nic: { ...relayProfile.devices.eth0, "ipv4.address": plan.relayAddress } });
        report("instance", relayInstance(), relay.outcome);
      } catch (e) {
        if (!(e instanceof ForgeError)) throw e;
        ctx.err(`WARNING: the relay container ${relayInstance()} is not ready, so contributor mode is unavailable: ${e.message}`);
      }
    }

    if (proxy.previousAddress !== null) {
      const strict = instances
        .filter((i) => i.name !== proxyInstance() && effectiveEgress(i.expandedDevices, names) === "strict")
        .map((i) => i.name);
      if (strict.length > 0) {
        ctx.err(`NOTICE: ${proxyInstance()} moved from ${proxy.previousAddress} to ${plan.proxyAddress}: ` +
          `${strict.join(", ")} still point at the old address and pick up the new one at their next start ` +
          "(forge stop, then forge team converge).");
      }
    }
  }

  // 5. Host addresses the ACL does not cover (spike, point 5).
  for (const address of exposedHostAddresses((opts.interfaces ?? networkInterfaces)(), config.network.ipv4Address)) {
    ctx.err(`WARNING: host address ${address} is outside the ranges ${ACL} rejects: containers can reach host ` +
      `services listening on it, unless a host firewall drops traffic from ${BRIDGE}.`);
  }

  removeHerdrBindings(ctx);
  return 0;
}

// forge no longer binds keys in herdr (teams replaced the herdr tabs, DX 5 part 1c):
// a host set up before still holds the block `forge setup` wrote, between these
// markers. Removed once, then nothing to do. This can go after a release.
function removeHerdrBindings(ctx: Context): void {
  const path = herdrConfigPath();
  try {
    if (!existsSync(path)) return;
    const text = readFileSync(path, "utf8");
    const block = /^# >>> agent-forge >>>[ \t]*\r?\n[\s\S]*?^# <<< agent-forge <<<[ \t]*(?:\r?\n|$)/m.exec(text);
    if (!block) return;
    writeFileSync(path, text.slice(0, block.index).replace(/\n+$/, "\n") + text.slice(block.index + block[0].length));
    ctx.out(`Removed forge's old key bindings from ${path}.`);
  } catch (e) {
    ctx.err(`WARNING: could not remove forge's old key bindings from ${path}: ${e instanceof Error ? e.message : String(e)}`);
  }
}
