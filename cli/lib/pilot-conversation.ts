/** Public wire format. Only these fields cross from the control to the screen. */
export const SESSION_STATES = ["none", "idle", "working", "done", "blocked", "exited", "lost", "unknown"] as const;
export type SessionState = typeof SESSION_STATES[number];
export function acceptsPilotInput(state: unknown): state is "idle" | "working" | "done" {
  return state === "idle" || state === "working" || state === "done";
}

export function pilotSessionAbsent(state: SessionState): boolean {
  return state === "none" || state === "lost" || state === "exited";
}

export interface PilotMessage { who: "human" | "pilot" | "forge"; at: string; text: string }
/**
 * What the Pilot did with a tool: its kind, from this closed list, and the path of the project file a read or a write
 * was about (relative to the workspace). Nothing else of a tool call crosses: no name, command, query, prompt, address,
 * result, nor its time.
 */
export const ACTION_KINDS = ["read", "write", "command", "search", "agent", "web", "other"] as const;
export type PilotAction = { kind: "read" | "write"; path?: string } | { kind: Exclude<typeof ACTION_KINDS[number], "read" | "write"> };
export const MAX_ACTIONS = 200;
export const MAX_ACTION_PATH = 200;
/** `actions`, when present, has one group per message: the actions that follow it, in the journal's order. */
export interface PilotConversation { version: 1; session: SessionState; conversation?: string; accepts: boolean; truncated: boolean; messages: PilotMessage[]; actions?: PilotAction[][] }

