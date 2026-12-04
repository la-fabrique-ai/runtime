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

export const PILOT_MESSAGES_UNAVAILABLE = "pilot_messages_unavailable";
export function lacksPilotMessages(stderr: string): boolean {
  // Both feature checks are rejected by older CLIs before they can read their unfiltered transcript.
  return /^(?:Error: )?(?:pilot_messages_unavailable\b|Unknown option '--(?:typed-only|checked-send)'|--json only goes with\b|unknown command ['"]pilot['"])/.test(stderr.trim());
}

export function legacyPilotConversation(value: unknown): boolean {
  return !!value && typeof value === "object" && "version" in value && value.version === 1 &&
    "messages" in value && Array.isArray(value.messages) && !("accepts" in value) && !("truncated" in value);
}
