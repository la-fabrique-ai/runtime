// The text of the pull requests forge ship is about to publish (spec T-24): the
// title and body the team proposed, shown to the human, who publishes them,
// edits them, takes the mechanical text instead, or stops. Nothing written in a
// container reaches GitHub under the human's name without passing here, and a
// text that fails the checks of pr-text.ts cannot be published as it is.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printable, printableText } from "../../../../shared/src/safe-text/printable.ts";
import { parseProposal } from "../../../../shared/src/ticket/review.ts";
import { cleanPrText, closedIssues, prTextProblems, type PrText } from "../../services/git/pr-text.ts";

export type TextItem = {
  branch: string; n: number; total: number;
  // Absent: no proposal of the team (none, or its title is only a block name): the text starts as the mechanical one.
  proposal?: PrText;
  // The title and body of the open pull request, when there is one: the proposal then replaces them.
  open?: { url: string; text: PrText };
  // The mechanical text (the commits' subjects): shown and checked like the proposal when it is taken.
  mechanical: () => Promise<PrText>;
};

// What to do with one pull request: the text to publish (the mechanical text
// too: it is shown and checked), or null to keep the text GitHub has (an open one).
export type TextChoice = PrText | null;

const SHOWN_LINES = 40;

function show(ctx: Context, heading: string, t: PrText, whole: boolean): void {
  ctx.out(heading);
  ctx.out(`  title: ${printable(t.title).slice(0, 400)}`);
  const lines = printableText(t.body).split("\n");
  const shown = whole ? lines : lines.slice(0, SHOWN_LINES);
  // A line is shown whole when the text can be published: what is published is what was seen.
  for (const l of shown) ctx.out(`  | ${whole ? l : l.slice(0, 400)}`);
  if (shown.length < lines.length) ctx.out(`  | … ${lines.length - shown.length} more lines`);
}

// One question per item that has a text to publish or replace. A "no" (stop, or
// no terminal to ask) throws: nothing has been signed or pushed yet.
export async function confirmTexts(ctx: Context, ownerRepo: string, items: TextItem[]): Promise<Map<string, TextChoice>> {
  const out = new Map<string, TextChoice>();
  for (const item of items) {
    let mechanical = item.proposal === undefined;
    let text = cleanPrText(item.proposal ?? await item.mechanical());
    const label = `${item.branch} (pull request ${item.n} of ${item.total})`;
    for (;;) {
      const problems = prTextProblems(text, ownerRepo);
      if (item.open) show(ctx, `${label}: the open pull request ${printable(item.open.url)} says:`, cleanPrText(item.open.text), false);
      show(ctx, `${label}: ${mechanical ? "the mechanical text (the commits' subjects):" : item.proposal ? "the team proposes:" : "your text:"}`, text, problems.length === 0);
      for (const p of problems) ctx.out(`  refused: ${p}`);
      // Not refused, but never silent: merging the pull request closes these issues.
      const closes = closedIssues(text);
      if (closes.length > 0) ctx.out(`  this text closes ${closes.join(", ")}: merging the pull request closes ${closes.length === 1 ? "that issue" : "those issues"}`);
      const use = item.open ? "Replace the title and body of the open pull request with this text" : "Open the pull request with this text";
      // Once taken, the mechanical text is the text: it is not offered again.
      const keep = item.open ? "Keep the text on GitHub" : mechanical ? null : "Use the mechanical text (the commits' subjects)";
      const options = [...(problems.length === 0 ? [use] : []), "Edit it", ...(keep ? [keep] : []), "Stop: ship nothing"];
      const picked = await ctx.prompt.pick(`Text of ${item.branch}'s pull request?`, options);
      const choice = picked === null ? "Stop: ship nothing" : options[picked - 1];
      if (choice === use && problems.length === 0) { out.set(item.branch, text); break; }
      if (choice === keep && item.open) { out.set(item.branch, null); break; }
      if (choice === keep) { text = cleanPrText(await item.mechanical()); mechanical = true; continue; }
      if (choice === "Edit it") {
        const written = ctx.prompt.edit ? await ctx.prompt.edit(`Text of ${item.branch}'s pull request`, `${text.title}\n\n${text.body}\n`) : null;
        if (!ctx.prompt.edit) ctx.out("  no editor: set $VISUAL or $EDITOR, or choose another answer");
        const p = written === null ? null : parseProposal(written);
        if (p === null) { if (ctx.prompt.edit) ctx.out("  nothing written: the text stays as it was"); continue; }
        text = cleanPrText(p);
        mechanical = false;
        continue;
      }
      throw new ForgeError(`nothing shipped: the text of ${item.branch}'s pull request was not confirmed`);
    }
  }
  return out;
}
