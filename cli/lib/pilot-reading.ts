import { acceptsPilotInput, SESSION_STATES, type PilotConversation, type PilotMessage } from "./pilot-conversation.ts";
import { isConversationId } from "./pilot-transcript.ts";

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export function pilotConversation(value: unknown): PilotConversation | undefined {
  if (!value || typeof value !== "object") return;
  const { version, session, conversation, accepts, truncated, messages } = value as Partial<PilotConversation>;
  if (version !== 1 || !session || !SESSION_STATES.includes(session) || !Array.isArray(messages) || messages.length > 100) return;
  if (typeof accepts !== "boolean" || typeof truncated !== "boolean" || (accepts && !acceptsPilotInput(session))) return;
  if (conversation != null && (!isConversationId(conversation) || (!acceptsPilotInput(session) && session !== "blocked"))) return;
  const visible: PilotMessage[] = [];
  for (const m of messages) {
    if (!m || !["human", "pilot", "forge"].includes(m.who) || typeof m.text !== "string" ||
      m.text.length > 8192 || [...m.text].length > 4096 || typeof m.at !== "string" || !ISO_TIME.test(m.at) || !Number.isFinite(Date.parse(m.at))) return;
    visible.push({ who: m.who, at: m.at, text: m.text });
  }
  return { version, session, ...(conversation == null ? {} : { conversation }), accepts, truncated, messages: visible };
}
