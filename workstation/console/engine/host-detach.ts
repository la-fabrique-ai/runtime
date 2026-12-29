// T-211.1 (critical file: it takes a host off this machine): the Hosts page's « Détacher ». The question was asked by the page; this function asks none. It refuses on its own a host that is not
// attached from another machine, and a Lima VM, then does what `forge detach` does once it has its yes: `forgetOnThisMachine` (the same function, no command is run). Nothing is sent to the
// host; its work, the clones and the briefs folder stay. It rolls into no refusal of `forge remove`: an installed host is removed from the terminal.
import { createContext, ForgeError } from "../../../shared/src/system/context.ts";
import { forgetOnThisMachine, knownHostKeys } from "../../src/commands/machine/remove.ts";
import { forgeMachines } from "../../src/services/herdr/machines.ts";
import { loadHosts, validHostName } from "../../src/services/host/state.ts";
import { CommandError, type Results } from "./contract.ts";
import { readHostsState } from "./hosts-state.ts";

export async function detachHost(home: string, hostName: unknown, bin: string): Promise<Results["hosts.detach"]> {
  const host = typeof hostName === "string" && validHostName(hostName) ? loadHosts().find((h) => h.name === hostName) : undefined;
  if (host === undefined) throw new CommandError("Hôte inconnu.");
  if (host.kind === "lima") throw new CommandError("Une VM Lima ne se détache pas : « forge remove » la supprime.");
  if (host.attached !== true) throw new CommandError("Cet hôte n’est pas un hôte attaché : il a été installé depuis ce poste, « forge remove » le supprime.");
  const ctx = createContext();
  let machines: string[] = [];
  try { machines = await forgeMachines(ctx, host); } catch (e) { if (!(e instanceof ForgeError)) throw e; } // as `forge detach`: Herdr App's machines not read, none removed
  try { await forgetOnThisMachine(ctx, host, machines, knownHostKeys(host)); } catch (e) {
    if (e instanceof ForgeError) throw new CommandError("Le détachement n’a pas pu aller jusqu’au bout sur ce poste : relancez-le, ou « forge detach » dans un terminal.");
    throw e;
  }
  return { host: host.name, hosts: await readHostsState(home, [], undefined, bin) };
}
