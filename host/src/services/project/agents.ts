// Les réglages des agents : quel outil (claude, codex ou opencode), quel modèle et quel
// effort pour chaque rôle — le Pilote, le développement (dev, rebase,
// correctifs) et la QA — et, pour un ticket, une surcharge de son
// développement ou de sa QA.
//
// Un fichier de l'hôte, à côté de la config (`agents.json`, mode 600), relu à
// chaque lancement de session : par l'API à chaque mission, par `forge pilot` au
// démarrage du Pilote. Le changer ne demande ni converge ni redémarrage. Seul
// l'humain l'écrit (forge agents, depuis la machine de dev ou la console) ;
// rien d'un container n'y arrive.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import {
  AGENT_KINDS, EFFORTS, EFFORTS_OF, isAgentKind, MODEL, modelFits, OPENCODE_MODEL, parseTarget, ROLES, TICKET_ROLES,
  type AgentProfile, type AgentSettings, type Effort, type Role, type Target, type TicketRole,
} from "../../../../shared/src/config/agent.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { configPath } from "../config/paths.ts";
import type { Context } from "../../../../shared/src/system/context.ts";
import type { AgentsRead } from "../../../../shared/src/workstation-api/results.ts";
import { AGENT_PROFILE_KEY } from "../sessions/hc-session.ts";
import { execAsAgentArgv, listInstances } from "../incus/incus.ts";
import { CONTROL } from "./project.ts";
import { MISSION_KEY } from "../../container-api/missions.ts";
import { hostHasCredential } from "./provision-parts.ts";

export const DEFAULT_PROFILE: AgentProfile = { agent: "claude", model: null, effort: null };

export function defaultSettings(): AgentSettings {
  return { version: 1, roles: { pilot: { ...DEFAULT_PROFILE }, dev: { ...DEFAULT_PROFILE }, qa: { ...DEFAULT_PROFILE } }, tickets: {} };
}

export const agentSettingsPath = (): string => join(dirname(configPath()), "agents.json");

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function parseProfile(v: unknown, at: string): AgentProfile {
  const bad = (what: string) => new ForgeError(`${at}: ${what}`);
  if (!isObj(v)) throw bad("a profile is an object such as {\"agent\": \"codex\", \"model\": null, \"effort\": null}");
  for (const k of Object.keys(v)) if (!["agent", "model", "effort", "smallModel"].includes(k)) throw bad(`unknown key ${k} (known: agent, model, effort, smallModel)`);
  if (!isAgentKind(v.agent)) throw bad(`agent must be ${AGENT_KINDS.join(" or ")}`);
  const model = v.model ?? null;
  if (model !== null && (typeof model !== "string" || !modelFits(v.agent, model))) {
    throw bad(v.agent === "opencode" ? "model must be null or provider/model, such as anthropic/claude-sonnet-5-5"
      : "model must be null or a model name such as opus or gpt-6.2-sol");
  }
  const effort = v.effort ?? null;
  if (effort !== null && !(EFFORTS_OF[v.agent] as readonly unknown[]).includes(effort)) {
    throw bad(`effort must be null or, for ${v.agent}, one of ${EFFORTS_OF[v.agent].join(", ")}`);
  }
  // Le petit modèle suit les règles du modèle : le même nom, et pour OpenCode fournisseur/modèle.
  const small = v.smallModel ?? null;
  if (small !== null && (typeof small !== "string" || !modelFits(v.agent, small))) {
    throw bad(v.agent === "opencode" ? "smallModel must be null or provider/model, such as anthropic/claude-haiku-5-5"
      : "smallModel must be null or a model name such as haiku or gpt-6.2-mini");
  }
  return { agent: v.agent, model: model as string | null, effort: effort as Effort | null, ...(small === null ? {} : { smallModel: small as string }) };
}

export function parseSettings(v: unknown, where: string): AgentSettings {
  if (!isObj(v)) throw new ForgeError(`${where}: not a JSON object`);
  if (v.version !== 1) throw new ForgeError(`${where}: version must be 1`);
  for (const k of Object.keys(v)) if (!["version", "roles", "tickets"].includes(k)) throw new ForgeError(`${where}: unknown key ${k}`);
  const s = defaultSettings();
  const roles = v.roles ?? {};
  if (!isObj(roles)) throw new ForgeError(`${where}: roles must be an object`);
  for (const [role, profile] of Object.entries(roles)) {
    if (!(ROLES as readonly string[]).includes(role)) throw new ForgeError(`${where}: unknown role ${role} (known: ${ROLES.join(", ")})`);
    s.roles[role as Role] = parseProfile(profile, `${where}: roles.${role}`);
  }
  const tickets = v.tickets ?? {};
  if (!isObj(tickets)) throw new ForgeError(`${where}: tickets must be an object`);
  for (const [id, entry] of Object.entries(tickets)) {
    if (!isTicketId(id)) throw new ForgeError(`${where}: ${id} is not a ticket id`);
    if (!isObj(entry)) throw new ForgeError(`${where}: tickets.${id} must be an object`);
    const out: Partial<Record<TicketRole, AgentProfile>> = {};
    for (const [role, profile] of Object.entries(entry)) {
      if (!(TICKET_ROLES as readonly string[]).includes(role)) throw new ForgeError(`${where}: tickets.${id}: unknown role ${role} (known: ${TICKET_ROLES.join(", ")})`);
      out[role as TicketRole] = parseProfile(profile, `${where}: tickets.${id}.${role}`);
    }
    if (Object.keys(out).length > 0) s.tickets[id] = out;
  }
  return s;
}

// Le fichier des réglages illisible (le protocole le code agent-settings).
export class AgentSettingsUnreadable extends ForgeError {}

// Absent : les réglages par défaut (Claude Code partout).
export function readAgentSettings(path = agentSettingsPath()): AgentSettings {
  if (!existsSync(path)) return defaultSettings();
  let v: unknown;
  try { v = JSON.parse(readFileSync(path, "utf8")); } catch (e) { throw new AgentSettingsUnreadable(`${path}: invalid JSON: ${(e as Error).message}`); }
  try {
    return parseSettings(v, path);
  } catch (e) {
    throw e instanceof ForgeError ? new AgentSettingsUnreadable(e.message) : e;
  }
}

// Un temporaire renommé : un lecteur ne voit jamais un fichier à moitié écrit.
export function writeAgentSettings(s: AgentSettings, path = agentSettingsPath()): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.new-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(s, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, path);
}

// Le profil d'une session : celui du ticket pour son rôle, sinon celui du rôle.
export function resolveProfile(s: AgentSettings, role: Role, ticket: string | null = null): AgentProfile {
  if (role !== "pilot" && ticket !== null) {
    const own = s.tickets[ticket]?.[role];
    if (own) return own;
  }
  return s.roles[role];
}

// Un rebase ou un correctif est du développement.
// Une consolidation (T-128) lit comme une QA : le rôle `qa`, sans ticket.
export const roleOfMission = (kind: "dev" | "rebase" | "qa" | "recheck" | "consolidate"): TicketRole => (kind === "qa" || kind === "recheck" || kind === "consolidate" ? "qa" : "dev");

// `profile` null : retire la surcharge d'un ticket, ou rend un rôle à Claude Code.
export function applyChange(s: AgentSettings, target: Target, profile: AgentProfile | null): AgentSettings {
  const next: AgentSettings = structuredClone(s);
  if ("role" in target) {
    next.roles[target.role] = profile ?? { ...DEFAULT_PROFILE };
    return next;
  }
  const entry = { ...(next.tickets[target.ticket] ?? {}) };
  for (const role of target.roles) {
    if (profile === null) delete entry[role];
    else entry[role] = { ...profile };
  }
  if (Object.keys(entry).length === 0) delete next.tickets[target.ticket];
  else next.tickets[target.ticket] = entry;
  return next;
}

export const isDefaultProfile = (p: AgentProfile): boolean => p.agent === "claude" && p.model === null && p.effort === null && (p.smallModel ?? null) === null;

// Les arguments de forge-agent qui choisissent l'outil, avant ceux de l'agent.
// Aucun pour le profil par défaut : forge-agent lance claude sans option.
// `mission` : une session d'exécuteur, qu'opencode fait sans écran (opencode
// run) ; claude et codex gardent leur écran, l'option ne leur est pas passée.
export function profileArgs(p: AgentProfile, opts: { mission?: boolean } = {}): string[] {
  if (isDefaultProfile(p)) return [];
  return [
    "--forge-agent", p.agent, ...(p.model ? ["--forge-model", p.model] : []), ...(p.effort ? ["--forge-effort", p.effort] : []),
    // Le petit modèle des sous-agents du kit : forge-agent le pose dans leurs fichiers au départ de la session.
    ...(p.smallModel ? ["--forge-small-model", p.smallModel] : []),
    ...(opts.mission && p.agent === "opencode" ? ["--forge-mission"] : []),
  ];
}

// ---------------------------------------------------------------- forge agents (agents.read, agents.write)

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

// Le changement, déjà lu (le verbe agents.write du protocole).
export function agentsChange(change: { target: string; profile: unknown }): AgentSettings {
  const parsed = change.profile === null || change.profile === undefined ? null : parseProfile(change.profile, "profile");
  const next = applyChange(readAgentSettings(), parseTarget(change.target), parsed);
  writeAgentSettings(next);
  return next;
}
