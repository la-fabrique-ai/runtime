// The agent seam. Every container holds Claude Code, OpenAI's Codex CLI and
// OpenCode; which one a session runs is chosen when it starts (agent-settings.ts). What
// identifies the agent's process lives here.
export type Agent = {
  // Text that appears in the agent's process command line. Used to tell
  // whether a task's agent is already running (forge list, forge stop).
  marker(container: string, task: string): string;
};

// forge-agent (container/forge-agent) carries the marker in its own command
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
