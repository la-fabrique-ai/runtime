// `forge agents` : l'outil (claude, codex ou opencode), le modèle et l'effort de chaque
// rôle — le Pilote, le développement, la QA — et d'un ticket (agent-settings.ts).
//
// Sur la machine de dev :
//   forge agents [--json]                       les réglages, ce qui tourne, les connexions
//   forge agents models [--json]                les modèles proposés pour chaque outil
//   forge agents set <cible> <claude|codex|opencode> [--model <nom>] [--effort <niveau>] [--small-model <nom>] [--json]
//   forge agents unset <cible> [--json]
// `--small-model` : le petit modèle des sous-agents du kit (scout), un par profil ; sans lui,
// haiku sous Claude Code et le modèle de la session sous OpenCode et Codex.
// Une cible : pilot, dev, qa, un ticket (T-3 : son développement et sa QA) ou
// le rôle d'un ticket (T-3/dev, T-3/qa). Par le protocole : agents.read et agents.write.
import type { Context } from "../../../../shared/src/system/context.ts";
import { UsageError } from "../../../../shared/src/workstation-api/envelope.ts";
import {
  AGENT_KINDS, describeProfile, EFFORTS_OF, isAgentKind, MODEL, modelFits, parseTarget, ROLES, type AgentKind, type AgentProfile, type Effort, type TicketRole,
} from "../../../../shared/src/config/agent.ts";
import type { AgentsRead } from "../../../../shared/src/workstation-api/results.ts";
import { request } from "../../services/host/answered.ts";
import { readCapabilities, requireCapability } from "../../services/host/capability.ts";
import { selectHost } from "../../services/host/state.ts";

const USAGE = "forge agents [models] [--json] | forge agents set <target> <claude|codex|opencode> [--model <name>] [--effort <level>] [--small-model <name>] | " +
  "forge agents unset <target>\n  target: pilot, dev, qa, a ticket (T-3) or a ticket's role (T-3/dev, T-3/qa); " +
  "an OpenCode model is provider/model (anthropic/claude-sonnet-5-5)";

export type AgentsOptions = { host?: string; json?: boolean; model?: string; effort?: string; smallModel?: string };

export async function cmdAgents(ctx: Context, args: string[], opts: AgentsOptions = {}): Promise<number> {
  const [sub, target, tool, ...rest] = args;
  if ((opts.model !== undefined || opts.effort !== undefined || opts.smallModel !== undefined) && sub !== "set") {
    throw new UsageError(`--model, --effort and --small-model only go with set\n${USAGE}`);
  }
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
  if (sub === "set") {
    if (!isAgentKind(tool) || rest.length > 0) throw new UsageError(USAGE);
    if (opts.model !== undefined && !modelFits(tool, opts.model)) {
      throw new UsageError(tool === "opencode" ? `${opts.model} is not provider/model, such as anthropic/claude-sonnet-5-5`
        : `${opts.model} is not a model name such as opus or gpt-6.2-sol`);
    }
    if (opts.smallModel !== undefined && !modelFits(tool, opts.smallModel)) {
      throw new UsageError(tool === "opencode" ? `${opts.smallModel} is not provider/model, such as anthropic/claude-haiku-5-5`
        : `${opts.smallModel} is not a model name such as haiku or gpt-6.2-mini`);
    }
    if (opts.effort !== undefined && !(EFFORTS_OF[tool] as readonly string[]).includes(opts.effort)) {
      throw new UsageError(`--effort for ${tool} is one of ${EFFORTS_OF[tool].join(", ")}`);
    }
    // Un hôte d'avant refuserait le champ : il ne part qu'à un hôte qui le déclare.
    if (opts.smallModel !== undefined) requireCapability(await readCapabilities(ctx, host), "agents.small-model", "the small-model setting");
    // `set` ne change que ce qu'on lui dit : le reste vient du profil en vigueur sur l'hôte (agents.read), jamais d'un
    // fichier du poste. Le verbe garde son sens (il remplace le profil entier : la console en envoie un) ; l'hôte
    // valide chaque nom et chaque niveau, ceux d'ici comme ceux qui sont gardés.
    const current = (await request(ctx, host, "agents.read", {})) as unknown as AgentsRead;
    const targetOf = parseTarget(target);
    const roles = "role" in targetOf ? [targetOf.role] : targetOf.roles;
    const merged = roles.map((r) => {
      const entry = "role" in targetOf ? undefined : current.settings.tickets[targetOf.ticket]?.[r as TicketRole];
      return mergeProfile(entry ?? current.settings.roles[r], tool, opts);
    });
    // Un ticket dont le développement et la QA diffèrent ne reçoit pas un même profil : un envoi par rôle.
    const same = merged.every((m) => JSON.stringify(m.profile) === JSON.stringify(merged[0]!.profile));
    const writes: { target: string; profile: AgentProfile; reset: string[] }[] = same
      ? [{ target, profile: merged[0]!.profile, reset: merged[0]!.reset }]
      : roles.map((r, i) => ({ target: `${(targetOf as { ticket: string }).ticket}/${r}`, profile: merged[i]!.profile, reset: merged[i]!.reset }));
    let data: unknown = null;
    for (const w of writes) {
      data = await request(ctx, host, "agents.write", { target: w.target, profile: w.profile }, { json: opts.json });
      if (data === null) continue; // --json: the answer line is printed (one per write)
      if (w.reset.length > 0) ctx.out(`${w.target}: the tool changed, so ${w.reset.join(" and ")} went back to the default.`);
    }
    return data === null ? 0 : shown(ctx, host.name, target, data as AgentsRead);
  } else if (tool !== undefined) {
    throw new UsageError(USAGE);
  }
  const data = await request(ctx, host, "agents.write", { target, profile: null }, { json: opts.json });
  if (data === null) return 0;
  return shown(ctx, host.name, target, data as unknown as AgentsRead);
}

function shown(ctx: Context, host: string, target: string, read: AgentsRead): number {
  printSettings(ctx, read);
  if (target === "pilot") ctx.out(`The Pilot's session keeps its tool until it starts again: forge start --fresh --host ${host} switches it now (its conversation starts over).`);
  else ctx.out("Running missions keep their tool; the next ones take this setting.");
  return 0;
}

// Le profil d'après `set` : les options données, puis ce que le profil en vigueur garde. Un autre outil ne garde
// ni le modèle ni le petit modèle (un nom ne vaut que pour un fournisseur), ni un effort qu'il n'a pas.
function mergeProfile(cur: AgentProfile, tool: AgentKind, opts: AgentsOptions): { profile: AgentProfile; reset: string[] } {
  const same = cur.agent === tool;
  const reset: string[] = [];
  const keep = <T>(given: T | undefined, kept: T | null | undefined, label: string, fits: boolean): T | null => {
    if (given !== undefined) return given;
    if (kept === null || kept === undefined) return null;
    if (same || fits) return kept;
    reset.push(label);
    return null;
  };
  const model = keep(opts.model, cur.model, "the model", false);
  const effort = keep(opts.effort as Effort | undefined, cur.effort, "the effort", cur.effort !== null && (EFFORTS_OF[tool] as readonly string[]).includes(cur.effort));
  const small = keep(opts.smallModel, cur.smallModel, "the small model", false);
  return { profile: { agent: tool, model, effort, ...(small === null ? {} : { smallModel: small }) }, reset };
}

// Le petit modèle des sous-agents du kit : celui du réglage, haiku sous Claude Code sans réglage, sinon le modèle de la session.
const smallModelText = (p: AgentProfile): string => p.smallModel ?? (p.agent === "claude" ? "haiku" : "(session model)");

function printSettings(ctx: Context, read: AgentsRead): void {
  const rows: [string, AgentProfile][] = ROLES.map((r) => [r, read.settings.roles[r]]);
  for (const [ticket, entry] of Object.entries(read.settings.tickets).sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))) {
    for (const [role, p] of Object.entries(entry)) rows.push([`${ticket}/${role}`, p as AgentProfile]);
  }
  const width = Math.max(...rows.map(([t]) => t.length), 6);
  ctx.out(`${"TARGET".padEnd(width)}  TOOL      MODEL                 EFFORT     SMALL MODEL`);
  for (const [t, p] of rows) {
    ctx.out(`${t.padEnd(width)}  ${p.agent.padEnd(8)}  ${(p.model ?? "(default)").padEnd(20)}  ${(p.effort ?? "(default)").padEnd(9)}  ${smallModelText(p)}`);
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
