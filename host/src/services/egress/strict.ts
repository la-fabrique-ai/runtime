// Every container of a project goes out by forge-proxy and nothing else ("strict"
// here is the container's own access rule, the proxy and DHCP: the setting
// executors.strict only picks the proxy's list). The proxy settings written
// inside a container, the arguments that launch it on that rule, and the hooks
// that re-apply the settings whenever one starts. The ACL on the NIC is what
// enforces; these settings only point the tools at the proxy, so a failure to
// write them is never a way out. Nothing here, and no command, gives a container
// a direct way out.
import { ForgeError, answerText, mustSucceed, type Context } from "../../../../shared/src/system/context.ts";
import { loadConfig } from "../config/config.ts";
import { requireStrictIncus } from "../incus/host-contract.ts";
import {
  configSetMany, deviceOverride, deviceSet, execAsAgent, execAsAgentArgv, forgeProject, incus, listInstances, listInstancesOrFail, listObjects, pullForgeText, writeForgeFile,
  INSTANCE_CALL_MS, startInstance,
} from "../incus/incus.ts";
import { proxyPlan, type ProxyPlan } from "../../../../shared/src/system/ipv4.ts";
import {
  PROXY_PORT, effectiveEgress, egressNames, proxyInstance, type EgressMode, type EgressNames,
} from "../incus/objects.ts";
import { configPath } from "../config/paths.ts";
import { shellQuote } from "../../../../shared/src/safe-text/shell.ts";

// All four are root's, under /etc. forge writes them as root at every start,
// after the agent has run: never as root through a path the agent owns (its
// home), where a symlink would redirect the write to /etc/passwd or a FIFO
// would hang the read. systemd applies drop-ins in /etc/systemd/user/<unit>.d/
// to that unit of every user manager, aiuser's rootless Docker included.
export const PROXY_FILES = {
  profile: "/etc/profile.d/agent-forge-proxy.sh",
  apt: "/etc/apt/apt.conf.d/90agent-forge-proxy",
  docker: "/etc/systemd/user/docker.service.d/agent-forge-proxy.conf",
  // Maven's global settings, read through MAVEN_ARGS (-gs): the user's ~/.m2/settings.xml stays theirs.
  maven: "/etc/forge/maven-settings.xml",
} as const;

const PROXY_RECIPE_KEY = "user.forge.proxy_recipe";
const LOOPBACK = "localhost,127.0.0.1,::1";
const DOCKER_RESTART = "systemctl --user daemon-reload && systemctl --user restart docker";

// The seven variables, in the order of the instance keys.
const VARIABLES = ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "NO_PROXY", "no_proxy", "NODE_USE_ENV_PROXY"] as const;
// Maven (3.9 and later) reads extra arguments from this variable.
const MAVEN_ARGS = `-gs ${PROXY_FILES.maven}`;
export const ENV_KEYS: readonly string[] = [...VARIABLES, "MAVEN_ARGS"].map((v) => `environment.${v}`);

export const proxyUrl = (plan: ProxyPlan): string => `http://${plan.proxyAddress}:${PROXY_PORT}`;

export function proxyEnv(plan: ProxyPlan): Record<string, string> {
  const url = proxyUrl(plan);
  return {
    HTTP_PROXY: url, HTTPS_PROXY: url, http_proxy: url, https_proxy: url,
    NO_PROXY: LOOPBACK, no_proxy: LOOPBACK,
    // Makes Node's built-in fetch and http honor the variables above.
    NODE_USE_ENV_PROXY: "1",
  };
}

// What the instance carries: the proxy variables, and Maven's pointer to its settings file.
// The Docker daemon gets proxyEnv alone.
export function instanceEnv(plan: ProxyPlan): Record<string, string> {
  return { ...proxyEnv(plan), MAVEN_ARGS };
}

// Maven's proxies, for both protocols: the proxy is an HTTP proxy that tunnels HTTPS.
export function mavenSettings(plan: ProxyPlan): string {
  const proxy = (id: string, protocol: string) => `    <proxy>\n      <id>${id}</id>\n      <active>true</active>\n      <protocol>${protocol}</protocol>\n` +
    `      <host>${plan.proxyAddress}</host>\n      <port>${PROXY_PORT}</port>\n      <nonProxyHosts>localhost|127.0.0.1</nonProxyHosts>\n    </proxy>\n`;
  return `<settings>\n  <proxies>\n${proxy("forge-proxy-http", "http")}${proxy("forge-proxy-https", "https")}  </proxies>\n</settings>\n`;
}

// Login shells (su - aiuser, ssh) read /etc/profile.d.
export function profileScript(env: Record<string, string>): string {
  return Object.entries(env).map(([k, v]) => `export ${k}=${shellQuote(v)}\n`).join("");
}

export function aptConf(plan: ProxyPlan): string {
  const url = `http://${plan.proxyAddress}:${PROXY_PORT}`;
  return `Acquire::http::Proxy "${url}";\nAcquire::https::Proxy "${url}";\n`;
}

// The rootless Docker daemon runs as a systemd user unit, which does not see
// the instance environment: it gets the variables through a drop-in
// (PROXY_FILES.docker, system-wide, read by aiuser's user manager).
export function dockerDropIn(env: Record<string, string>): string {
  return `[Service]\n${Object.entries(env).map(([k, v]) => `Environment="${k}=${v}"\n`).join("")}`;
}

export function currentPlan(): ProxyPlan {
  return proxyPlan(loadConfig(configPath()).network.ipv4Address, egressNames(forgeProject()).slot);
}

// Arguments for `incus launch`/`init`: override eth0 three times (the container's own ACL, default
// egress and ingress actions), then the environment. Every container of a project launches with these,
// the control, the orchestrator, the executors and the preview alike; the profile's open eth0 is never
// what a new container keeps. There is no marker: the NIC says what a container has.
export function strictLaunchArgs(plan: ProxyPlan, names: EgressNames): string[] {
  const nic = [
    `security.acls=${names.strictAcl}`,
    "security.acls.default.egress.action=reject",
    "security.acls.default.ingress.action=reject",
  ].flatMap((p) => ["-d", `eth0,${p}`]);
  const env = Object.entries(instanceEnv(plan)).flatMap(([k, v]) => ["-c", `environment.${k}=${v}`]);
  return [...nic, ...env];
}

// Moves a STOPPED container with the old direct rule behind the proxy: the NIC filter first, then the
// environment, so that an interruption leaves it stricter, never looser. Conntrack keeps connections opened
// before an ACL change alive, hence the stopped container. The files inside follow when it runs
// (applyStrictSettings). Returns one line per step. `forge egress <repo> strict` and the passage of a forge in
// place both go through here, and nothing else changes a container's rule.
export async function moveBehindProxy(ctx: Context, container: string, hasLocalNic: boolean): Promise<string[]> {
  const plan = await requireStrictRuntime(ctx);
  const names = egressNames(forgeProject());
  const nic = {
    "security.acls": names.strictAcl,
    "security.acls.default.egress.action": "reject",
    "security.acls.default.ingress.action": "reject",
  };
  await mustSucceed(`restricting the eth0 of ${container}`,
    hasLocalNic ? deviceSet(ctx, container, "eth0", nic) : deviceOverride(ctx, container, "eth0", nic));
  const proxy = instanceEnv(plan);
  const env = Object.fromEntries(Object.entries(proxy).map(([k, v]) => [`environment.${k}`, v]));
  await mustSucceed(`setting the proxy environment of ${container}`, configSetMany(ctx, container, env));
  return [
    `eth0 filtered by ${names.strictAcl}, default egress and ingress reject`,
    `proxy environment set (${ENV_KEYS.length} keys, ${proxy.HTTPS_PROXY})`,
  ];
}

// The strict ACL and a completed forge-proxy must exist; both come from
// `forge setup`.
export async function requireStrictRuntime(ctx: Context): Promise<ProxyPlan> {
  await requireStrictIncus(ctx);
  const names = egressNames(forgeProject());
  if (!(await listObjects(ctx, "network acl")).some((a) => a.name === names.strictAcl)) {
    throw new ForgeError(`the network ACL ${names.strictAcl} does not exist. Run 'forge setup'.`);
  }
  const proxy = (await listInstances(ctx)).find((i) => i.name === proxyInstance());
  if (!proxy || !proxy.config[PROXY_RECIPE_KEY]) {
    throw new ForgeError(`${proxyInstance()} does not exist or is incomplete. Run 'forge setup'.`);
  }
  return currentPlan();
}

async function restartDocker(ctx: Context, container: string): Promise<void> {
  // Its own bound: a restart that takes too long stays a warning, as a failure does.
  const r = await execAsAgent(ctx, container, DOCKER_RESTART, { timeoutMs: INSTANCE_CALL_MS });
  if (r.code !== 0) {
    // The ACL already enforces; only Docker's own proxy settings are late.
    ctx.err(`WARNING: could not restart Docker in ${container}: ${r.stderr.trim() || `exit code ${r.code}`}`);
  }
}

// What aiuser's own files get, written BY aiuser (never as root through a path the agent owns): the
// Docker client's file that hands the proxy to builds and containers, Gradle's properties, and the proxy
// option of the browser tool in ~/.claude.json when that file exists (a new one is written with it:
// claudeOnboarding). Run by node in the container: `node -e SCRIPT <proxy url> <host> <port>`. Each
// file is read, merged (what is not forge's stays), and replaced by a renamed temporary file only when
// it changes. A file that cannot be read as it should is left as it is and named on stderr.
export const AGENT_PROXY_SCRIPT = `
const fs = require("fs");
const path = require("path");
const [url, host, port] = process.argv.slice(1);
const home = process.env.HOME;
const noProxy = "localhost,127.0.0.1,::1";
const read = (file) => { try { return fs.readFileSync(file, "utf8"); } catch (e) { if (e.code === "ENOENT") return null; throw e; } };
const write = (file, text, mode) => {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + ".forge-proxy-" + process.pid;
  fs.writeFileSync(tmp, text, { mode });
  fs.renameSync(tmp, file);
};
const object = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const failures = [];
const step = (name, fn) => { try { fn(); } catch (e) { failures.push(name + ": " + e.message); } };
step("docker", () => {
  const file = path.join(home, ".docker", "config.json");
  const text = read(file);
  const j = text === null ? {} : JSON.parse(text);
  if (!object(j)) throw new Error("not a JSON object");
  const want = { httpProxy: url, httpsProxy: url, noProxy };
  const current = object(j.proxies) && object(j.proxies.default) ? j.proxies.default : {};
  if (Object.keys(want).every((k) => current[k] === want[k])) return;
  j.proxies = { ...(object(j.proxies) ? j.proxies : {}), default: { ...current, ...want } };
  write(file, JSON.stringify(j, null, 2) + "\\n", 0o600);
});
step("gradle", () => {
  const file = path.join(home, ".gradle", "gradle.properties");
  const begin = "# >>> forge-proxy (written by forge)";
  const end = "# <<< forge-proxy";
  const hosts = "localhost|127.0.0.1";
  const block = [begin, "systemProp.http.proxyHost=" + host, "systemProp.http.proxyPort=" + port,
    "systemProp.https.proxyHost=" + host, "systemProp.https.proxyPort=" + port,
    "systemProp.http.nonProxyHosts=" + hosts, "systemProp.https.nonProxyHosts=" + hosts, end];
  const text = read(file) ?? "";
  const lines = text.split("\\n");
  if (lines[lines.length - 1] === "") lines.pop();
  const from = lines.indexOf(begin);
  const to = lines.indexOf(end, from);
  const next = from >= 0 && to >= 0 ? [...lines.slice(0, from), ...block, ...lines.slice(to + 1)] : [...lines, ...block];
  const out = next.join("\\n") + "\\n";
  if (out !== text) write(file, out, 0o600);
});
step("chrome", () => {
  const file = path.join(home, ".claude.json");
  const text = read(file);
  if (text === null) return;
  const j = JSON.parse(text);
  const server = object(j) && object(j.mcpServers) ? j.mcpServers["chrome-devtools"] : undefined;
  if (!object(server) || !Array.isArray(server.args)) return;
  const args = [...server.args.filter((a) => !String(a).startsWith("--proxyServer=")), "--proxyServer=" + url];
  if (JSON.stringify(args) === JSON.stringify(server.args)) return;
  server.args = args;
  write(file, JSON.stringify(j, null, 2) + "\\n", 0o600);
});
if (failures.length > 0) { console.error(failures.join("; ")); process.exit(1); }
`;

// Idempotent: writes only what differs, and restarts Docker only when its
// drop-in changed. Everything under /etc is root's; aiuser's own files go through aiuser (above).
// `agentHome: false` for the orchestrator's container, which has no agent and no tool of an agent.
export async function applyStrictSettings(ctx: Context, container: string, plan: ProxyPlan, opts: { agentHome?: boolean } = {}): Promise<void> {
  const env = proxyEnv(plan);
  const instance = (await listInstances(ctx)).find((i) => i.name === container);
  const have = instance?.config ?? {};
  const wanted = Object.fromEntries(Object.entries(instanceEnv(plan)).map(([k, v]) => [`environment.${k}`, v]));
  const differing = Object.fromEntries(Object.entries(wanted).filter(([k, v]) => have[k] !== v));
  if (Object.keys(differing).length > 0) {
    await mustSucceed(`setting the proxy environment of ${container}`, configSetMany(ctx, container, differing));
  }
  const files: [string, string][] = [
    [PROXY_FILES.profile, profileScript(instanceEnv(plan))],
    [PROXY_FILES.apt, aptConf(plan)],
    [PROXY_FILES.docker, dockerDropIn(env)],
    [PROXY_FILES.maven, mavenSettings(plan)],
  ];
  let dockerChanged = false;
  for (const [path, content] of files) {
    if ((await pullForgeText(ctx, container, path)) === content) continue;
    await mustSucceed(`writing ${path} in ${container}`, writeForgeFile(ctx, container, path, content, { mode: "644" }));
    if (path === PROXY_FILES.docker) dockerChanged = true;
  }
  const agent = opts.agentHome === false ? null : await execAsAgentArgv(ctx, container,
    ["node", "-e", AGENT_PROXY_SCRIPT, proxyUrl(plan), plan.proxyAddress, String(PROXY_PORT)], { timeoutMs: INSTANCE_CALL_MS });
  // The ACL already enforces; only these tools' own settings are late.
  if (agent !== null && agent.code !== 0) ctx.err(`WARNING: could not write the proxy settings of the agent's tools in ${container}: ${answerText(agent.stderr) || `exit code ${agent.code}`}`);
  if (dockerChanged && opts.agentHome !== false) await restartDocker(ctx, container);
}

// The mode a container really has: its NIC says, never a label. Only the old direct one is "open"; a
// container still on it is one that has not been moved behind the proxy yet.
async function effectiveMode(ctx: Context, container: string): Promise<EgressMode | null> {
  const instance = (await listInstances(ctx)).find((i) => i.name === container);
  if (!instance) return null;
  const effective = effectiveEgress(instance.expandedDevices, egressNames(forgeProject()));
  return effective === "?" ? null : effective;
}

// The proxy's address for the tools of a container that is behind it, null for one that is not yet (it
// could not reach the proxy, so nothing pointing at it is written).
export async function proxyUrlFor(ctx: Context, container: string): Promise<string | null> {
  return (await effectiveMode(ctx, container)) === "strict" ? proxyUrl(currentPlan()) : null;
}

// Before any `incus start` (also on a running container): a container behind the proxy needs the proxy
// running, otherwise it simply has no egress. The mode is the NIC's.
export async function egressBeforeStart(ctx: Context, container: string): Promise<EgressMode | null> {
  // The NIC says what the container has: a list that fails leaves it unknown, and nothing starts on a guess.
  let instances;
  try {
    instances = await listInstancesOrFail(ctx);
  } catch (e) {
    throw new ForgeError(`refusing to start ${container}: ${(e as Error).message}`);
  }
  const instance = instances.find((i) => i.name === container);
  if (!instance) return null;
  // A VM executor keeps its own rule (another brief): it is neither moved nor warned about.
  if (instance.type === "virtual-machine") return null;
  const effective = effectiveEgress(instance.expandedDevices, egressNames(forgeProject()));
  if (effective !== "strict") {
    // Not moved yet: said at every start, so that a container left on the old direct rule is never silent.
    ctx.err(`WARNING: ${container} ${effective === "open" ? "still has the old direct rule, from before every container went behind the proxy" : "has an eth0 that is neither the proxy rule nor the old direct one"}. ` +
      `Move it: forge egress <owner/repo> strict on the stopped container.`);
    return effective === "open" ? "open" : null;
  }
  await requireStrictIncus(ctx);
  const proxy = instances.find((i) => i.name === proxyInstance());
  if (!proxy) {
    ctx.err(`WARNING: ${proxyInstance()} is missing: ${container} starts without any egress. Run 'forge setup'.`);
  } else if (proxy.status !== "Running") {
    const r = await startInstance(ctx, proxyInstance());
    if (r.code !== 0) {
      ctx.err(`WARNING: could not start ${proxyInstance()} (${r.stderr.trim() || `exit code ${r.code}`}): ` +
        `${container} has no egress until it runs. Run 'forge setup'.`);
    }
  }
  return "strict";
}

// After the container runs: one behind the proxy re-applies the settings. A container still on the old
// direct rule is left as it is: it cannot reach the proxy, and nothing here gives or keeps a direct way out.
export async function egressAfterStart(ctx: Context, container: string, mode: EgressMode | null): Promise<void> {
  if (mode === "strict") await applyStrictSettings(ctx, container, currentPlan());
  if (mode !== null) await recordAddress(ctx, container);
}

// L'adresse du container, notée dans sa config (`user.forge.ipv4`) quand elle
// a changé : `forge egress log` s'en sert pour le nommer une fois arrêté
// (Incus 7.0.2 retire le bail DHCP d'un container arrêté). Au mieux : sans
// adresse encore, ou sur un échec, rien n'est noté.
export const ADDRESS_KEY = "user.forge.ipv4";
async function recordAddress(ctx: Context, container: string): Promise<void> {
  const found = (await listInstances(ctx)).find((i) => i.name === container);
  if (!found || found.ipv4.length === 0) return;
  const value = found.ipv4.join(",");
  if (found.config[ADDRESS_KEY] === value) return;
  await ctx.exec(incus("config", "set", container, `${ADDRESS_KEY}=${value}`));
}
