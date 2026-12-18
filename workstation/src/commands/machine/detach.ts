// forge detach <name> (T-40.2): takes from this machine what forge wrote for a host (forge attach, or forge
// install), after a yes, and touches nothing on the host: no verb is sent, no command runs there. The
// host's work stays where it is. A Lima VM is not deleted (forge remove does that), and the human's own
// folders (the clones, the briefs folder) are never touched.
import { existsSync } from "node:fs";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { stateHasResources, tofuStatePath } from "../../services/install/cloud.ts";
import { forgeMachines } from "../../services/herdr/machines.ts";
import { forgeSshConfigPath } from "../../services/install/ssh-config.ts";
import { hostDir, knownHostsPath, loadHosts, type LaptopHost } from "../../services/host/state.ts";
import { forgetOnThisMachine, knownHostKeys } from "./remove.ts";

export const DETACH_USAGE = "Usage: forge detach <name>";

export async function cmdDetach(ctx: Context, name: string | undefined): Promise<number> {
  if (name === undefined) throw new ForgeError(`forge detach takes the name of a host on this machine.\n${DETACH_USAGE}`);
  const host: LaptopHost | undefined = loadHosts().find((h) => h.name === name);
  if (host === undefined) {
    const names = loadHosts().map((h) => h.name).join(", ") || "none";
    throw new ForgeError(`unknown host ${name}: the hosts of this machine are ${names}`);
  }
  // A cloud host's folder holds the OpenTofu state of its AWS resources: without it they would be orphaned.
  if (host.kind === "cloud" && stateHasResources(host.name)) {
    ctx.err(`${host.name} is a cloud host: its folder holds the OpenTofu state of its AWS resources (${tofuStatePath(host.name)}). ` +
      `forge cloud destroy --host ${host.name} destroys them; then run forge detach ${host.name} again.`);
    return 1;
  }
  let machines: string[] = [];
  let machinesNote = "";
  try {
    machines = await forgeMachines(ctx, host);
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    machinesNote = `Herdr App's machines: not read (${e.message}), none removed`;
  }
  const keys = knownHostKeys(host);
  ctx.out(`forge detach removes, on this machine:`);
  ctx.out(`  ${hostDir(host.name)}: its key and what forge kept for it`);
  ctx.out(`  its record in forge's list of hosts (its clones and briefs folder, as paths: the folders stay)`);
  if (existsSync(forgeSshConfigPath())) ctx.out(`  its block in ${forgeSshConfigPath()} (the alias ${host.name})`);
  if (existsSync(knownHostsPath())) ctx.out(`  its keys in ${knownHostsPath()} (${keys.join(", ")}), and the authority forge trusted for it`);
  for (const m of machines) ctx.out(`  the Herdr App machine ${m}`);
  if (machinesNote) ctx.out(`  ${machinesNote}`);
  ctx.out(`  nothing on ${host.name} itself${host.kind === "lima" ? ": its Lima VM stays (forge remove deletes it)" : ""}`);
  const yes = await ctx.prompt.confirm(`Detach ${host.name} from this machine?`);
  if (yes === null) throw new ForgeError(`nothing was removed: forge asks before it detaches, and got no answer.\n${DETACH_USAGE}`);
  if (!yes) {
    ctx.out(`${host.name} stays attached: nothing was removed.`);
    return 1;
  }
  await forgetOnThisMachine(ctx, host, machines, keys);
  ctx.out(`${host.name} is detached from this machine; the host itself was not changed.`);
  return 0;
}
