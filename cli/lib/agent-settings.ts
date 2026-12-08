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
import { ForgeError } from "./context.ts";
import { AGENT_KINDS, isAgentKind, type AgentKind } from "./agent.ts";
import { isTicketId } from "./tickets/model.ts";
import { configPath } from "./paths.ts";

export const ROLES = ["pilot", "dev", "qa"] as const;
export type Role = (typeof ROLES)[number];
export const TICKET_ROLES = ["dev", "qa"] as const;
export type TicketRole = (typeof TICKET_ROLES)[number];

// Les niveaux communs à `claude --effort`, au `model_reasoning_effort` de codex
// et aux variantes d'opencode.
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];
// Ceux de chaque outil : le model_reasoning_effort de Codex s'arrête à xhigh.
// L'effort d'OpenCode est une variante du modèle (`opencode run --variant`) :
// ces cinq noms en sont, mais chaque modèle a les siennes (opencode models
// --verbose), et OpenCode 1.19 ignore, sans le dire, celle que son modèle n'a pas.
export const EFFORTS_OF: Record<AgentKind, readonly Effort[]> = { claude: EFFORTS, codex: ["low", "medium", "high", "xhigh"], opencode: EFFORTS };

// `model` null : le modèle par défaut de l'outil ; `effort` null : le sien aussi.
export type AgentProfile = { agent: AgentKind; model: string | null; effort: Effort | null };
export type AgentSettings = {
  version: 1;
  roles: Record<Role, AgentProfile>;
  tickets: Record<string, Partial<Record<TicketRole, AgentProfile>>>;
};

// Un nom de modèle tel que claude, codex ou opencode l'acceptent : un alias
// (opus), un nom complet (claude-opus-5-5[1m], gpt-6.2-sol), ou, pour opencode,
// fournisseur/modèle (anthropic/claude-sonnet-5-5, openrouter/openai/gpt-6.2,
// google-vertex-anthropic/claude-opus-5-5@20261101). Passé en un seul élément d'argv.
export const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:@/[\]-]{0,99}$/;
// OpenCode lit son modèle comme fournisseur/modèle : sans fournisseur, il le refuse.
export const OPENCODE_MODEL = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9]/;

// Le modèle d'un outil : un nom valide, et pour opencode, préfixé de son fournisseur.
export function modelFits(agent: AgentKind, model: string): boolean {
  return MODEL.test(model) && (agent !== "opencode" || OPENCODE_MODEL.test(model));
}

export const DEFAULT_PROFILE: AgentProfile = { agent: "claude", model: null, effort: null };

export function defaultSettings(): AgentSettings {
  return { version: 1, roles: { pilot: { ...DEFAULT_PROFILE }, dev: { ...DEFAULT_PROFILE }, qa: { ...DEFAULT_PROFILE } }, tickets: {} };
}

export const agentSettingsPath = (): string => join(dirname(configPath()), "agents.json");

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function parseProfile(v: unknown, at: string): AgentProfile {
  const bad = (what: string) => new ForgeError(`${at}: ${what}`);
  if (!isObj(v)) throw bad("a profile is an object such as {\"agent\": \"codex\", \"model\": null, \"effort\": null}");
  for (const k of Object.keys(v)) if (!["agent", "model", "effort"].includes(k)) throw bad(`unknown key ${k} (known: agent, model, effort)`);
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
  return { agent: v.agent, model: model as string | null, effort: effort as Effort | null };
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
export const roleOfMission = (kind: "dev" | "rebase" | "qa"): TicketRole => (kind === "qa" ? "qa" : "dev");

// Une cible de `forge agents set|unset` : un rôle (pilot, dev, qa), un ticket
// (T-3 : son développement et sa QA) ou un rôle d'un ticket (T-3/qa).
export type Target = { role: Role } | { ticket: string; roles: TicketRole[] };

export function parseTarget(t: string): Target {
  if ((ROLES as readonly string[]).includes(t)) return { role: t as Role };
  const [ticket, role, ...rest] = t.split("/");
  if (!isTicketId(ticket) || rest.length > 0 || (role !== undefined && !(TICKET_ROLES as readonly string[]).includes(role))) {
    throw new ForgeError(`${t}: a target is pilot, dev, qa, a ticket (T-3) or a ticket's role (T-3/dev, T-3/qa)`);
  }
  return { ticket, roles: role === undefined ? [...TICKET_ROLES] : [role as TicketRole] };
}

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

export const describeProfile = (p: AgentProfile): string =>
  [p.agent, p.model ?? "default model", ...(p.effort ? [`effort ${p.effort}`] : [])].join(" · ");

export const isDefaultProfile = (p: AgentProfile): boolean => p.agent === "claude" && p.model === null && p.effort === null;

// Les arguments de forge-agent qui choisissent l'outil, avant ceux de l'agent.
// Aucun pour le profil par défaut : forge-agent lance claude sans option.
// `mission` : une session d'exécuteur, qu'opencode fait sans écran (opencode
// run) ; claude et codex gardent leur écran, l'option ne leur est pas passée.
export function profileArgs(p: AgentProfile, opts: { mission?: boolean } = {}): string[] {
  if (isDefaultProfile(p)) return [];
  return [
    "--forge-agent", p.agent, ...(p.model ? ["--forge-model", p.model] : []), ...(p.effort ? ["--forge-effort", p.effort] : []),
    ...(opts.mission && p.agent === "opencode" ? ["--forge-mission"] : []),
  ];
}
