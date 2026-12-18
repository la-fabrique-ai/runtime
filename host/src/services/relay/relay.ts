// The relay container (contributor mode, design 4.2 as amended by the maintainer): a container of its
// own, without an agent, a Claude token or any agent tool, the only place that holds the GitHub App's
// key. forge creates and converges it (`forge setup`, which warns and goes on if it cannot); Ansible never touches it. Its network is the
// relay ACL alone: the proxy's relay port, where a fixed rule lets GitHub through and nothing else
// (services/egress/proxy.ts). A broken relay only refuses: contributor mode stays unavailable.
//
// What it protects, and what it does not: the forge user of the host can read inside any container
// (incus), so this container is not a boundary against that user. It keeps the key out of reach of a
// forge program fooled by a text that came from a container (the container API, the orchestrator).
import { createPrivateKey } from "node:crypto";
import { ForgeError, mustSucceed, type Context } from "../../../../shared/src/system/context.ts";
import type { ProxyPlan } from "../../../../shared/src/system/ipv4.ts";
import { type Outcome } from "../incus/converge.ts";
import {
  configSet, configSetMany, deleteInstance, execArgv, incus, listInstances, pullText, startInstance, waitReady,
} from "../incus/incus.ts";
import { requireStrictIncus } from "../incus/host-contract.ts";
import { RELAY_PORT, RELAY_PROFILE, proxyInstance, relayInstance } from "../incus/objects.ts";

// Versions what the container is made of; bump it to replace every relay container on the next
// `forge setup`. The key is carried across (see convergeRelay). The image installs no package: its
// network reaches GitHub only, so there is no archive to install from; a later part that needs more
// (a runtime for its service) bumps the recipe and says how it provisions.
export const RELAY_RECIPE = 1;
export const RELAY_SOURCE_IMAGE = "images:ubuntu/26.04";
// Root's, mode 700 folder; the key is a mode 600 file in it.
export const RELAY_DIR = "/etc/forge-relay";
export const RELAY_KEY = `${RELAY_DIR}/app-key.pem`;
const RECIPE_KEY = "user.forge.relay_recipe";
// What a GitHub App key is: an RSA private key in PEM, a few KiB.
const KEY_MAX_BYTES = 16 * 1024;

export function relayEnv(plan: ProxyPlan): Record<string, string> {
  const url = `http://${plan.proxyAddress}:${RELAY_PORT}`;
  return { HTTP_PROXY: url, HTTPS_PROXY: url, http_proxy: url, https_proxy: url, NO_PROXY: "localhost,127.0.0.1,::1", no_proxy: "localhost,127.0.0.1,::1" };
}
const envConfig = (plan: ProxyPlan) => Object.fromEntries(Object.entries(relayEnv(plan)).map(([k, v]) => [`environment.${k}`, v]));

// The key goes in through the standard input of `incus exec`, never through argv: the shell script has
// the path as its only argument. umask 077 and a rename: no moment where the file is readable.
const WRITE_KEY = 'umask 077; cat > "$0.new" && mv "$0.new" "$0"';

async function writeKey(ctx: Context, pem: string): Promise<void> {
  const name = relayInstance();
  await mustSucceed("create the relay's key folder", execArgv(ctx, name, ["install", "-d", "-m", "700", "-o", "root", "-g", "root", RELAY_DIR]));
  // mustSucceed prints stderr only: `cat` and `mv` never echo what they read.
  await mustSucceed("write the key in the relay container", execArgv(ctx, name, ["sh", "-c", WRITE_KEY, RELAY_KEY], {}, { input: pem }));
}

async function create(ctx: Context, plan: ProxyPlan, key: string | null): Promise<void> {
  const name = relayInstance();
  const env = Object.entries(envConfig(plan)).flatMap(([k, v]) => ["-c", `${k}=${v}`]);
  await mustSucceed(`launch ${name}`, ctx.exec(incus("launch", RELAY_SOURCE_IMAGE, name, "--profile", RELAY_PROFILE, ...env)));
  try {
    await waitReady(ctx, name);
    await mustSucceed("create the relay's key folder", execArgv(ctx, name, ["install", "-d", "-m", "700", "-o", "root", "-g", "root", RELAY_DIR]));
    if (key !== null) await writeKey(ctx, key);
    // Last step: its absence marks an incomplete instance.
    await mustSucceed(`stamp ${name}`, configSet(ctx, name, RECIPE_KEY, String(RELAY_RECIPE)));
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    throw new ForgeError(`${e.message}\nThe incomplete ${name} instance is left in place for debugging; the next forge setup replaces it.`);
  }
}

const sameNic = (a: Record<string, string> = {}, b: Record<string, string>) => {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
};

// `nic` is the desired full eth0 (the profile's). A missing, incomplete, older or differently wired
// relay is recreated; a key it held is read from the old one into memory and written into the new
// one, never to a file of the host and never to a log.
export async function convergeRelay(
  ctx: Context, args: { plan: ProxyPlan; nic: Record<string, string> },
): Promise<{ outcome: Outcome }> {
  const { plan, nic } = args;
  const name = relayInstance();
  const inst = (await listInstances(ctx)).find((i) => i.name === name);
  const recipe = inst?.config[RECIPE_KEY];
  if (!inst || recipe !== String(RELAY_RECIPE) || !sameNic(inst.expandedDevices.eth0, nic)) {
    let key: string | null = null;
    if (inst) {
      if (inst.status !== "Running") await mustSucceed(`start ${name}`, startInstance(ctx, name));
      key = await pullText(ctx, name, RELAY_KEY);
      // A key that is there but could not be read is never thrown away: the human re-sends it
      // knowingly, forge does not lose it on a failed read.
      if (key === null && (await execArgv(ctx, name, ["test", "-e", RELAY_KEY])).code === 0) {
        throw new ForgeError(`${name} holds a key that could not be read: it is not replaced. Run forge setup again; if it persists, inspect it with incus.`);
      }
      await mustSucceed(`delete ${name}`, deleteInstance(ctx, name));
    }
    await create(ctx, plan, key);
    return { outcome: inst && recipe !== undefined ? "updated" : "created" };
  }
  let changed = false;
  if (inst.status !== "Running") {
    await mustSucceed(`start ${name}`, startInstance(ctx, name));
    await waitReady(ctx, name);
    changed = true;
  }
  // The proxy moved (another bridge address): the relay's variables follow.
  const wanted = envConfig(plan);
  const differing = Object.fromEntries(Object.entries(wanted).filter(([k, v]) => inst.config[k] !== v));
  if (Object.keys(differing).length > 0) {
    await mustSucceed(`setting the proxy environment of ${name}`, configSetMany(ctx, name, differing));
    changed = true;
  }
  return { outcome: changed ? "updated" : "unchanged" };
}

// What a command that needs the relay checks first: strict-capable Incus (no open fallback: a host
// without forge-proxy refuses contributor mode), a finished proxy, a finished relay, running.
export async function requireRelay(ctx: Context): Promise<string> {
  try {
    await requireStrictIncus(ctx);
  } catch (e) {
    throw new ForgeError(`contributor mode needs forge-proxy, and this host cannot run it: ${(e as Error).message} ` +
      "There is no open-egress fallback for the relay container: update Incus, then run forge setup.");
  }
  const instances = await listInstances(ctx);
  const proxy = instances.find((i) => i.name === proxyInstance());
  if (!proxy || !proxy.config["user.forge.proxy_recipe"]) {
    throw new ForgeError(`${proxyInstance()} does not exist or is incomplete: run forge setup.`);
  }
  const name = relayInstance();
  const relay = instances.find((i) => i.name === name);
  if (!relay || relay.config[RECIPE_KEY] !== String(RELAY_RECIPE)) {
    throw new ForgeError(`the relay container ${name} does not exist or is incomplete: run forge setup.`);
  }
  if (relay.status !== "Running") {
    await mustSucceed(`start ${name}`, startInstance(ctx, name));
    await waitReady(ctx, name);
  }
  return name;
}

// A GitHub App key is an RSA private key. Checked by parsing it, never by printing it: an error says
// what is wrong, not what was read.
export function checkKey(pem: string): void {
  if (Buffer.byteLength(pem) > KEY_MAX_BYTES) throw new ForgeError("this is not a GitHub App key: it is far too large for one");
  // One PEM block and nothing around it.
  if (!/^-----BEGIN [A-Z ]*PRIVATE KEY-----[A-Za-z0-9+/=\s]*-----END [A-Z ]*PRIVATE KEY-----\s*$/.test(pem)) {
    throw new ForgeError("this is not a private key in PEM form: send the .pem file GitHub downloaded when the key was generated");
  }
  let type: string | undefined;
  try {
    type = createPrivateKey(pem).asymmetricKeyType;
  } catch {
    throw new ForgeError("this is not a private key in PEM form: send the .pem file GitHub downloaded when the key was generated");
  }
  if (type !== "rsa") throw new ForgeError("this is not an RSA private key: GitHub App keys are RSA");
}

// Puts the key in the relay container (replacing the one there). Nothing of the key is returned,
// logged or put in an error.
export async function installKey(ctx: Context, pem: string): Promise<void> {
  checkKey(pem);
  await requireRelay(ctx);
  await writeKey(ctx, pem);
}

// Erases the key and the App's id from the relay container (removing contributor mode). Whatever is
// there goes, the folder stays; nothing is read or returned. Revoking the key on GitHub stays the human's.
export async function removeKey(ctx: Context): Promise<void> {
  const name = await requireRelay(ctx);
  await mustSucceed("erase the key from the relay container", execArgv(ctx, name, ["rm", "-f", RELAY_KEY, `${RELAY_KEY}.new`, `${RELAY_DIR}/app-id`, `${RELAY_DIR}/app-id.new`]));
  if ((await execArgv(ctx, name, ["test", "-e", RELAY_KEY])).code === 0) throw new ForgeError("the key is still in the relay container after the erase: inspect it with incus");
}

// Whether the relay holds a key: the answer only, never its content.
export async function keyPresent(ctx: Context): Promise<boolean> {
  const name = await requireRelay(ctx);
  return (await execArgv(ctx, name, ["test", "-s", RELAY_KEY])).code === 0;
}

