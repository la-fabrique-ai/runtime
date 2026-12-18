// forge team contributor (hôte) : le réglage « mode contributeur » d'un dépôt, la demande en JSON sur
// stdin (jamais en argument). La réponse est une ligne JSON : ce qui a changé, les refus de « prêt ? »
// avec cause et remède, ou les tickets qui retiennent la bascule. Rien de la clé n'y passe.
import { ForgeError, readStdin, type Context } from "../../../../shared/src/system/context.ts";
import { configPath } from "../../services/config/paths.ts";
import { contributorSetting, parseContributorRequest } from "../../services/relay/contributor.ts";
import type { ServiceOptions } from "../../services/relay/ready.ts";
import type { TeamOptions } from "../../services/project/project.ts";

export async function contributorCommand(ctx: Context, args: string[], opts: TeamOptions & { service?: ServiceOptions }): Promise<number> {
  if (args.length !== 0) throw new ForgeError('forge team contributor reads its request on stdin: {"action":"on","repository":"<name>"}');
  const req = parseContributorRequest(await (opts.stdin ?? readStdin)());
  ctx.out(JSON.stringify(await contributorSetting(ctx, configPath(), req, { service: opts.service })));
  return 0;
}
