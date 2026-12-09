// Les réglages des agents (le protocole d'un écran, §4 : agents.read, agents.write),
// la lecture (agentsRead) et le changement (agentsChange) de agent-settings.ts derrière la table.
import { ForgeError, type Context } from "../../../shared/src/system/context.ts";
import { agentsRead, AgentSettingsUnreadable, applyChange, parseProfile, readAgentSettings, writeAgentSettings } from "../services/project/agents.ts";
import { parseTarget } from "../../../shared/src/config/agent.ts";
import { RpcError } from "../../../shared/src/workstation-api/envelope.ts";
import type { Params, Result } from "../../../shared/src/workstation-api/verbs.ts";

// Les réglages illisibles sont agent-settings ; `other` dit ce qu'est une autre ForgeError.
async function coded<T>(run: () => Promise<T> | T, other: "control-unreachable"): Promise<T> {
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

// Rien ne redémarre : un réglage vaut pour la session suivante, comme aujourd'hui. Seules une
// cible ou un profil refusés sont usage ; des réglages illisibles, agent-settings ; une autre
// erreur (l'écriture du fichier), internal.
export async function writeAgents(ctx: Context, params: Params<"agents.write">): Promise<Result<"agents.write">> {
  let target, profile;
  try {
    target = parseTarget(params.target);
    profile = params.profile === null ? null : parseProfile(params.profile, "profile");
  } catch (e) {
    if (e instanceof ForgeError) throw new RpcError("usage", e.message);
    throw e;
  }
  try {
    writeAgentSettings(applyChange(readAgentSettings(), target, profile));
  } catch (e) {
    if (e instanceof AgentSettingsUnreadable) throw new RpcError("agent-settings", e.message);
    throw new RpcError("internal", e instanceof Error ? e.message : String(e));
  }
  const { version: _v, ...data } = await coded(() => agentsRead(ctx, false), "control-unreachable");
  return data;
}
