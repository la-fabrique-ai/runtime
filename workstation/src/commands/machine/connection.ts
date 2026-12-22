// `forge connection open|close [--host <name>]`, on the human's machine: the shared SSH
// connection to the forge host(s), opened once and without the SSH agent before anything else
// reaches them (the console's launcher calls it), or closed (the launcher, when no console of its
// installation runs any more). Without --host, every installed host. It also brings the alias up
// to date: a host installed by an earlier forge gets `ForwardAgent no` here, no reinstall needed,
// and the connections opened under the old alias are closed first.
import type { Context } from "../../../../shared/src/system/context.ts";
import { UsageError } from "../../../../shared/src/workstation-api/envelope.ts";
import { closeConnection, ensureConnection } from "../../services/host/connection.ts";
import { loadHosts, selectHost, type LaptopHost } from "../../services/host/state.ts";
import { forgeSshConfigDefines, refreshForgeSshConfig } from "../../services/install/ssh-config.ts";

// The hosts that have an alias: the wanted one, or all.
export async function aliasedHosts(ctx: Context, wanted?: string): Promise<LaptopHost[]> {
  const hosts = wanted === undefined ? loadHosts() : [await selectHost(ctx, wanted)];
  return hosts.filter((h) => forgeSshConfigDefines(h.name));
}

// Alias up to date, then the connections open. This is the human's gesture (T-130): a host that waits for
// them (services/host/human-wait.ts) gets the one request, and waits again if it fails the same way. Old connections closed when the alias changed.
export async function openConnections(ctx: Context, wanted?: string): Promise<void> {
  const before = await aliasedHosts(ctx, wanted);
  if (refreshForgeSshConfig()) for (const h of before) await closeConnection(ctx, h);
  for (const h of await aliasedHosts(ctx, wanted)) await ensureConnection(ctx, h, { lift: true });
}

export async function cmdConnection(ctx: Context, args: string[], opts: { host?: string }): Promise<number> {
  const [verb, extra] = args;
  if ((verb !== "open" && verb !== "close") || extra !== undefined) throw new UsageError("usage: forge connection open|close [--host <name>]");
  if (verb === "open") await openConnections(ctx, opts.host);
  else for (const h of await aliasedHosts(ctx, opts.host)) await closeConnection(ctx, h);
  return 0;
}
