import { acceptsPilotInput, ACTION_KINDS, MAX_ACTION_PATH, MAX_ACTIONS, SESSION_STATES, type PilotAction, type PilotConversation, type PilotMessage } from "./pilot-conversation.ts";
import { isConversationId } from "./pilot-transcript.ts";

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/** A path as the control publishes one: relative, plain segments, no control or format character, bounded. */
function actionPath(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 4 * MAX_ACTION_PATH && [...value].length <= MAX_ACTION_PATH &&
    !/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(value) && value.split("/").every(part => part !== "" && part !== "." && part !== "..");
}

/**
 * The actions of a reading, checked again: one group per message, MAX_ACTIONS in all, each action a kind and, for a
 * read or a write only, a path, with no other key. Undefined when anything else is there: the reading then goes
 * without actions.
 */
export function pilotActions(value: unknown, messages: number): PilotAction[][] | undefined {
  if (!Array.isArray(value) || value.length !== messages) return;
  let total = 0;
  const groups: PilotAction[][] = [];
  for (const group of value) {
    if (!Array.isArray(group)) return;
    const actions: PilotAction[] = [];
    for (const action of group) {
      if (++total > MAX_ACTIONS || !action || typeof action !== "object" || !ACTION_KINDS.includes(action.kind) ||
        Object.keys(action).some(key => key !== "kind" && key !== "path")) return;
      if (!("path" in action)) actions.push({ kind: action.kind });
      else if ((action.kind === "read" || action.kind === "write") && actionPath(action.path)) actions.push({ kind: action.kind, path: action.path });
      else return;
    }
    groups.push(actions);
  }
  return groups;
}

export function pilotConversation(value: unknown): PilotConversation | undefined {
  if (!value || typeof value !== "object") return;
  const { version, session, conversation, accepts, truncated, messages, actions } = value as Partial<PilotConversation>;
  if (version !== 1 || !session || !SESSION_STATES.includes(session) || !Array.isArray(messages) || messages.length > 100) return;
  if (typeof accepts !== "boolean" || typeof truncated !== "boolean" || (accepts && !acceptsPilotInput(session))) return;
  if (conversation != null && (!isConversationId(conversation) || (!acceptsPilotInput(session) && session !== "blocked"))) return;
  const visible: PilotMessage[] = [];
  for (const m of messages) {
    if (!m || !["human", "pilot", "forge"].includes(m.who) || typeof m.text !== "string" ||
      m.text.length > 8192 || [...m.text].length > 4096 || typeof m.at !== "string" || !ISO_TIME.test(m.at) || !Number.isFinite(Date.parse(m.at))) return;
    visible.push({ who: m.who, at: m.at, text: m.text });
  }
  // Actions belong to a verified conversation; a host that sends none, or anything unexpected, is read without them.
  const groups = conversation == null ? undefined : pilotActions(actions, visible.length);
  return { version, session, ...(conversation == null ? {} : { conversation }), accepts, truncated, messages: visible, ...(groups ? { actions: groups } : {}) };
}
