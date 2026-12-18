// The text of the pull requests forge ship is about to publish (spec T-24): the
// title and body the team proposed, shown to the human, who publishes them,
// edits them, takes the mechanical text instead, or stops. Nothing written in a
// container reaches GitHub under the human's name without passing here, and a
// text that fails the checks of pr-text.ts cannot be published as it is.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printable, printableText } from "../../../../shared/src/safe-text/printable.ts";
import { parseProposal } from "../../../../shared/src/ticket/review.ts";
import { cleanPrText, closedIssues, neutralizePrText, prTextProblems, type PrText } from "../../services/git/pr-text.ts";

export type TextItem = {
  branch: string; n: number; total: number;
  // Absent: no proposal of the team (none): the text starts as the mechanical one.
  proposal?: PrText;
  // The title and body of the open pull request, when there is one: the proposal then replaces them.
  open?: { url: string; text: PrText };
  // The mechanical text (the commits' subjects): shown and checked like the proposal when it is taken.
  mechanical: () => Promise<PrText>;
};

// What to do with one pull request: the text to publish (the neutralized one, the mechanical text too: it is shown and checked),
// or null to keep the text GitHub has (an open one).
export type TextChoice = { text: PrText } | null;

const SHOWN_LINES = 40;

// Returns whether what was printed is the text itself, every character of it:
// only then may a yes publish it (what is published is what was seen).
function show(ctx: Context, heading: string, t: PrText, whole: boolean): boolean {
  ctx.out(heading);
  const title = printable(t.title);
  ctx.out(`  title: ${whole ? title : title.slice(0, 400)}`);
  const body = printableText(t.body);
  const lines = body.split("\n");
  const shown = whole ? lines : lines.slice(0, SHOWN_LINES);
  for (const l of shown) ctx.out(`  | ${whole ? l : l.slice(0, 400)}`);
  if (shown.length < lines.length) ctx.out(`  | … ${lines.length - shown.length} more lines`);
  return whole && title === t.title && body === t.body;
}

// One question per item that has a text to publish or replace. A "no" (stop, or
// no terminal to ask) throws: nothing has been signed or pushed yet.
export async function confirmTexts(ctx: Context, ownerRepo: string, items: TextItem[]): Promise<Map<string, TextChoice>> {
  const out = new Map<string, TextChoice>();
  for (const item of items) {
    let mechanical = item.proposal === undefined;
    // `source` is the text as written (and as the editor gets it); `text` is what would be published: forge neutralizes what GitHub would decode.
    let source = cleanPrText(item.proposal ?? await item.mechanical());
    const label = `${item.branch} (pull request ${item.n} of ${item.total})`;
    let edited = false;
    for (;;) {
      const n = neutralizePrText(source);
      const text = n.text;
      const problems = n.refusal ? [n.refusal] : prTextProblems(text, ownerRepo);
      if (item.open) show(ctx, `${label}: the open pull request ${printable(item.open.url)} says:`, cleanPrText(item.open.text), false);
      // The text that can be published is shown whole, never cut: it is what goes out, and the human validates exactly it.
      const complete = show(ctx, `${label}: ${mechanical ? "the mechanical text (the commits' subjects):" : item.proposal ? "the team proposes:" : "your text:"}`, text, problems.length === 0);
      if (n.count > 0 && !n.refusal) ctx.out(`  forge neutralized ${n.count} character${n.count === 1 ? "" : "s"} (a backslash before a punctuation mark doubled, an ampersand that opens a character reference written as &amp;): GitHub shows the text above exactly as written`);
      for (const p of problems) ctx.out(`  ${edited ? "your text is still refused" : "refused"}: ${p}`);
      // Not refused, but never silent: merging the pull request closes these issues (read on the text that is published).
      const closes = closedIssues(text);
      if (closes.length > 0) ctx.out(`  this text closes ${closes.join(", ")}: merging the pull request closes ${closes.length === 1 ? "that issue" : "those issues"}`);
      // Nothing is published that was not shown whole.
      const publishable = problems.length === 0 && complete;
      const use = item.open ? "Replace the title and body of the open pull request with this text" : "Open the pull request with this text";
      // Once taken, the mechanical text is the text: it is not offered again.
      const keep = item.open ? "Keep the text on GitHub" : mechanical ? null : "Use the mechanical text (the commits' subjects)";
      const options = [...(publishable ? [use] : []), "Edit it", ...(keep ? [keep] : []), "Stop: ship nothing"];
      const picked = await ctx.prompt.pick(`Text of ${item.branch}'s pull request?`, options);
      const choice = picked === null ? "Stop: ship nothing" : options[picked - 1];
      if (choice === use && publishable) { out.set(item.branch, { text }); break; }
      if (choice === keep && item.open) { out.set(item.branch, null); break; }
      if (choice === keep) { source = cleanPrText(await item.mechanical()); mechanical = true; edited = false; continue; }
      if (choice === "Edit it") {
        const written = ctx.prompt.edit ? await ctx.prompt.edit(`Text of ${item.branch}'s pull request`, `${source.title}\n\n${source.body}\n`) : null;
        if (!ctx.prompt.edit) { ctx.out("  no editor: set $VISUAL or $EDITOR, or choose another answer"); continue; }
        // The prompt says why itself when it ran no editor (none defined, or it failed); null here is that.
        if (written === null) { ctx.out("  no text came back from the editor: the text stays as it was"); continue; }
        const p = parseProposal(written);
        if (p === null) {
          ctx.out("  the file came back empty: the text stays as it was");
          continue;
        }
        const next = cleanPrText(p);
        if (next.title === source.title && next.body === source.body) {
          ctx.out("  the text came back unchanged: nothing changed. Did the editor return before you saved (code without -w, say)? Use one that waits ($VISUAL or $EDITOR, e.g. code -w)");
          continue;
        }
        source = next;
        mechanical = false;
        edited = true;
        continue;
      }
      throw new ForgeError(`nothing shipped: the text of ${item.branch}'s pull request was not confirmed`);
    }
  }
  return out;
}
