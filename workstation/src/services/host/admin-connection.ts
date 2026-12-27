// The admin account's connection to a machine (the host), opened by forge
// itself, once, before the playbook, and reused by the playbook and by every call of forge to the
// admin account until the install ends, where it is closed.
//
// Why: every new connection signs, and a hardware key asks for a touch at each signature. Ansible
// closes its own connections after 60 s without activity, and each `ssh` forge ran as the admin
// opened one of its own. Here the touch is asked once, in front of a message that says so.
//
// Ansible is told through its environment (ANSIBLE_SSH_ARGS), not the inventory, which is written
// once: the inventory never knows where this machine's sockets are. The master is opened without the
// agent (adminSsh says ForwardAgent=no), and with a ControlPersist that ends it on its own if forge
// died before closing it: an interrupted install leaves nothing open for more than an hour.
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { shellQuote } from "../../../../shared/src/safe-text/shell.ts";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { sshOption } from "../install/ssh-config.ts";
import { spawnMaster } from "./connection.ts";
import { adminControlPath, adminSsh, banHint, HostUnreachable } from "./remote.ts";
import type { LaptopHost } from "./state.ts";

const PERSIST = "1h";

// A Lima VM's admin key is a file Lima made, with no touch to save: it keeps its own connections.
export const usesAdminConnection = (host: LaptopHost): boolean => host.kind !== "lima";

// A public key line whose comment names a card (OpenPGP card, ssh-add -L prints `cardno:…`).
export const keyOnCard = (key: string): boolean => /\bcardno:/i.test(key);

const opened = new Map<string, { host: LaptopHost; address: string }>();
const opening = new Map<string, Promise<void>>();

// For the tests: nothing opened or opening is remembered.
export function forgetAdminConnections(): void {
  opened.clear();
  opening.clear();
}

async function masterAnswers(ctx: Context, host: LaptopHost, address: string): Promise<boolean> {
  const control = adminControlPath(host, address);
  return (await ctx.exec(["ssh", "-o", sshOption("ControlPath", control), "-O", "check", `${host.admin}@${address}`])).code === 0;
}

async function open(ctx: Context, host: LaptopHost, address: string): Promise<void> {
  const control = adminControlPath(host, address);
  if (await masterAnswers(ctx, host, address)) return;
  // A socket nobody answers on (a master that died) would make adminSsh reuse it: away first.
  rmSync(control, { force: true });
  // The sockets' directory exists before the alias's connection ever opened (a first install).
  mkdirSync(dirname(control), { recursive: true, mode: 0o700 });
  ctx.out(`Opening the admin connection to ${host.admin}@${address}: if your key asks for a PIN or a touch, give it now. This is the only one this install asks for.`);
  await spawnMaster(
    ctx,
    adminSsh(host, address, ["-o", "ControlMaster=yes", "-o", sshOption("ControlPath", control), "-o", `ControlPersist=${PERSIST}`, "-fN"], []),
    host.name,
    (code, stderr) => code === 255
      ? new HostUnreachable(`ssh ${host.admin}@${address} failed (exit code 255): ${address} did not answer, or refused the admin's key; check the address, the admin account and its key${banHint(host, stderr)}`)
      : new ForgeError(`ssh ${host.admin}@${address} failed (exit code ${code}): check the address, the admin account and its key`),
  );
  if (!(await masterAnswers(ctx, host, address))) {
    throw new ForgeError(`the admin connection to ${address} opened but does not answer: ssh -O check ${host.admin}@${address} fails`);
  }
}

// Open when this returns; one open per machine and process (a second call waits for the first).
// A failed open is tried again by the next call.
export function ensureAdminConnection(ctx: Context, host: LaptopHost, address: string): Promise<void> {
  if (!usesAdminConnection(host)) return Promise.resolve();
  const key = adminControlPath(host, address);
  const known = opening.get(key);
  if (known) return known;
  const p = open(ctx, host, address).then(() => { opened.set(key, { host, address }); }).catch((e) => { opening.delete(key); throw e; });
  opening.set(key, p);
  return p;
}

// What Ansible runs ssh with: its usual -C and master, never the agent (should the socket be missing and Ansible open a master of its own), and the socket forge opened (ssh_args that name
// a ControlPath make Ansible's own control_path setting unused).
export function ansibleSshEnv(host: LaptopHost, address: string): Record<string, string> {
  if (!usesAdminConnection(host)) return {};
  const control = adminControlPath(host, address);
  return { ANSIBLE_SSH_ARGS: `-C -o ForwardAgent=no -o ControlMaster=auto -o ControlPersist=${PERSIST} -o ${shellQuote(sshOption("ControlPath", control))}` };
}

// Closes every admin connection this process opened (ssh -O exit); one already gone is not an error.
export async function closeAdminConnections(ctx: Context): Promise<void> {
  const all = [...opened.entries()];
  opened.clear();
  opening.clear();
  for (const [control, { host, address }] of all) {
    await ctx.exec(["ssh", "-o", sshOption("ControlPath", control), "-O", "exit", `${host.admin}@${address}`]);
    if (existsSync(control)) rmSync(control, { force: true });
  }
}
