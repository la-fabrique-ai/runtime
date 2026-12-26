// forge team shipped-tips (hôte) : le dernier sommet signé que l'hôte garde pour chaque branche nommée (T-182).
// Les branches arrivent sur stdin, un tableau JSON de `agent/<sous-tâche>` ; la réponse est une ligne JSON
// {tips: {<branche>: {tip, at}}} qui ne porte que les branches que l'hôte connaît. Lancé par SSH, au canal de l'humain :
// aucun conteneur, ni le Pilote, ni l'orchestrateur n'a de verbe qui le lise (voir services/git/shipped-tips.ts).
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError, readStdin } from "../../../../shared/src/system/context.ts";
import type { TeamOptions } from "../../services/project/project.ts";
import { parseBranchList, readShippedTips } from "../../services/git/shipped-tips.ts";

export async function shippedTipsCommand(ctx: Context, opts: TeamOptions): Promise<number> {
  let v: unknown;
  try {
    v = JSON.parse(await (opts.stdin ?? readStdin)());
  } catch {
    v = null;
  }
  const branches = parseBranchList(v);
  if (branches === null) throw new ForgeError("forge team shipped-tips reads a JSON array of agent/<sub-task> branches on stdin");
  ctx.out(JSON.stringify({ tips: readShippedTips(branches) }));
  return 0;
}
