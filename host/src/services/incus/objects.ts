// The Incus objects `forge setup` owns, as pure data: what each one must look
// like given forge's config and the caller's UID/GID (spec "forge setup →
// Objects"). converge.ts compares them with what Incus holds; nothing here
// talks to Incus.
import { cpus } from "node:os";
import { hostCpuRange } from "../../../../shared/src/config/vm-cpus.ts";
import type { ForgeConfig } from "../config/config.ts";
import { DEFAULT_PROJECT, forgeProject } from "./incus.ts";
import { REJECTED_RANGES, dhcpRanges, parseAddress, rangeWithout, type ProxyPlan } from "../../../../shared/src/system/ipv4.ts";

// Shared with sub-project 1: the host firewall matches the bridge by name.
export const BRIDGE = "forgebr0";
export const ACL = "forge-egress";
export const PROFILE = "agent-forge";
// The strict-mode proxy: its instance, its profile and its listening port.
export const PROXY_INSTANCE = "forge-proxy";
export const PROXY_PROFILE = "forge-proxy";
export const PROXY_PORT = 3128;
// The relay container (contributor mode, design 4.2 as amended by the maintainer): the only place
// that holds the GitHub App's key. It reaches the proxy on its own port, never on PROXY_PORT.
export const RELAY_INSTANCE = "forge-relay";
export const RELAY_PROFILE = "forge-relay";
export const RELAY_PORT = 3129;
// VM executors (#347, spec 5.4): their profile, their ACL, and the TCP port of
// the host's API on the bridge, the one port of the host their ACL lets through.
export const VM_PROFILE = "agent-forge-vm";
export const VM_ACL = "forge-egress-vm";
export const VM_API_PORT = 7070;
// aiuser in the image (role forge_image).
export const AGENT_UID = 1001;

export type Desired = { description: string; config: Record<string, string> };
export type DesiredProfile = Desired & { devices: Record<string, Record<string, string>> };
export type DesiredAcl = Desired & { ingress: Record<string, string>[]; egress: Record<string, string>[] };
export type Ids = { uid: number; gid: number };

// A project with features.networks=true can only hold OVN networks, not a
// bridge: the bridge and the ACL live in `default` (spec "Decisions").
export const PROJECT_FEATURES: Record<string, string> = {
  "features.images": "true",
  "features.profiles": "true",
  "features.storage.volumes": "true",
  "features.networks": "false",
};

// v1's capability drops (former config/lxd-agent-profile.yaml), unchanged. Defense
// in depth only: aiuser holds no capabilities.
export const RAW_LXC = [
  "lxc.cap.drop = sys_module sys_rawio sys_boot sys_ptrace sys_pacct",
  "lxc.cap.drop = net_broadcast",
  "lxc.cap.drop = mac_override mac_admin",
  "lxc.cap.drop = bpf perfmon",
  "lxc.cap.drop = audit_control audit_read",
  "lxc.cap.drop = wake_alarm block_suspend",
  "lxc.cap.drop = linux_immutable lease ipc_lock ipc_owner",
  "lxc.cap.drop = syslog",
].join("\n") + "\n";

export function desiredProject(): Desired {
  return { description: "agent-forge: agent containers, their profile and image", config: { ...PROJECT_FEATURES } };
}

export function desiredBridge(cfg: ForgeConfig): Desired {
  return {
    description: "agent-forge: bridge of the agent containers (managed by forge setup)",
    config: { "ipv4.address": cfg.network.ipv4Address, "ipv4.nat": "true", "ipv6.address": "none",
      // The block below .10 is reserved for the proxies' fixed addresses.
      "ipv4.dhcp.ranges": dhcpRanges(cfg.network.ipv4Address),
    },
  };
}

export function desiredAcl(): DesiredAcl {
  return {
    description: "agent-forge: no private, link-local, CGNAT or multicast destination (managed by forge setup)",
    config: {},
    ingress: [],
    egress: [{ action: "reject", state: "enabled", destination: REJECTED_RANGES.join(",") }],
  };
}

// Le `limits.cpu` du profil container : celui de la config de l'hôte, sinon la
// plage 1-(N-1) à partir de 4 CPU (le CPU 0 reste à l'hôte), sinon rien. Sur le
// profil, la plage s'applique à chaud aux containers qui tournent (vérifié) :
// le contrôle, les exécuteurs container et l'instance de construction d'image
// la reçoivent d'une fois. Un `limits.cpu` posé sur l'instance l'emporte.
// `names` : la carte du profil est celle du proxy (sa règle, le proxy et le DHCP) ; sans, c'est l'ancienne carte
// ouverte, que le profil garde tant qu'un container en hérite (le passage la change en dernier, egress/agent-profile.ts).
export function desiredProfile(cfg: ForgeConfig, ids: Ids, opts: { lowLevel: boolean; names?: EgressNames }, hostCpus: number = cpus().length): DesiredProfile {
  const config: Record<string, string> = {
    "environment.HOME": "/home/aiuser",
    "security.privileged": "false",
    // Rootless Docker needs nesting.
    "security.nesting": "true",
    "security.syscalls.deny_default": "true",
    "limits.memory": cfg.limits.memory,
    "limits.processes": String(cfg.limits.processes),
    // The caller (the forge user) is aiuser inside: workspace files keep
    // belonging to the caller on the host, with no shift and no chown.
    "raw.idmap": `uid ${ids.uid} ${AGENT_UID}\ngid ${ids.gid} ${AGENT_UID}`,
  };
  const cpu = cfg.limits.cpu ?? hostCpuRange(hostCpus);
  if (cpu !== null) config["limits.cpu"] = String(cpu);
  if (opts.lowLevel) {
    config["raw.lxc"] = RAW_LXC;
    // Without swap, a container's anonymous memory never goes to disk, so it
    // does not prolong the thrashing at the limit. That is not an OOM kill:
    // the kernel still reclaims file pages (program code, read again from disk
    // at once), and the host's memory watchdog kills the process (#126, #128).
    // A low-level key: a restricted project refuses it like raw.lxc.
    config["limits.memory.swap"] = "false";
  }
  return {
    description: "agent-forge: agent containers (managed by forge setup)",
    config,
    devices: {
      eth0: {
        type: "nic",
        name: "eth0",
        network: BRIDGE,
        // At NIC level, the ACL also covers container → host and container →
        // container traffic (spike, point 5).
        ...(opts.names === undefined
          ? { "security.acls": ACL, "security.acls.default.egress.action": "allow", "security.acls.default.ingress.action": "reject" }
          : { "security.acls": opts.names.strictAcl, "security.acls.default.egress.action": "reject", "security.acls.default.ingress.action": "reject" }),
      },
      root: { type: "disk", path: "/", pool: cfg.storagePool, size: cfg.limits.rootDisk },
    },
  };
}

// forge-egress-vm: forge-egress with one hole, TCP VM_API_PORT on the bridge's
// address. A reject wins over an allow in Incus (measured, spec 5.4), so the
// hole is cut in the rejects: the private ranges without that address; for
// it, a reject of every other TCP port, of UDP and of ICMP; then the allow.
// Incus's own DHCP and DNS on the bridge stay reachable, as for a container.
// An Incus rule names only tcp, udp, icmp4 and icmp6: other IP protocols to the
// bridge's address (GRE, SCTP, raw IP) pass this ACL, and a reject without a
// protocol would also close the port. The host firewall's input chain (policy
// drop, only DHCP and DNS from the bridge) is what stops them.
export function desiredVmAcl(bridgeAddress: string): DesiredAcl {
  const address = parseAddress(bridgeAddress);
  if (address === null) throw new Error(`invalid bridge address ${bridgeAddress}`);
  const ranges = REJECTED_RANGES.flatMap((r) => rangeWithout(r, address));
  return {
    description: "agent-forge: VM executors, as forge-egress, and the host's API port on the bridge (managed by forge setup)",
    config: {},
    ingress: [],
    egress: [
      { action: "reject", state: "enabled", destination: ranges.join(",") },
      { action: "reject", state: "enabled", destination: bridgeAddress, protocol: "tcp",
        destination_port: `1-${VM_API_PORT - 1},${VM_API_PORT + 1}-65535` },
      { action: "reject", state: "enabled", destination: bridgeAddress, protocol: "udp" },
      { action: "reject", state: "enabled", destination: bridgeAddress, protocol: "icmp4" },
      { action: "allow", state: "enabled", destination: bridgeAddress, protocol: "tcp", destination_port: String(VM_API_PORT) },
    ],
  };
}

// agent-forge-vm: what a VM executor needs of the container profile, without
// the container-only keys (nesting, the syscall filter, raw.lxc, swap). Root
// in a VM can change its MAC and address: Incus's filtering pins both to the
// ones Incus gave (spec 5.4), so the ACL holds for that VM's traffic alone.
export function desiredVmProfile(cfg: ForgeConfig, ids: Ids): DesiredProfile {
  const config: Record<string, string> = {
    "environment.HOME": "/home/aiuser",
    "limits.memory": cfg.limits.memory,
    // raw.idmap applies to the VM's virtiofs shares.
    "raw.idmap": `uid ${ids.uid} ${AGENT_UID}\ngid ${ids.gid} ${AGENT_UID}`,
  };
  if (cfg.limits.cpu !== null) config["limits.cpu"] = String(cfg.limits.cpu);
  return {
    description: "agent-forge: VM executors (managed by forge setup)",
    config,
    devices: {
      // No name: a VM names its interface itself (enp5s0).
      eth0: {
        type: "nic",
        network: BRIDGE,
        "security.acls": VM_ACL,
        "security.acls.default.egress.action": "allow",
        "security.acls.default.ingress.action": "reject",
        "security.mac_filtering": "true",
        "security.ipv4_filtering": "true",
        "security.ipv6_filtering": "true",
      },
      root: { type: "disk", path: "/", pool: cfg.storagePool, size: cfg.limits.rootDisk },
    },
  };
}

// raw.lxc and limits.memory.swap are refused in a restricted project unless
// its administrator allowed low-level container keys (spec "Restricted-project
// compatibility").
export function lowLevelAllowed(projectConfig: Record<string, string>): boolean {
  return projectConfig.restricted !== "true" || projectConfig["restricted.containers.lowlevel"] === "allow";
}

// The proxy instance of `project`. Incus derives the DNS name from the instance
// name and refuses two instances of the same name on one bridge, whatever
// their projects: another project's proxy takes the project suffix, like its
// ACLs below, so it can run next to the real one.
export function proxyInstance(project: string = forgeProject()): string {
  return project === DEFAULT_PROJECT ? PROXY_INSTANCE : `${PROXY_INSTANCE}-${project}`;
}

export type EgressNames = { slot: number; proxyAcl: string; strictAcl: string; relayAcl: string };

// The relay container of `project`, named like the proxy and for the same reason.
// The instance `forge image build` launches, with a card of its own (never the profile's); a failed build keeps it.
export const BUILD_INSTANCE = "forge-image-build";

export function relayInstance(project: string = forgeProject()): string {
  return project === DEFAULT_PROJECT ? RELAY_INSTANCE : `${RELAY_INSTANCE}-${project}`;
}

// agent-forge owns slot 0 and the plain ACL names. Any other project (the
// disposable ones of the tests) takes FORGE_PROXY_SLOT (1-7, default 1) and
// suffixed names, so it never collides with the real proxy. FORGE_PROXY_SLOT is
// test-only and deliberately undocumented, like FORGE_INCUS_PROJECT.
export function egressNames(project: string): EgressNames {
  if (project === DEFAULT_PROJECT) return { slot: 0, proxyAcl: "forge-proxy", strictAcl: "forge-egress-strict", relayAcl: "forge-relay" };
  const raw = process.env.FORGE_PROXY_SLOT ?? "1";
  const slot = /^[0-9]+$/.test(raw) ? Number(raw) : NaN;
  if (!(slot >= 1 && slot <= 7)) throw new Error(`FORGE_PROXY_SLOT must be an integer from 1 to 7, got "${raw}"`);
  return { slot, proxyAcl: `forge-proxy-${project}`, strictAcl: `forge-egress-strict-${project}`, relayAcl: `forge-relay-${project}` };
}

// forge-proxy: attached to the proxy only. Lets the bridge subnet reach the proxy's listening port, and the
// relay's own address (a fixed one, see ProxyPlan) the relay port, nothing else (the default ingress is reject).
export function desiredProxyAcl(plan: ProxyPlan): DesiredAcl {
  return {
    description: "agent-forge: the proxy accepts the bridge subnet on its port and the relay on the relay port only (managed by forge setup)",
    config: {},
    // PROXY_PORT for the containers. RELAY_PORT is the relay container's: only its address reaches it, so a
    // container that never had the relay's ACL cannot reach it either, whatever its egress rules say. No relay
    // address (a test slot without one) means no rule: the relay port stays closed.
    ingress: [
      { action: "allow", state: "enabled", protocol: "tcp", source: plan.subnet, destination_port: String(PROXY_PORT) },
      ...(plan.relayAddress === "" ? [] : [{ action: "allow", state: "enabled", protocol: "tcp", source: plan.relayAddress, destination_port: String(RELAY_PORT) }]),
    ],
    egress: [],
  };
}

// forge-egress-strict: attached to strict containers, whose default egress is
// reject. Only the proxy and DHCP renewals (to the bridge) get through.
export function desiredStrictAcl(plan: ProxyPlan): DesiredAcl {
  return {
    description: "agent-forge: strict containers reach the proxy and DHCP only (managed by forge setup)",
    config: {},
    ingress: [],
    egress: [
      { action: "allow", state: "enabled", protocol: "tcp", destination: plan.proxyAddress, destination_port: String(PROXY_PORT) },
      { action: "allow", state: "enabled", protocol: "udp", destination: plan.bridgeAddress, destination_port: "67" },
    ],
  };
}

// forge-relay: attached to the relay container alone, whose default egress is reject. It reaches the
// proxy's relay port (the fixed GitHub-only rule of squidConfig) and DHCP renewals, nothing else: a
// program in the relay that ignores the proxy reaches nothing. The strict ACL is not reused, so a
// strict executor never holds the relay's port and the relay never holds the human's allowlist port.
export function desiredRelayAcl(plan: ProxyPlan): DesiredAcl {
  return {
    description: "agent-forge: the relay container reaches the proxy's relay port and DHCP only (managed by forge setup)",
    config: {},
    ingress: [],
    egress: [
      { action: "allow", state: "enabled", protocol: "tcp", destination: plan.proxyAddress, destination_port: String(RELAY_PORT) },
      { action: "allow", state: "enabled", protocol: "udp", destination: plan.bridgeAddress, destination_port: "67" },
    ],
  };
}

// forge-relay (profile): a small box without an agent, a Claude token or a tool. 256 MiB holds the
// small service of the later parts; 2 GiB of disk holds the image and a key. No nesting, no swap.
export function desiredRelayProfile(cfg: ForgeConfig, names: EgressNames, opts: { lowLevel: boolean }): DesiredProfile {
  const config: Record<string, string> = {
    "security.privileged": "false",
    "security.nesting": "false",
    "security.syscalls.deny_default": "true",
    "limits.memory": "256MiB",
    "limits.processes": "200",
    "boot.autostart": "true",
  };
  if (opts.lowLevel) config["raw.lxc"] = RAW_LXC;
  return {
    description: "agent-forge: the relay container, holder of the GitHub App's key (managed by forge setup)",
    config,
    devices: {
      eth0: {
        type: "nic",
        name: "eth0",
        network: BRIDGE,
        // Not forge-egress: the relay's only ACL, with everything else rejected.
        "security.acls": names.relayAcl,
        "security.acls.default.egress.action": "reject",
        "security.acls.default.ingress.action": "reject",
      },
      root: { type: "disk", path: "/", pool: cfg.storagePool, size: "2GiB" },
    },
  };
}

export function desiredProxyProfile(cfg: ForgeConfig, names: EgressNames, opts: { lowLevel: boolean }): DesiredProfile {
  const config: Record<string, string> = {
    "security.privileged": "false",
    "security.nesting": "false",
    "security.syscalls.deny_default": "true",
    "limits.memory": "512MiB",
    "limits.processes": "1000",
    "boot.autostart": "true",
  };
  if (opts.lowLevel) config["raw.lxc"] = RAW_LXC;
  return {
    description: "agent-forge: the egress proxy (managed by forge setup)",
    config,
    devices: {
      // No ipv4.address here: the address is set per instance (slot).
      eth0: {
        type: "nic",
        name: "eth0",
        network: BRIDGE,
        "security.acls": `${ACL},${names.proxyAcl}`,
        "security.acls.default.egress.action": "allow",
        "security.acls.default.ingress.action": "reject",
      },
      root: { type: "disk", path: "/", pool: cfg.storagePool, size: "4GiB" },
    },
  };
}

export type EgressMode = "open" | "strict";

// The mode a container really has, read from its expanded NIC (never a label).
export function effectiveEgress(devices: Record<string, Record<string, string>>, names: EgressNames): EgressMode | "?" {
  const nic = devices.eth0;
  if (nic?.["security.acls"] === names.strictAcl && nic["security.acls.default.egress.action"] === "reject") return "strict";
  if (nic?.["security.acls"] === ACL) return "open";
  return "?";
}
