// Le verbe `briefs.columns` : des valeurs de colonne d'un brief rangé dans une base du Studio, par le canal réservé.
// L'hôte ne parle pas au Studio : l'orchestrateur, qui a le jeton, écrit, et rend ce que le Studio en a dit.
import type { Context } from "../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../shared/src/config/project-config.ts";
import { isBriefPath, isSetName } from "../../../shared/src/ticket/brief-links.ts";
import { columnValuesProblem } from "../../../shared/src/ticket/studio-columns.ts";
import { RpcError } from "../../../shared/src/workstation-api/envelope.ts";
import type { Params, Result } from "../../../shared/src/workstation-api/verbs.ts";
import { humanCall } from "./control.ts";

const names = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const replacedList = (v: unknown): v is { column: string; value: string }[] =>
  Array.isArray(v) && v.every((x) => typeof x?.column === "string" && typeof x.value === "string");

export async function writeColumns(ctx: Context, p: ProjectConfig, params: Params<"briefs.columns">): Promise<Result<"briefs.columns">> {
  const { set, path, values, expect } = params;
  if (!isSetName(set) || !isBriefPath(path)) throw new RpcError("usage", "not a file of a brief set");
  const wrong = columnValuesProblem(values);
  if (wrong !== null) throw new RpcError("usage", wrong);
  if ((p.briefs.studio?.set ?? p.tickets.studio?.briefs?.set) !== set) {
    throw new RpcError("refused", `${set} is not kept in step with Le Studio (project.briefs.studio): its briefs have no columns`);
  }
  const reply = await humanCall(ctx, { op: "brief-columns", set, path, values, ...(expect !== undefined && { expect }) });
  if (!names(reply.columns) || !names(reply.ignored) || !replacedList(reply.replaced)) throw new RpcError("control-unreachable", "the reserved channel answered something unreadable");
  return { set, path, columns: reply.columns, ignored: reply.ignored, reread: reply.reread === true, replaced: reply.replaced.map(({ column, value }) => ({ column, value })) };
}
