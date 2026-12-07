// `forge agents` : l'outil (claude, codex ou opencode), le modèle et l'effort de chaque
// rôle — le Pilote, le développement, la QA — et d'un ticket (agent-settings.ts).
//
// Sur la machine de dev :
//   forge agents [--json]                       les réglages, ce qui tourne, les connexions
//   forge agents models [--json]                les modèles proposés pour chaque outil
//   forge agents set <cible> <claude|codex|opencode> [--model <nom>] [--effort <niveau>] [--json]
//   forge agents unset <cible> [--json]
// Une cible : pilot, dev, qa, un ticket (T-3 : son développement et sa QA) ou
// le rôle d'un ticket (T-3/dev, T-3/qa). Sur l'hôte, `forge team agents-read
// [models]` et `forge team agents-write` (le changement en JSON sur stdin).
import { ForgeError, type Context } from "../context.ts";
import { UsageError } from "../diagnostic.ts";
import { AGENT_KINDS, isAgentKind, type AgentKind } from "../agent.ts";
import {
  applyChange, describeProfile, EFFORTS, EFFORTS_OF, MODEL, modelFits, OPENCODE_MODEL, parseProfile, parseTarget, readAgentSettings, ROLES, writeAgentSettings,
  type AgentProfile, type AgentSettings, type Effort,
} from "../agent-settings.ts";
import { AGENT_PROFILE_KEY } from "../hc-session.ts";
import { execAsAgentArgv, listInstances } from "../incus.ts";
import { CONTROL } from "../project.ts";
import { MISSION_KEY } from "../api/missions.ts";
import { hostHasCredential } from "./provision.ts";
import { hostLine } from "../laptop/host-line.ts";
import { selectHost } from "../laptop/state.ts";

export type AgentsRead = {
  version: 1;
  settings: AgentSettings;
  // Les connexions que l'hôte a : un outil sans la sienne ne peut pas tourner.
  credentials: Record<AgentKind, boolean>;
  // Le profil de la session de chaque container, quand il en a lancé une.
  running: Record<string, AgentProfile>;
  // Avec `models` : les modèles proposés (une saisie libre reste possible).
  models?: Record<AgentKind, { name: string; efforts: Effort[] }[]>;
};

// Les alias que Claude Code accepte pour son dernier modèle de chaque famille.
const CLAUDE_MODELS = ["opus", "sonnet", "haiku"];

// Ceux de Codex : `codex debug models`, dans le contrôle, en aiuser ; ceux qu'il
// montre (visibility "list"). Un échec rend une liste vide.
async function codexModels(ctx: Context): Promise<{ name: string; efforts: Effort[] }[]> {
  const r = await execAsAgentArgv(ctx, CONTROL, ["codex", "debug", "models"], { timeoutMs: 20_000 });
  if (r.code !== 0) return [];
  try {
    const models = (JSON.parse(r.stdout) as { models?: unknown }).models;
    if (!Array.isArray(models)) return [];
    return models.flatMap((m) => {
      if (typeof m?.slug !== "string" || !MODEL.test(m.slug) || m.visibility !== "list") return [];
      const efforts = Array.isArray(m.supported_reasoning_levels)
        ? m.supported_reasoning_levels.map((l: { effort?: unknown }) => l?.effort).filter((e: unknown): e is Effort => (EFFORTS_OF.codex as readonly unknown[]).includes(e))
        : [];
      return [{ name: m.slug, efforts }];
    });
  } catch {
    return [];
  }
}

// Ceux d'OpenCode : `opencode models --verbose`, dans le contrôle, en aiuser :
// les modèles des fournisseurs de sa connexion (et les gratuits d'OpenCode
// Zen), chacun en une ligne `fournisseur/modèle` suivie de sa fiche JSON, dont
// les variantes sont ses efforts. Un échec rend une liste vide.
async function opencodeModels(ctx: Context): Promise<{ name: string; efforts: Effort[] }[]> {
  const r = await execAsAgentArgv(ctx, CONTROL, ["opencode", "models", "--verbose"], { timeoutMs: 20_000 });
  return r.code === 0 ? parseOpencodeModels(r.stdout) : [];
}

export function parseOpencodeModels(out: string): { name: string; efforts: Effort[] }[] {
  const entries: { name: string; json: string[] }[] = [];
  for (const line of out.split("\n")) {
    if (/^[^\s{}[\]"]/.test(line) && MODEL.test(line.trim()) && OPENCODE_MODEL.test(line.trim())) entries.push({ name: line.trim(), json: [] });
    else entries.at(-1)?.json.push(line);
  }
  return entries.flatMap(({ name, json }) => {
    let m: { status?: unknown; variants?: unknown };
    try { m = JSON.parse(json.join("\n")); } catch { return []; }
    if (m?.status === "deprecated") return [];
    const variants = typeof m?.variants === "object" && m.variants !== null ? Object.keys(m.variants) : [];
    return [{ name, efforts: (EFFORTS_OF.opencode as readonly string[]).filter((e) => variants.includes(e)) as Effort[] }];
  });
}

export async function agentsRead(ctx: Context, withModels: boolean): Promise<AgentsRead> {
  const settings = readAgentSettings();
  const running: Record<string, AgentProfile> = {};
  for (const i of await listInstances(ctx)) {
    const raw = i.config[AGENT_PROFILE_KEY];
    // La clé reste après la fin d'une session : un exécuteur ne tourne que
    // tant qu'il tient une mission, le contrôle tant qu'il est démarré.
    if (!raw || i.status !== "Running" || (i.name !== CONTROL && !i.config[MISSION_KEY])) continue;
    try {
      running[i.name] = parseProfile(JSON.parse(raw), i.name);
    } catch {
      // Une valeur illisible n'est pas montrée.
    }
  }
  const out: AgentsRead = {
    version: 1, settings, running,
    credentials: { claude: hostHasCredential("claude"), codex: hostHasCredential("codex"), opencode: hostHasCredential("opencode") },
  };
  if (withModels) {
    // Codex et OpenCode à la fois : chacun prend une à plusieurs secondes.
    const [codex, opencode] = await Promise.all([
      out.credentials.codex ? codexModels(ctx) : Promise.resolve([]),
      // Sans connexion, ses modèles gratuits (opencode/…).
      opencodeModels(ctx),
    ]);
    out.models = { claude: CLAUDE_MODELS.map((name) => ({ name, efforts: [...EFFORTS] })), codex, opencode };
  }
  return out;
}

// Le changement reçu sur stdin : `{"target": "T-3/qa", "profile": {…} | null}`.
export function agentsWrite(text: string): AgentSettings {
  let v: unknown;
  try { v = JSON.parse(text); } catch { throw new ForgeError("forge team agents-write reads {\"target\": …, \"profile\": …} as JSON on stdin"); }
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new ForgeError("forge team agents-write: a JSON object is expected");
  const { target, profile } = v as { target?: unknown; profile?: unknown };
  if (typeof target !== "string") throw new ForgeError("forge team agents-write: target must be a string");
  return agentsChange({ target, profile });
}

// Le changement, déjà lu (forge team agents-write, et le verbe agents.write du protocole).
export function agentsChange(change: { target: string; profile: unknown }): AgentSettings {
  const parsed = change.profile === null || change.profile === undefined ? null : parseProfile(change.profile, "profile");
  const next = applyChange(readAgentSettings(), parseTarget(change.target), parsed);
  writeAgentSettings(next);
  return next;
}

// ---------------------------------------------------------------- machine de dev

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
    const { raw, value } = await hostLine(ctx, host, sub === "models" ? ["agents-read", "models"] : ["agents-read"]);
    if (opts.json) return ctx.out(raw), 0;
    const read = value as unknown as AgentsRead;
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
  const { raw, value } = await hostLine(ctx, host, ["agents-write"], JSON.stringify({ target, profile }));
  if (opts.json) return ctx.out(raw), 0;
  printSettings(ctx, value as unknown as AgentsRead);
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
