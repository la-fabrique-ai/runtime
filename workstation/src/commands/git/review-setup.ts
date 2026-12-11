// `forge review setup`, and « Your review command » in the loop (la-fabrique-ai/runtime#335): the review command set
// from forge instead of written by hand in `review.json`. Two models, a tool that takes a range and a tool run in the
// folder of the top of the stack ({tree}), or the user's own words; the file written is shown. An existing command is
// replaced only after a yes. No tool is named: the user types their own program.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { checkReviewCommand, reviewSettingsPath, reviewSettingsText } from "../../services/review/command.ts";

// What each model puts after the program and its options; the last one is the user's whole command.
const MODELS = [
  { label: "A tool that takes a range: <program> {base}...{head}", tail: ["{base}...{head}"] },
  { label: "A tool run in the folder of the top of the stack: <program> {tree} {base}", tail: ["{tree}", "{base}"] },
  { label: "My own command, with {clone}, {base}, {head} or {tree}", tail: null },
] as const;

export async function cmdReviewSetup(ctx: Context): Promise<number> {
  const path = reviewSettingsPath();
  if (existsSync(path)) {
    ctx.out(`Your review command, in ${path}:`);
    ctx.out(printableText(readFileSync(path, "utf8").trimEnd()));
    // An existing setting is overwritten only after a yes; anything else keeps it.
    if ((await ctx.prompt.confirm("Replace it?")) !== true) {
      ctx.out("Kept: nothing written.");
      return 0;
    }
  }
  const n = await ctx.prompt.pick("Your review command", MODELS.map((m) => m.label));
  if (n === null) return nothing(ctx);
  const tail = MODELS[n - 1]!.tail;
  const line = await ctx.prompt.ask(tail === null
    ? "The command, its words separated by spaces (a word with a space in it: write the file by hand, docs/commands.md)"
    : `The program and its options, before ${tail.join(" ")}`);
  const words = (line ?? "").trim().split(/\s+/).filter((w) => w !== "");
  if (words.length === 0) return nothing(ctx);
  const command = checkReviewCommand(tail === null ? words : [...words, ...tail], "Your command");
  const text = reviewSettingsText(command);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
  ctx.out(`Wrote ${path}:`);
  ctx.out(printableText(text.trimEnd()));
  return 0;
}

function nothing(ctx: Context): number {
  ctx.out("Nothing written.");
  return 1;
}
