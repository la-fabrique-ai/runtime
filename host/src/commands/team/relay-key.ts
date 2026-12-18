// forge team relay-key (hôte) : la clé de l'App GitHub du mode contributeur, sur stdin, vers le
// conteneur relais. Jamais en argument, jamais dans un fichier de l'hôte, jamais dans un journal ni
// dans une réponse : la réponse dit seulement si la clé est installée. `relay-key check` ne lit pas
// stdin et dit si le conteneur relais tient une clé.
import { ForgeError, readStdin, type Context } from "../../../../shared/src/system/context.ts";
import { installKey, keyPresent } from "../../services/relay/relay.ts";
import type { TeamOptions } from "../../services/project/project.ts";

export async function relayKeyCommand(ctx: Context, args: string[], opts: TeamOptions): Promise<number> {
  if (args.length === 1 && args[0] === "check") {
    ctx.out(JSON.stringify({ version: 1, installed: await keyPresent(ctx) }));
    return 0;
  }
  if (args.length !== 0) throw new ForgeError("forge team relay-key reads the key on stdin: forge team relay-key < key.pem (or: forge team relay-key check)");
  await installKey(ctx, await (opts.stdin ?? readStdin)());
  ctx.out(JSON.stringify({ version: 1, installed: true }));
  return 0;
}
