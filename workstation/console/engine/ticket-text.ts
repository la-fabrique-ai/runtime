// What the console shows of a ticket's text (T-147): the QA's summary when the ticket has one, else the ticket's own text. The
// console renders markdown, and the summary is an agent's text: it is shown as data, named as such, in a code block that its text
// cannot close, so no link, image or mention in it acts; control characters are cleaned.
import { printableText } from "../../../shared/src/safe-text/printable.ts";
import { INVISIBLE } from "../../../shared/src/safe-text/title.ts";
import { ticketText } from "../../../shared/src/ticket/dossier-text.ts";

export function consoleTicketText(description: string, dossier: { summary?: string | null } | null | undefined): string {
  const shown = ticketText(description, dossier);
  const text = printableText(shown).replace(INVISIBLE, "");
  if (shown === description) return text;
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((run) => run[0].length));
  const fence = "`".repeat(longest + 1);
  return `Summary written by the QA (an agent's text, shown as it is):\n\n${fence}\n${text}\n${fence}`;
}

/** The summary of the QA's dossier, cleaned like the description: its own field of the detail, absent when there is none. */
export function qaSummaryOf(dossier: { summary?: string | null } | null | undefined): { qaSummary?: string } {
  const text = typeof dossier?.summary === "string" ? printableText(dossier.summary).replace(INVISIBLE, "").trim() : "";
  return text === "" ? {} : { qaSummary: text.slice(0, 16_384) };
}
