// `forge --version` : le commit et la date de ce poste, puis de chaque hôte installé (ou de celui
// que --host nomme), lus par `hello`. Un hôte d'avant les capacités n'a pas de date : il est dit ancien.
import type { Context } from "../../../../shared/src/system/context.ts";
import { askHello, ownStamp, stampText } from "../../services/host/capability.ts";
import { loadHosts, selectHost } from "../../services/host/state.ts";

export async function cmdVersion(ctx: Context, opts: { host?: string } = {}): Promise<number> {
  ctx.out(`forge ${stampText(await ownStamp(ctx))}`);
  const hosts = opts.host === undefined ? loadHosts() : [await selectHost(ctx, opts.host)];
  for (const host of hosts) {
    const read = await askHello(ctx, host);
    ctx.out(read.state === "answered" ? `${host.name}: forge ${stampText(read.stamp)}`
      : read.state === "old" ? `${host.name}: an older forge, which does not say its version: forge update --host ${host.name}`
      : `${host.name}: ${read.message}`);
  }
  return 0;
}
