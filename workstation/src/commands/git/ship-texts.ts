// The text of the pull requests forge ship is about to publish (spec T-24): the
// title and body the team proposed, shown to the human, who publishes them,
// edits them, takes the mechanical text instead, or stops. Nothing written in a
// container reaches GitHub under the human's name without passing here. The team's text is
// shown as it will leave: made inert by the four checks (T-140); a text that fails them cannot
// be published as it is. A text the human edits is theirs: only the size and the secrets apply.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printable, printableText } from "../../../../shared/src/safe-text/printable.ts";
import { parseProposal } from "../../../../shared/src/ticket/review.ts";
import { ownBody } from "../../../../shared/src/safe-text/pr-check.ts";
import { TOUR_PLACEHOLDER_COMMIT, tourBlockPreview, tourBlockRoom, type TourBlockInput } from "../../../../shared/src/safe-text/pr-tour-block.ts";
import { composeStackHead, headBlockRoom, type StackHeadInput } from "../../../../shared/src/safe-text/pr-stack-head.ts";
import { cleanPrText, closedIssues, publishedText, withAuthorLine, type PrText, type TextBy } from "../../services/git/pr-text.ts";

export type TextItem = {
  branch: string; n: number; total: number;
  // Absent: no proposal of the team (none): the text starts as the mechanical one.
  proposal?: PrText;
  // The title and body of the open pull request, when there is one: the proposal then replaces them.
  open?: { url: string; text: PrText };
  // The mechanical text (the commits' subjects): shown and checked like the proposal when it is taken.
  mechanical: () => Promise<PrText>;
  // T-156: the data of the summary of the walkthrough that ends the pull request (never a text); absent: none.
  tour?: TourBlockInput;
  // T-245: the data of the head block of a ticket with several pull requests, the list as it is known now (never a text); absent: none.
  head?: StackHeadInput;
};

// What to do with one pull request: the text to publish, author line included (the mechanical text too: it is shown and checked),
// or null to keep the text GitHub has (an open one).
// `tour`: the summary's data and the block as it was shown; the publisher composes it again and compares (services/git/pr.ts).
// `head`: the same for the head block of the stack (T-245).
export type TextChoice = { text: PrText; by: TextBy; tour?: { input: TourBlockInput; shown: string }; head?: { input: StackHeadInput; shown: string } } | null;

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
export async function confirmTexts(ctx: Context, items: TextItem[]): Promise<Map<string, TextChoice>> {
  const out = new Map<string, TextChoice>();
  for (const item of items) {
    let mechanical = item.proposal === undefined;
    // `source` is the text as written (and as the editor gets it); `text` is what is published: the same, with the author line.
    let source = cleanPrText(item.proposal ?? await item.mechanical());
    // The team's text, until the human edits it: then it is theirs.
    let by: TextBy = "agent";
    const label = `${item.branch} (pull request ${item.n} of ${item.total})`;
    let edited = false;
    for (;;) {
      // The checks and the bound are on the text as written; what is shown, kept and published is the text they return
      // (made inert when the team wrote it), with the line forge adds.
      const checked = publishedText(source, by);
      const problems = checked.ok ? [] : checked.problems;
      const shown = checked.ok ? checked.text : source;
      const text = withAuthorLine(shown);
      if (item.open) show(ctx, `${label}: the open pull request ${printable(item.open.url)} says:`, cleanPrText(item.open.text), false);
      // The text that can be published is shown whole, never cut: it is what goes out, and the human validates exactly it.
      const complete = show(ctx, `${label}: ${mechanical ? "the mechanical text (the commits' subjects):" : item.proposal ? "the team proposes:" : "your text:"}`, text, problems.length === 0);
      for (const p of problems) ctx.out(`  ${edited ? "your text is still refused" : "refused"}: ${p}`);
      if (checked.ok && (checked.text.title !== source.title || checked.text.body !== source.body)) {
        ctx.out("  links show their address, and mentions, closing words and remote images are made inert: this is the text as it will leave");
      }
      // The summary of the walkthrough, composed by the program after the checks: shown whole, as it will leave but for the
      // commit, which only signing makes known.
      // The head block of the stack leads the text (T-245): composed from the data, shown whole, with the list as it is known now.
      const ownLength = [...ownBody(text.body)].length;
      let headShown = "";
      let headRefused = false;
      if (item.head !== undefined && checked.ok) {
        const h = composeStackHead(item.head, headBlockRoom(ownLength));
        if (!h.ok) { headRefused = true; for (const p of h.problems) ctx.out(`  ${edited ? "your text is still refused" : "refused"}: the head block of the stack: ${printable(p)}`); }
        else if (h.block !== "") {
          headShown = h.block;
          ctx.out("  forge adds this block of the stack above the text (the pull requests not open yet are \"to open\", without a link; once all are open, forge writes the links into each):");
          for (const l of h.block.split("\n")) ctx.out(`  | ${printable(l)}`);
        }
      }
      const block = item.tour !== undefined && checked.ok ? tourBlockPreview(item.tour, tourBlockRoom(ownLength + (headShown === "" ? 0 : [...headShown].length + 2))) : "";
      if (item.tour !== undefined && checked.ok) {
        if (block === "") ctx.out("  the pull request ends with no summary of the walkthrough: the text leaves no room for it");
        else {
          ctx.out("  then forge adds this summary of the walkthrough (the whole one is in the console):");
          for (const l of block.split("\n")) ctx.out(`  | ${printable(l)}`);
          ctx.out(`  its links go to the files at the commit that signing makes known (${TOUR_PLACEHOLDER_COMMIT.slice(0, 7)}… here); a file that commit does not hold as it was tested is shown without a link, and with no identical tree there is no link`);
        }
      }
      // Not refused, but never silent: merging the pull request closes these issues (read on the text that is published;
      // the team's closing words are inert, so this is the human's own text).
      const closes = closedIssues(text);
      if (closes.length > 0) ctx.out(`  this text closes ${closes.join(", ")}: merging the pull request closes ${closes.length === 1 ? "that issue" : "those issues"}`);
      // Nothing is published that was not shown whole.
      const publishable = problems.length === 0 && complete && !headRefused;
      const use = item.open ? "Replace the title and body of the open pull request with this text" : "Open the pull request with this text";
      // Once taken, the mechanical text is the text: it is not offered again.
      const keep = item.open ? "Keep the text on GitHub" : mechanical ? null : "Use the mechanical text (the commits' subjects)";
      const options = [...(publishable ? [use] : []), "Edit it", ...(keep ? [keep] : []), "Stop: ship nothing"];
      const picked = await ctx.prompt.pick(`Text of ${item.branch}'s pull request?`, options);
      const choice = picked === null ? "Stop: ship nothing" : options[picked - 1];
      if (choice === use && publishable) { out.set(item.branch, { text, by, ...(block !== "" && item.tour !== undefined ? { tour: { input: item.tour, shown: block } } : {}), ...(headShown !== "" && item.head !== undefined ? { head: { input: item.head, shown: headShown } } : {}) }); break; }
      if (choice === keep && item.open) { out.set(item.branch, null); break; }
      if (choice === keep) { source = cleanPrText(await item.mechanical()); mechanical = true; edited = false; by = "agent"; continue; }
      if (choice === "Edit it") {
        // The editor gets the text as it was shown: the human edits what they saw.
        const given = { title: shown.title, body: shown.body };
        const written = ctx.prompt.edit ? await ctx.prompt.edit(`Text of ${item.branch}'s pull request`, `${given.title}\n\n${given.body}\n`) : null;
        if (!ctx.prompt.edit) { ctx.out("  no editor: set $VISUAL or $EDITOR, or choose another answer"); continue; }
        // The prompt says why itself when it ran no editor (none defined, or it failed); null here is that.
        if (written === null) { ctx.out("  no text came back from the editor: the text stays as it was"); continue; }
        const p = parseProposal(written);
        if (p === null) {
          ctx.out("  the file came back empty: the text stays as it was");
          continue;
        }
        const next = cleanPrText(p);
        if (next.title === given.title && next.body === given.body) {
          ctx.out("  the text came back unchanged: nothing changed. Did the editor return before you saved (code without -w, say)? Use one that waits ($VISUAL or $EDITOR, e.g. code -w)");
          continue;
        }
        source = next;
        by = "human";
        mechanical = false;
        edited = true;
        continue;
      }
      throw new ForgeError(`nothing shipped: the text of ${item.branch}'s pull request was not confirmed`);
    }
  }
  return out;
}
