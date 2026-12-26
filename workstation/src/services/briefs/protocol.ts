// Les briefs par le protocole (T-160) : le retrait (`briefs.remove`), l'accusé de réception (`briefs.sent`) et la lecture des numéros
// (`briefs.versions`) passent par le verbe quand l'hôte annonce la capacité `briefs.protocol` et rend le verbe dans hello ; sinon, ou
// quand hello ne répond pas, la commande de l'hôte par SSH, comme avant. L'envoi et la réception d'un jeu (l'archive) n'y passent jamais.
import type { Context } from "../../../../shared/src/system/context.ts";
import type { VerbName } from "../../../../shared/src/workstation-api/verbs.ts";
import { askHello, hostHas, hostHasVerb } from "../host/capability.ts";
import type { LaptopHost } from "../host/state.ts";

// hello est lu une fois par commande et par hôte.
const asked = new WeakMap<Context, Map<string, Promise<{ capabilities: readonly string[]; verbs: readonly string[] } | null>>>();

export async function hostHasBriefsVerb(ctx: Context, host: LaptopHost, verb: VerbName): Promise<boolean> {
  const byHost = asked.get(ctx) ?? new Map();
  asked.set(ctx, byHost);
  let p = byHost.get(host.name);
  if (p === undefined) {
    p = askHello(ctx, host).then((h) => h.state === "answered" ? { capabilities: h.capabilities, verbs: h.verbs } : null, () => null);
    byHost.set(host.name, p);
  }
  const hello = await p;
  return hello !== null && hostHas(hello, "briefs.protocol") && hostHasVerb(hello, verb);
}
