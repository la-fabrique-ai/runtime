// `forge agents` : l'outil (claude, codex ou opencode), le modèle et l'effort de chaque
// rôle — le Pilote, le développement, la QA — et d'un ticket (agent-settings.ts).
//
// Sur la machine de dev :
//   forge agents [--json]                       les réglages, ce qui tourne, les connexions
//   forge agents models [--json]                les modèles proposés pour chaque outil
//   forge agents set <cible> <claude|codex|opencode> [--model <nom>] [--effort <niveau>] [--json]
//   forge agents unset <cible> [--json]
// Une cible : pilot, dev, qa, un ticket (T-3 : son développement et sa QA) ou
// le rôle d'un ticket (T-3/dev, T-3/qa). Par le protocole : agents.read et agents.write.
import type { Context } from "../../../../shared/src/system/context.ts";
import { UsageError } from "../../../../shared/src/workstation-api/envelope.ts";
import {
  AGENT_KINDS, describeProfile, EFFORTS_OF, isAgentKind, MODEL, modelFits, parseTarget, ROLES, type AgentProfile, type Effort,
} from "../../../../shared/src/config/agent.ts";
import type { AgentsRead } from "../../../../shared/src/workstation-api/results.ts";
import { request } from "../../services/host/answered.ts";
import { selectHost } from "../../services/host/state.ts";

const USAGE = "forge agents [models] [--json] | forge agents set <target> <claude|codex|opencode> [--model <name>] [--effort <level>] | " +
  "forge agents unset <target>\n  target: pilot, dev, qa, a ticket (T-3) or a ticket's role (T-3/dev, T-3/qa); " +
  "an OpenCode model is provider/model (anthropic/claude-sonnet-5-5)";

export type AgentsOptions = { host?: string; json?: boolean; model?: string; effort?: string };

export async function cmdAgents(ctx: Context, args: string[], opts: AgentsOptions = {}): Promise<number> {
  const [sub, target, tool, ...rest] = args;
  if ((opts.model !== undefined || opts.effort !== undefined) && sub !== "set") throw new UsageError(`--model and --effort only go with set\n${USAGE}`);
  const host = await selectHost(ctx, opts.host);
  if (sub === undefined || sub === "models") {
    if (target !== undefined) throw new UsageError(USAGE);
    const data = await request(ctx, host, "agents.read", sub === "models" ? { models: true } : {}, { json: opts.json });
    if (data === null) return 0;
    const read = data as unknown as AgentsRead;
    if (sub === "models") printModels(ctx, read);
    else printSettings(ctx, read);
    return 0;
  }
  if (sub !== "set" && sub !== "unset") throw new UsageError(USAGE);
  if (target === undefined) throw new UsageError(USAGE);
  parseTarget(target);
  let profile: AgentProfile | null = null;
  if (sub === "set") {
    if (!isAgentKind(tool) || rest.length > 0) throw new UsageError(USAGE);
    if (opts.model !== undefined && !modelFits(tool, opts.model)) {
      throw new UsageError(tool === "opencode" ? `${opts.model} is not provider/model, such as anthropic/claude-sonnet-5-5`
        : `${opts.model} is not a model name such as opus or gpt-6.2-sol`);
    }
    if (opts.effort !== undefined && !(EFFORTS_OF[tool] as readonly string[]).includes(opts.effort)) {
      throw new UsageError(`--effort for ${tool} is one of ${EFFORTS_OF[tool].join(", ")}`);
    }
    profile = { agent: tool, model: opts.model ?? null, effort: (opts.effort as Effort | undefined) ?? null };
  } else if (tool !== undefined) {
    throw new UsageError(USAGE);
  }
  const data = await request(ctx, host, "agents.write", { target, profile }, { json: opts.json });
  if (data === null) return 0;
  printSettings(ctx, data as unknown as AgentsRead);
  if (target === "pilot") ctx.out(`The Pilot's session keeps its tool until it starts again: forge start --fresh --host ${host.name} switches it now (its conversation starts over).`);
  else ctx.out("Running missions keep their tool; the next ones take this setting.");
  return 0;
}

function printSettings(ctx: Context, read: AgentsRead): void {
  const rows: [string, AgentProfile][] = ROLES.map((r) => [r, read.settings.roles[r]]);
  for (const [ticket, entry] of Object.entries(read.settings.tickets).sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))) {
    for (const [role, p] of Object.entries(entry)) rows.push([`${ticket}/${role}`, p as AgentProfile]);
  }
  const width = Math.max(...rows.map(([t]) => t.length), 6);
  ctx.out(`${"TARGET".padEnd(width)}  TOOL      MODEL                 EFFORT`);
  for (const [t, p] of rows) {
    ctx.out(`${t.padEnd(width)}  ${p.agent.padEnd(8)}  ${(p.model ?? "(default)").padEnd(20)}  ${p.effort ?? "(default)"}`);
  }
  const running = Object.entries(read.running ?? {});
  if (running.length > 0) {
    ctx.out("");
    for (const [name, p] of running) ctx.out(`${name}: ${describeProfile(p)}`);
  }
  if (read.credentials && !read.credentials.codex) ctx.out("\nNo Codex login on the host: forge add codex stores yours.");
  if (read.credentials && !read.credentials.opencode) ctx.out("\nNo OpenCode login on the host: OpenCode runs its free models only (opencode/...); forge add opencode stores yours.");
  if (read.credentials && !read.credentials.claude) ctx.out("\nNo Claude token on the host: forge add claude stores one.");
}

function printModels(ctx: Context, read: AgentsRead): void {
  for (const tool of AGENT_KINDS) {
    const models = read.models?.[tool] ?? [];
    ctx.out(`${tool}: ${models.length === 0 ? "(none found: any model name the tool accepts still works)" : models.map((m) => m.name).join(", ")}`);
  }
}
