// The agent seam. Every container holds Claude Code, OpenAI's Codex CLI and
// OpenCode; which one a session runs is chosen when it starts (agent-settings.ts). What
// identifies the agent's process lives here.
import { ForgeError } from "../system/context.ts";
import { isTicketId } from "../ticket/model.ts";

export type Agent = {
  // Text that appears in the agent's process command line. Used to tell
  // whether a task's agent is already running (forge list, forge stop).
  marker(container: string, task: string): string;
};

// forge-agent (containers/common/forge-agent) carries the marker in its own command
// line and runs the agent (claude, codex or opencode) as its child.
export const AGENT: Agent = {
  marker: (container, task) => `--forge-task ${container}-${task}`,
};

// The program a session runs, passed to forge-agent by the host (--forge-agent).
export type AgentKind = "claude" | "codex" | "opencode";
export const AGENT_KINDS: readonly AgentKind[] = ["claude", "codex", "opencode"];

export function isAgentKind(v: unknown): v is AgentKind {
  return typeof v === "string" && (AGENT_KINDS as readonly string[]).includes(v);
}

const LABELS: Record<AgentKind, string> = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode" };
export const agentLabel = (kind: AgentKind): string => LABELS[kind];

// Les rôles, les efforts et les modèles d'un agent, et la cible de `forge agents set|unset` : la machine
// de dev les lit pour écrire et montrer les réglages, l'hôte pour les tenir (agent-settings.ts).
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
// `smallModel` : le nom du petit modèle des sous-agents du kit dont la source dit « petit » (T-121) ; absent ou null :
// haiku sous Claude Code, le modèle de la session sous OpenCode et Codex. Optionnel : un fichier d'avant ne l'a pas.
export type AgentProfile = { agent: AgentKind; model: string | null; effort: Effort | null; smallModel?: string | null };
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

export const describeProfile = (p: AgentProfile): string =>
  [p.agent, p.model ?? "default model", ...(p.effort ? [`effort ${p.effort}`] : [])].join(" · ");

// Where each tool's login lives on the host, relative to the forge user's home: the workstation stores it
// there (forge add, forge install), the host pushes it into the containers that run the tool.
export const CLAUDE_TOKEN_FILE = ".config/agent-forge/claude-token";
export const CODEX_AUTH_FILE = ".config/agent-forge/codex-auth.json";
export const OPENCODE_AUTH_FILE = ".config/agent-forge/opencode-auth.json";
