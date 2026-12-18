// The text of the pull requests forge ship is about to publish (spec T-24): the
// title and body the team proposed, shown to the human, who publishes them,
// edits them, takes the mechanical text instead, or stops. Nothing written in a
// container reaches GitHub under the human's name without passing here, and a
// text that fails the checks of pr-text.ts cannot be published as it is.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printable, printableText } from "../../../../shared/src/safe-text/printable.ts";
import { parseProposal } from "../../../../shared/src/ticket/review.ts";
import { cleanPrText, closedIssues, escapeFragments, onlyEscapesRefuse, prTextProblems, type PrText } from "../../services/git/pr-text.ts";

export type TextItem = {
  branch: string; n: number; total: number;
  // Absent: no proposal of the team (none): the text starts as the mechanical one.
  proposal?: PrText;
  // The title and body of the open pull request, when there is one: the proposal then replaces them.
  open?: { url: string; text: PrText };
  // The mechanical text (the commits' subjects): shown and checked like the proposal when it is taken.
  mechanical: () => Promise<PrText>;
};

// What to do with one pull request: the text to publish (the mechanical text
// too: it is shown and checked), or null to keep the text GitHub has (an open one).
// `allowEscapes`: the human saw the escaped characters of this very text and let it pass (pr-text.ts).
export type TextChoice = { text: PrText; allowEscapes: boolean } | null;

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
    let edited = false;
    for (;;) {
      const problems = prTextProblems(text, ownerRepo);
      if (item.open) show(ctx, `${label}: the open pull request ${printable(item.open.url)} says:`, cleanPrText(item.open.text), false);
      show(ctx, `${label}: ${mechanical ? "the mechanical text (the commits' subjects):" : item.proposal ? "the team proposes:" : "your text:"}`, text, problems.length === 0);
      for (const p of problems) ctx.out(`  ${edited ? "your text is still refused" : "refused"}: ${p}`);
      // The only refusal is a character written as an entity or behind a backslash (a glob in a commit's subject, say):
      // the exact fragments are shown, and the human may let this text pass. "No" is the default and publishes nothing.
      if (onlyEscapesRefuse(text, ownerRepo)) {
        ctx.out("  these characters are written as an entity or behind a backslash; GitHub reads them (outside a code span; inside one it shows them as written):");
        for (const f of escapeFragments(text)) ctx.out(`    ${f.where}: written «${printable(f.written)}», shown «${printable(f.shown)}»`);
        if (await ctx.prompt.confirm("Publish this text as it is?") === true) { out.set(item.branch, { text, allowEscapes: true }); break; }
        ctx.out("  not published as it is");
      }
      // Not refused, but never silent: merging the pull request closes these issues.
      const closes = closedIssues(text);
      if (closes.length > 0) ctx.out(`  this text closes ${closes.join(", ")}: merging the pull request closes ${closes.length === 1 ? "that issue" : "those issues"}`);
      const use = item.open ? "Replace the title and body of the open pull request with this text" : "Open the pull request with this text";
      // Once taken, the mechanical text is the text: it is not offered again.
      const keep = item.open ? "Keep the text on GitHub" : mechanical ? null : "Use the mechanical text (the commits' subjects)";
      const options = [...(problems.length === 0 ? [use] : []), "Edit it", ...(keep ? [keep] : []), "Stop: ship nothing"];
      const picked = await ctx.prompt.pick(`Text of ${item.branch}'s pull request?`, options);
      const choice = picked === null ? "Stop: ship nothing" : options[picked - 1];
      if (choice === use && problems.length === 0) { out.set(item.branch, { text, allowEscapes: false }); break; }
      if (choice === keep && item.open) { out.set(item.branch, null); break; }
      if (choice === keep) { text = cleanPrText(await item.mechanical()); mechanical = true; continue; }
      if (choice === "Edit it") {
        const written = ctx.prompt.edit ? await ctx.prompt.edit(`Text of ${item.branch}'s pull request`, `${text.title}\n\n${text.body}\n`) : null;
        if (!ctx.prompt.edit) { ctx.out("  no editor: set $VISUAL or $EDITOR, or choose another answer"); continue; }
        // The prompt says why itself when it ran no editor (none defined, or it failed); null here is that.
        if (written === null) { ctx.out("  no text came back from the editor: the text stays as it was"); continue; }
        const p = parseProposal(written);
        if (p === null) {
          ctx.out("  the file came back empty: the text stays as it was. An editor that returns at once (code without -w) leaves it unwritten: use one that waits ($VISUAL or $EDITOR, e.g. code -w)");
          continue;
        }
        text = cleanPrText(p);
        mechanical = false;
        edited = true;
        continue;
      }
      throw new ForgeError(`nothing shipped: the text of ${item.branch}'s pull request was not confirmed`);
    }
  }
  return out;
}
