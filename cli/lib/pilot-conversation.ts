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
export interface PilotConversation { version: 1; session: SessionState; conversation?: string; accepts: boolean; truncated: boolean; messages: PilotMessage[] }
