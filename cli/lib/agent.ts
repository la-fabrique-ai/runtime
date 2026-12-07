// The agent seam. forge runs Claude Code by default, or OpenAI's Codex CLI
// (`project.agent`, `project.executors.agent`, `project.control.agent`); what
// identifies the agent's process, and which program a container runs, lives here.
export type Agent = {
  // Text that appears in the agent's process command line. Used to tell
  // whether a task's agent is already running (forge list, forge stop).
  marker(container: string, task: string): string;
};

// forge-agent (container/forge-agent) carries the marker in its own command
// line and runs the agent (claude or codex) as its child.
export const AGENT: Agent = {
  marker: (container, task) => `--forge-task ${container}-${task}`,
};

// The program a container runs. Written by converge in AGENT_KIND_PATH (root,
// 644), which forge-agent reads: the agent cannot switch it.
export type AgentKind = "claude" | "codex";
export const AGENT_KINDS: readonly AgentKind[] = ["claude", "codex"];
export const AGENT_KIND_PATH = "/etc/forge/agent";

export function isAgentKind(v: unknown): v is AgentKind {
  return typeof v === "string" && (AGENT_KINDS as readonly string[]).includes(v);
}

export const agentLabel = (kind: AgentKind): string => (kind === "codex" ? "Codex" : "Claude Code");
