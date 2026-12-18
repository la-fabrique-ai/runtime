// forge remove (first install, §6.2, décision 64) : désinstalle une machine de
// la machine de dev. La VM Lima d'un hôte local est supprimée ; pour tout hôte,
// son dossier, son bloc SSH, ses clés dans le known_hosts de forge et ses
// machines Herdr App. Une machine distante n'est jamais modifiée : ce que forge
// y a installé est dit, pas défait. Rien n'est supprimé sans une question qui
// montre ce qui le sera ; du travail rendu et pas récupéré bloque.
import { existsSync, rmSync } from "node:fs";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { stateHasResources, tofuStatePath } from "../../services/install/cloud.ts";
import { forgetHostKeys, HOST_KEY_ALIAS, limaInstance } from "../../services/install/lima.ts";
import { forgeMachines, removeMachine } from "../../services/herdr/machines.ts";
import { readTickets, Unreachable } from "../../services/host/reading.ts";
import { forgeSshConfigPath, rewriteForgeSshConfig } from "../../services/install/ssh-config.ts";
import { forgetHost, hostDir, knownHostsPath, selectHost, type LaptopHost } from "../../services/host/state.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { distrustAuthority } from "../../services/install/host-cert.ts";

export const REMOVE_USAGE = "Usage: forge remove [--host <name>] [--force]";

export type RemoveOptions = { host?: string; force?: boolean };

// removed : fait ; kept : non à la question ; refused : du travail pas
// récupéré, ou un refus de l'hôte ; unreachable : l'hôte ne répond pas.
export type Removal = "removed" | "kept" | "refused" | "unreachable";

export async function cmdRemove(ctx: Context, opts: RemoveOptions = {}): Promise<number> {
  const host = await selectHost(ctx, opts.host);
  const r = await removeHost(ctx, host, { force: opts.force === true });
  return r === "removed" ? 0 : r === "unreachable" ? 2 : 1;
}

// Ce qui serait perdu : les tickets ni done ni cancelled qui ont une sous-tâche
// done ou in-dev. null : on ne peut pas savoir (l'hôte ne répond pas).
type AtRisk = { tickets: { id: string; title: string }[] } | { unknown: string; unreachable: boolean };

async function atRisk(ctx: Context, host: LaptopHost): Promise<AtRisk> {
  // Un hôte sans forge setup n'a pas d'équipe, un hôte cloud pas de projet.
  if (host.kind === "cloud" || !host.done.includes("setup")) return { tickets: [] };
  try {
    const { reply } = await readTickets(ctx, host, []);
    const tickets = reply.tickets.filter((t) => t.status !== "done" && t.status !== "cancelled" &&
      (t.subtasks.done > 0 || t.subtasks.inDev > 0));
    // Un nom lu de l'hôte est vérifié avant d'entrer dans une commande proposée.
    const bad = tickets.find((t) => !isTicketId(t.id));
    if (bad) return { unknown: `${host.name} answered a ticket id that is not one (${printableText(bad.id)})`, unreachable: false };
    return { tickets: tickets.map((t) => ({ id: t.id, title: printableText(t.title) })) };
  } catch (e) {
    if (e instanceof Unreachable) return { unknown: printableText(e.message), unreachable: true };
    if (!(e instanceof ForgeError)) throw e;
    // Un hôte sans projet n'a pas de ticket.
    if (/no project (in |on this host)/.test(e.message)) return { tickets: [] };
    return { unknown: printableText(e.message), unreachable: false };
  }
}

// `usage` : celui de la commande qui l'appelle (remove ou destroy), dit quand la question reste sans réponse.
export async function removeHost(ctx: Context, host: LaptopHost, opts: { force: boolean; usage?: string }): Promise<Removal> {
  const noAnswer = (): ForgeError =>
    new ForgeError(`nothing was removed: forge asks before deleting, and got no answer.\n${opts.usage ?? REMOVE_USAGE}`);
  // Le dossier d'un hôte cloud porte l'état OpenTofu de ses ressources AWS :
  // sans lui, elles resteraient orphelines. forge cloud destroy les détruit.
  if (host.kind === "cloud" && stateHasResources(host.name)) {
    ctx.err(`${host.name} is a cloud host: its folder holds the OpenTofu state of its AWS resources (${tofuStatePath(host.name)}), ` +
      `which would be left without it. forge cloud destroy --host ${host.name} destroys them; then run forge remove --host ${host.name} again.`);
    return "refused";
  }

  // 1-2. Ce qui serait perdu.
  const risk = await atRisk(ctx, host);
  if ("unknown" in risk) {
    const why = `${host.name}: forge cannot tell whether work was left there (${risk.unknown})`;
    if (!opts.force) {
      ctx.err(`${why}. Start it or check it, then run forge remove --host ${host.name} again; --force removes it without knowing.`);
      return risk.unreachable ? "unreachable" : "refused";
    }
    const go = await ctx.prompt.confirm(`${why}. Remove it anyway?`);
    if (go === null) throw noAnswer();
    if (!go) return "kept";
  } else if (risk.tickets.length > 0) {
    const names = risk.tickets.map((t) => `${t.id} (${t.title})`).join(", ");
    if (!opts.force) {
      throw new ForgeError(
        `${host.name} holds work not fetched: ${names}. forge remove reads the tickets on ${host.name}, not what your clone has: ` +
        `the refusal stays after a fetch. forge fetch ${risk.tickets[0].id} brings a ticket's work to your clone (one fetch per ticket); ` +
        `then forge remove --host ${host.name} --force removes the host.`,
      );
    }
    const go = await ctx.prompt.confirm(`${host.name} holds work not fetched: ${names}. Remove it anyway, and lose that work?`);
    if (go === null) throw noAnswer();
    if (!go) return "kept";
  }

  // 3. La liste de ce qui sera supprimé, puis la question.
  const vm = host.kind === "lima" ? await limaInstance(ctx, host.name) : null;
  let machines: string[] = [];
  let machinesNote = "";
  try {
    machines = await forgeMachines(ctx, host);
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    machinesNote = `Herdr App's machines: not read (${e.message}), none removed`;
  }
  const keys = knownHostKeys(host);
  ctx.out(`forge remove deletes, on this machine:`);
  if (vm) ctx.out(`  the Lima VM ${host.name}, its disk and everything in it (limactl delete --force ${host.name})`);
  ctx.out(`  ${hostDir(host.name)}: its inventory and key`);
  ctx.out(`  its record in forge's list of hosts`);
  if (existsSync(forgeSshConfigPath())) ctx.out(`  its block in ${forgeSshConfigPath()} (the alias ${host.name})`);
  if (existsSync(knownHostsPath())) ctx.out(`  its keys in ${knownHostsPath()} (${keys.join(", ")})`);
  for (const m of machines) ctx.out(`  the Herdr App machine ${m}`);
  if (machinesNote) ctx.out(`  ${machinesNote}`);
  if (host.kind !== "lima") ctx.out(`  nothing on ${host.name} itself`);
  const yes = await ctx.prompt.confirm(`Remove ${host.name} from this machine?`);
  if (yes === null) throw noAnswer();
  if (!yes) {
    ctx.out(`${host.name} is kept: nothing was removed.`);
    return "kept";
  }

  // La VM d'abord : si elle résiste, rien d'autre n'est oublié.
  if (vm) {
    const r = await ctx.exec(["limactl", "delete", "--force", host.name]);
    if (r.code !== 0) throw new ForgeError(`limactl delete ${host.name} failed: ${r.stderr.trim() || `exit code ${r.code}`}`);
  }
  await forgetOnThisMachine(ctx, host, machines, keys);
  ctx.out(`${host.name} is removed from this machine.`);
  // 4. Une machine distante reste telle quelle.
  // Un playbook qui n'a jamais tourné n'a rien installé (recette #236).
  if (host.kind !== "lima") {
    ctx.out(host.done.includes("playbook")
      ? `${host.name} itself was not changed. forge installed there: ${installedThere(host)}.`
      : `${host.name} itself was not changed: forge's playbook never ran there.`);
  }
  return "removed";
}

// Ce que forge a écrit sur cette machine pour un hôte, et rien sur l'hôte : ses machines Herdr App, sa connexion
// partagée, ses clés et sa ligne d'autorité dans le known_hosts de forge, son dossier, son enregistrement, son
// bloc SSH. Partagé par remove et detach.
export async function forgetOnThisMachine(ctx: Context, host: LaptopHost, machines: string[], keys: string[]): Promise<void> {
  for (const m of machines) await removeMachine(ctx, m);
  // La connexion partagée (ControlMaster) vivrait jusqu'à son ControlPersist :
  // fermée tant que l'alias la nomme. Aucune ouverte n'est pas une erreur.
  if (existsSync(forgeSshConfigPath())) await ctx.exec(["ssh", "-F", forgeSshConfigPath(), "-O", "exit", host.name]);
  await forgetHostKeys(ctx, keys);
  distrustAuthority(host.name);
  rmSync(hostDir(host.name), { recursive: true, force: true });
  forgetHost(host.name);
  if (existsSync(forgeSshConfigPath())) rewriteForgeSshConfig();
}

// Les noms sous lesquels ssh a pu garder les clés de l'hôte dans le known_hosts de forge.
export function knownHostKeys(host: LaptopHost): string[] {
  const keys = [host.name, host.port === 22 ? host.address : `[${host.address}]:${host.port}`];
  if (host.kind === "lima") keys.push(HOST_KEY_ALIAS);
  if (host.relayAddress) keys.push(host.relayAddress);
  return keys.filter((k) => k !== "");
}

function installedThere(host: LaptopHost): string {
  return [
    `the forge user ${host.user} and its home`, "forge under /opt/agent-forge", "Incus and its agent-forge project and containers",
    "the nftables table inet forge_host", ...(host.exposure === "local" ? [] : ["fail2ban"]), "the SSH hardening",
  ].join(", ");
}
