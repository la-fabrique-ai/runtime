// forge attach <address> (T-40.2): this machine reaches a host another machine installed. It sends the host
// nothing but reads of the protocol (hello, project.read, briefs.list, brief.read): no playbook, no forge
// setup, no convergence, no write verb. What it writes is on this machine, and forge detach takes it away.
//
// Order: the questions (forge user, local name, key), then trust in the host's key (a certificate, else
// the fingerprint and a yes: services/install/host-key.ts) before anything is written, then the record, the
// alias, the first reads; a host that refuses the key or is no forge undoes what was written.
import { existsSync, lstatSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { userInfo } from "node:os";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printable, printableText } from "../../../../shared/src/safe-text/printable.ts";
import { isBriefPath, isSetName } from "../../../../shared/src/ticket/brief-links.ts";
import { hashFile } from "../../../../shared/src/workstation-api/briefs-archive.ts";
import { REPO_NAME } from "../../../../shared/src/config/project-config.ts";
import { chooseKey, githubAgent, keyLabel, listAgentKeys } from "../../services/install/keys.ts";
import { certifyingKey, fingerprintOf, pinKey, scanHostKey } from "../../services/install/host-key.ts";
import { plainAddress, trustAuthority } from "../../services/install/host-cert.ts";
import { forgeHome } from "../../services/install/paths.ts";
import { callHost } from "../../services/host/rpc-client.ts";
import { readBrief } from "../../services/host/reading.ts";
import { request } from "../../services/host/answered.ts";
import { forgeKeyPath, hostDir, knownHostsPath, loadHosts, saveHost, validHostName, type LaptopHost } from "../../services/host/state.ts";
import { openClone, originRefusal } from "../../services/git/clone.ts";
import { writeRecord } from "../../services/briefs/local.ts";
import { consoleDir, consoleReady, herdrAppSource, setUpConsole } from "../../services/herdr/console.ts";
import { printNextSteps, type NextAction } from "../../ui/next-steps.ts";
import { behindAction } from "../../services/host/behind.ts";
import { askHostName, INSTALL_STEPS, sshConfig } from "./install.ts";
import { forgetOnThisMachine, knownHostKeys } from "./remove.ts";

export const ATTACH_USAGE = "Usage: forge attach [<user>@]<address>";

const ADDRESS = /^[A-Za-z0-9][A-Za-z0-9.:-]*$/;
const USER_NAME = /^[a-z_][a-z0-9_-]*$/;
// A VM that lives on its own machine: nothing another machine could reach.
const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|::1|0\.0\.0\.0)$/i;

export type AttachDeps = { platform: NodeJS.Platform };

export async function cmdAttach(ctx: Context, target: string | undefined, deps: AttachDeps = { platform: process.platform }): Promise<number> {
  if (target === undefined) throw new ForgeError(`forge attach takes the address of a host that is already a forge.\n${ATTACH_USAGE}`);
  const at = target.lastIndexOf("@");
  const user = at === -1 ? undefined : target.slice(0, at);
  const address = at === -1 ? target : target.slice(at + 1);
  if (!ADDRESS.test(address) || (user !== undefined && !USER_NAME.test(user))) {
    throw new ForgeError(`${printable(target)} is not a host name or an IP address (with an optional forge user before it).\n${ATTACH_USAGE}`);
  }
  if (LOOPBACK.test(address)) {
    throw new ForgeError(`${address} is this machine: a Lima VM (forge-local) exists only on the machine that created it, another machine cannot reach it.`);
  }
  if (!plainAddress(address)) throw new ForgeError(`${address} is not a plain host name or address`);
  const known = loadHosts().find((h) => h.address.toLowerCase() === address.toLowerCase());
  if (known) throw new ForgeError(`${address} is already ${known.name} on this machine: forge detach ${known.name} first to attach it again.`);

  // 1. The questions. Nothing is written yet.
  const forgeUser = user ?? ((await ctx.prompt.ask(`Forge user name on ${address} (default ${userInfo().username})`))?.trim() || userInfo().username);
  if (!USER_NAME.test(forgeUser)) throw new ForgeError(`${forgeUser} is not a valid user name: lowercase letters, digits, _ and -`);
  const name = await askHostName(ctx);
  if (!validHostName(name)) throw new ForgeError(`${name} is not a valid host name`);
  const agent = await githubAgent(ctx);
  const keys = await listAgentKeys(ctx, agent);
  const key = await chooseKey(ctx, keys);
  const host: LaptopHost = {
    name, kind: "remote", address, port: 22, user: forgeUser, admin: "", adminKey: forgeKeyPath(name), exposure: "public",
    ...(agent ? { identityAgent: agent } : {}), attached: true, done: [],
  };

  // 2. Trust in the host's key, before anything is written.
  const authority = key.trim().split(/\s+/).slice(0, 2).join(" ");
  const basis = await trustBasis(ctx, host, key, keys);
  if (basis === null) return 1;

  // 3. What this machine keeps: the key, the record, the pinned key or the authority, the alias.
  mkdirSync(hostDir(name), { recursive: true, mode: 0o700 });
  writeFileSync(forgeKeyPath(name), `${key}\n`, { mode: 0o644 });
  mkdirSync(dirname(knownHostsPath()), { recursive: true, mode: 0o700 });
  if (basis.kind === "certificate") trustAuthority(host); else pinKey(host, basis.key);
  host.done = ["vm"];
  saveHost(host);
  try {
    await sshConfig(ctx, host);
    host.done = ["vm", "ssh"];
    saveHost(host);
    // 4. The first read says whether the host takes this key and is a forge.
    await firstRead(ctx, host, key);
  } catch (e) {
    await forgetOnThisMachine(ctx, host, [], knownHostKeys(host));
    throw e;
  }
  // Attached counts as installed wherever INSTALL_STEPS is tested (start, update, init).
  host.done = [...INSTALL_STEPS];
  saveHost(host);
  ctx.out(`${name}: attached (${basis.kind === "certificate" ? "its key is certified by your key" : "its key is pinned after your yes"}).`);

  // 5. The project, the clones, the briefs, the console: each read or asked, none written to the host.
  // Without a project the host refuses briefs.list: nothing to bring, attach goes on.
  if (await projectAndClones(ctx, host)) await briefs(ctx, host);
  await console_(ctx, deps.platform);
  const behind = await behindAction(ctx, host);
  const todo: NextAction[] = [{ todo: "see what the host holds", command: `forge tickets --host ${name}`, canWait: true }];
  if (behind) todo.unshift(behind);
  printNextSteps(ctx, todo);
  return 0;
}

type Basis = { kind: "certificate" } | { kind: "fingerprint"; key: string };

// A certificate OpenSSH accepts, else the fingerprint and a yes (a no, or no answer, writes nothing).
async function trustBasis(ctx: Context, host: LaptopHost, key: string, keys: string[]): Promise<Basis | null> {
  // Every key of the agent is asked, as forge install does; the one that certified the host must be the key chosen.
  const certified = await certifyingKey(ctx, host, keys);
  if (certified !== null) {
    const same = certified.key.trim().split(/\s+/).slice(0, 2).join(" ") === key.trim().split(/\s+/).slice(0, 2).join(" ");
    if (!same) {
      throw new ForgeError(`${host.address}'s key is certified by your key ${keyLabel(certified.key)}, not by ${keyLabel(key)}: ` +
        `run forge attach again and choose ${keyLabel(certified.key)}. Nothing was written.`);
    }
    if (certified.state === "expired") {
      throw new ForgeError(`${host.address}'s key is certified by your key ${keyLabel(key)}, but the certificate has expired. ` +
        `forge update on the machine that installed it signs a new one; run forge attach again after. Nothing was written.`);
    }
    return { kind: "certificate" };
  }
  const hostKey = await scanHostKey(ctx, host);
  if (hostKey === null) {
    throw new ForgeError(`${host.address} did not show an ed25519 host key: check the address, that the host is up, and that its SSH port is open from here.`);
  }
  const fingerprint = await fingerprintOf(ctx, hostKey);
  if (fingerprint === null) throw new ForgeError(`forge could not compute the fingerprint of ${host.address}'s key (ssh-keygen -l failed).`);
  ctx.out(`${host.address} has no certificate your key signed: its key cannot be checked here.`);
  ctx.out(`Its fingerprint is ${fingerprint}.`);
  ctx.out(`On the machine that installed it, forge hosts --fingerprint <name> shows the fingerprint it pinned: compare them.`);
  const yes = await ctx.prompt.confirm(`Is ${fingerprint} the fingerprint of ${host.address}, and pin it?`);
  if (yes === null) throw new ForgeError("nothing was written: forge asks before it pins a key, and got no answer.");
  if (!yes) {
    ctx.out("Nothing was written.");
    return null;
  }
  return { kind: "fingerprint", key: hostKey };
}

// hello, by the protocol: the host answers, or this key is refused, or it is no forge.
async function firstRead(ctx: Context, host: LaptopHost, key: string): Promise<void> {
  const a = await callHost(ctx, host, "hello", {});
  if (a.ok) return;
  const message = printableText(a.error.message);
  if (/permission denied/i.test(message)) {
    throw new ForgeError(`${host.address} refused your key ${keyLabel(key)}: attach uses the key the first machine installed with, in your SSH agent. ` +
      `Adding a second key to a host does not exist yet.\n${message}`);
  }
  if (a.error.code === "host-outdated") {
    throw new ForgeError(`${host.address} does not look like a forge host that this forge can read (${message})`);
  }
  throw new ForgeError(message);
}

// project.read, then where each repository's clone is on this machine.
async function projectAndClones(ctx: Context, host: LaptopHost): Promise<boolean> {
  const data = await request(ctx, host, "project.read", {});
  const repositories = data?.project?.repositories ?? {};
  const names = Object.keys(repositories).filter((n) => REPO_NAME.test(n));
  if (names.length === 0) {
    ctx.out(`${host.name} has no project yet: forge project --host ${host.name} describes it.`);
    return false;
  }
  const clones: Record<string, string> = {};
  for (const n of names) {
    const repo = printableText(repositories[n].repo);
    const answer = (await ctx.prompt.ask(`Your clone of ${n} (${repo}): its folder, or empty for not here`))?.trim() ?? "";
    if (answer === "") { ctx.out(`${n}: no clone on this machine.`); continue; }
    const dir = resolve(answer.startsWith("~/") ? join(forgeHome(), answer.slice(2)) : answer);
    try {
      const c = await openClone(ctx, dir);
      if (c.root !== dir || c.ownerRepo.toLowerCase() !== repositories[n].repo.toLowerCase()) {
        ctx.out(c.root === dir
          ? `${printable(dir)}: ${printableText(originRefusal(c, repositories[n].repo))}\n${n} has no clone here.`
          : `${printable(dir)} is not the top of a clone of ${repo}: ${n} has no clone here (forge project --host ${host.name} sets it).`);
        continue;
      }
      clones[n] = dir;
    } catch (e) {
      if (!(e instanceof ForgeError)) throw e;
      ctx.out(`${printable(dir)}: ${printableText(e.message)}. ${n} has no clone here.`);
    }
  }
  saveHost({ ...loadHosts().find((h) => h.name === host.name)!, project: { repositories: names }, ...(Object.keys(clones).length > 0 ? { clones } : {}) });
  return true;
}

// The brief set, read file by file by the protocol, into the folder the human chooses; a file that exists is kept.
async function briefs(ctx: Context, host: LaptopHost): Promise<void> {
  const listed = (await request(ctx, host, "briefs.list", {}))?.sets ?? [];
  const sets = listed.map((s) => s.set).filter(isSetName);
  if (sets.length === 0) return;
  let set = sets[0];
  if (sets.length > 1) {
    const i = await ctx.prompt.pick("Brief set to bring here", sets);
    if (i === null) return;
    set = sets[i - 1];
  }
  const answer = (await ctx.prompt.ask(`Folder for the brief set ${set} (default ${join(forgeHome(), "briefs", set)}), or - for none`))?.trim() ?? "";
  if (answer === "-") return;
  const folder = resolve(answer === "" ? join(forgeHome(), "briefs", set) : answer.startsWith("~/") ? join(forgeHome(), answer.slice(2)) : answer);
  const { reply } = await readBrief(ctx, host, set);
  if (!("files" in reply)) return;
  const written: Record<string, string> = {};
  for (const f of reply.files) {
    if (!isBriefPath(f.path)) continue;
    if (!f.text) { ctx.out(`  ${printable(f.path)}: not text, forge briefs pull brings it.`); continue; }
    const file = (await readBrief(ctx, host, `${set}/${f.path}`)).reply;
    if (!("path" in file) || file.text === null) continue;
    const local = join(folder, f.path);
    if (existsSync(local) || lstatSync(local, { throwIfNoEntry: false })?.isSymbolicLink()) { ctx.out(`  ${printable(f.path)}: already there, kept.`); continue; }
    mkdirSync(dirname(local), { recursive: true });
    const tmp = `${local}.forge-attach`;
    // wx: never through a file or a link that is already there.
    writeFileSync(tmp, file.text, { flag: "wx" });
    renameSync(tmp, local);
    written[f.path] = hashFile(local);
    ctx.out(`  ${printable(f.path)}`);
  }
  writeRecord(folder, { set, host: host.name, files: written });
  saveHost({ ...loadHosts().find((h) => h.name === host.name)!, briefs: { folder, set } });
  ctx.out(`${set}: ${Object.keys(written).length} file(s) written in ${folder}.`);
}

// The console, on macOS: offered after a yes, as forge init does.
async function console_(ctx: Context, platform: NodeJS.Platform): Promise<void> {
  if (platform !== "darwin" || consoleReady()) return;
  const source = herdrAppSource();
  if (source === null) { ctx.out("The console needs Herdr App in /Applications or ~/Applications (https://herdr.dev)."); return; }
  if ((await ctx.prompt.pick(`Set up the console, a separate Herdr App in ${consoleDir()} (a copy of ${source}; yours is not touched)?`, ["yes", "no"])) !== 1) return;
  await setUpConsole(ctx, source);
  ctx.out(`Console: set up in ${consoleDir()}; forge console opens it.`);
}
