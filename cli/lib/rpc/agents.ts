// Les réglages des agents (le protocole d'un écran, §4 : agents.read, agents.write),
// les fonctions de forge team agents-read et agents-write derrière la table.
import { ForgeError, type Context } from "../context.ts";
import { AgentSettingsUnreadable } from "../agent-settings.ts";
import { agentsChange, agentsRead } from "../commands/agents.ts";
import { RpcError } from "../protocol/envelope.ts";
import type { Params, Result } from "../protocol/verbs.ts";

// Les réglages illisibles sont agent-settings ; `other` dit ce qu'est une autre ForgeError.
async function coded<T>(run: () => Promise<T> | T, other: "usage" | "control-unreachable"): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof AgentSettingsUnreadable) throw new RpcError("agent-settings", e.message);
    if (e instanceof ForgeError) throw new RpcError(other, e.message);
    throw e;
  }
}

export async function readAgents(ctx: Context, params: Params<"agents.read">): Promise<Result<"agents.read">> {
  const { version: _v, ...data } = await coded(() => agentsRead(ctx, params.models === true), "control-unreachable");
  return data;
}

// Rien ne redémarre : un réglage vaut pour la session suivante, comme aujourd'hui.
export async function writeAgents(ctx: Context, params: Params<"agents.write">): Promise<Result<"agents.write">> {
  await coded(() => agentsChange({ target: params.target, profile: params.profile }), "usage");
  const { version: _v, ...data } = await coded(() => agentsRead(ctx, false), "control-unreachable");
  return data;
}
