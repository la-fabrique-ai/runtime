// `forge add codex|claude`, sur la machine de l'humain : poser sur l'hôte la
// connexion d'un outil d'agent, puis faire converger l'équipe. Quel rôle tourne
// avec quel outil : forge agents. (`forge connect` branche les connecteurs,
// comme le Studio.)
//
// codex : le auth.json de `codex login` de cette machine. Chaque container le
// reçoit à sa création, ou au converge s'il n'en a pas : Codex rafraîchit son
// jeton sur place, jamais remplacé par la copie de l'hôte, plus ancienne. Pour
// remplacer celui d'un container, recrée-le ou retire son ~/.codex/auth.json.
//
// claude : un token de `claude setup-token`, demandé comme à forge install, qui
// remplace celui de l'hôte ; converge le recopie dans chaque container.
import type { Context } from "../context.ts";
import { UsageError } from "../diagnostic.ts";
import { hostLine } from "../laptop/host-line.ts";
import { localCodexAuthPath, storeClaudeToken, storeCodexAuth } from "../laptop/host-steps.ts";
import { selectHost, type LaptopHost } from "../laptop/state.ts";
import { cmdTeamLaptop } from "./team-laptop.ts";

export type AddOptions = {
  host?: string;
  // Les tests fixent l'équipe et la capture du token.
  teamUp?: (ctx: Context, host: LaptopHost) => Promise<number>;
  capture?: (ctx: Context) => Promise<string | null>;
};

const USAGE = "forge add codex|claude [--host <name>]";

export async function cmdAdd(ctx: Context, args: string[], opts: AddOptions = {}): Promise<number> {
  const [tool, ...rest] = args;
  if ((tool !== "codex" && tool !== "claude") || rest.length > 0) throw new UsageError(USAGE);
  const host = await selectHost(ctx, opts.host);
  if (tool === "codex") {
    const path = localCodexAuthPath();
    await storeCodexAuth(ctx, host, path);
    ctx.out(`Codex login (${path}) stored on ${host.name}.`);
  } else {
    await storeClaudeToken(ctx, host, { capture: opts.capture, again: "run forge add claude again" });
    ctx.out(`Claude token stored on ${host.name}.`);
  }
  // Sans projet, aucun container à mettre à jour : forge team up le fera.
  const { value } = await hostLine(ctx, host, ["project-read"]);
  if ((value as { project?: unknown } | null)?.project == null) return 0;
  const code = await (opts.teamUp ?? ((c, h) => cmdTeamLaptop(c, ["up"], { host: h.name })))(ctx, host);
  if (code !== 0) {
    ctx.err(`The ${tool === "codex" ? "Codex login" : "Claude token"} is stored, not applied yet: run forge team up --host ${host.name}.`);
    return code;
  }
  ctx.out(`Choose who runs ${tool === "codex" ? "Codex" : "Claude Code"}: forge agents set <pilot|dev|qa|T-3> ${tool} [--model <name>] --host ${host.name}.`);
  return 0;
}
