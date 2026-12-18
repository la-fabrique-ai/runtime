// forge team relay-ready (hôte) : « ce dépôt est-il prêt pour le mode contributeur ? ». La demande
// (dépôt, branche, identifiant de l'App) arrive en JSON sur stdin ; la réponse est une ligne JSON avec
// les refus, chacun avec sa cause et son remède. Rien de la clé ni d'un jeton n'y passe.
import { ForgeError, readStdin, type Context } from "../../../../shared/src/system/context.ts";
import { describeAnswer, repositoryReady, type ServiceOptions } from "../../services/relay/ready.ts";
import type { TeamOptions } from "../../services/project/project.ts";

export async function relayReadyCommand(ctx: Context, args: string[], opts: TeamOptions & { service?: ServiceOptions }): Promise<number> {
  if (args.length !== 0) throw new ForgeError("forge team relay-ready reads its request on stdin: {\"repository\":\"<owner>/<name>\"}");
  let request: unknown;
  try { request = JSON.parse(await (opts.stdin ?? readStdin)()); } catch { throw new ForgeError("forge team relay-ready: the request is not JSON"); }
  const answer = await repositoryReady(ctx, request as never, opts.service);
  ctx.out(JSON.stringify({ version: 1, ...describeAnswer(answer) }));
  return 0;
}
