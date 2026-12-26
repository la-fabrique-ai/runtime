// A comment's text as the ticket's thread shows it: the one cleaning, shared by the engine (which cleans what the host sends) and the
// screen (which compares what the human typed with what the host gives back), so the two never drift apart.
import { printableText } from "./printable.ts";
import { INVISIBLE } from "./title.ts";

export const THREAD_TEXT = 8_192;

export const threadText = (text: string): string => printableText(text.replace(/\r\n?/g, "\n")).replace(INVISIBLE, "").trim().slice(0, THREAD_TEXT);
