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

// Copies, caractère pour caractère, de celles de pilot-transcript.ts, qui reste autonome (il tourne seul
// dans le contrôle, lu comme texte par l'hôte) : le reste de forge lit celles-ci. Un test garde les deux
// d'accord (tests/pilot-messages.test.ts).
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
// An OpenCode session: ses_ and 26 letters and digits (ses_dae338123ffeIi9SLrgD6R1k80).
const OPENCODE_SESSION = /^ses_[\dA-Za-z]{26}$/;

export function isConversationId(value: unknown): value is string {
  return typeof value === "string" && ((value.length === 36 && UUID.test(value)) || OPENCODE_SESSION.test(value));
}

// A technical envelope can follow a line of user text. An inline component
// name in prose and a comparison such as x<y are ordinary keyboard input.
export function isConversationText(text: string): boolean {
  const prose = text.replace(/(\S[^\S\n]*)<[A-Z][A-Za-z0-9]*>/gu, "$1");
  return !/<\/?[a-zA-Z][\w:.-]*(?:\s[^<>]*?)?\/?>/u.test(prose);
}
