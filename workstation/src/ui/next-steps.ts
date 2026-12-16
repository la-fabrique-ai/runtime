// The last block of a command that leaves something for the human to do (T-22):
// a blank line, a title, then one action each, the full command to copy alone
// on its line. Every command of the human's machine writes it through here;
// none writes its own "Next:" line.
//
// Colour only on a terminal: stdout a TTY, no NO_COLOR, TERM not "dumb", not
// --json. Elsewhere the same text comes out without an escape code, so what a
// program reads from these outputs (the lines before the block, the commands
// in it) is the same text.
import type { Context } from "../../../shared/src/system/context.ts";

export type NextAction = {
  // What to do, in a few words ("deploy the rest of the playbook").
  todo: string;
  // The complete command, host named. Two actions with the same command are one.
  command: string;
  // Why: each reason of each caller that asked for this command.
  why?: string[];
  // What it costs ("restarts the executors", "rebuilds an image: long", "asks for the key").
  cost?: string;
  // true: it can wait; false: it should not; absent: nothing said.
  canWait?: boolean;
  // An action not to repeat or to take care with: it is not drawn as a suggestion.
  warning?: boolean;
};

export type Style = { color: boolean };

// Whether colour is written. `env` and `isTTY` are injected for tests.
export function wantsColor(opts: { json?: boolean; env?: NodeJS.ProcessEnv; isTTY?: boolean } = {}): boolean {
  const env = opts.env ?? process.env;
  if (opts.json) return false;
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== "") return false;
  if (env.TERM === "dumb") return false;
  return (opts.isTTY ?? process.stdout.isTTY) === true;
}

const paint = (on: boolean, code: string, text: string): string => (on ? `\x1b[${code}m${text}\x1b[0m` : text);

// One action per command: the reasons add up (without repeating one), the
// costs too, and a warning or a "do not wait" wins over what the others say.
export function mergeActions(actions: readonly NextAction[]): NextAction[] {
  const byCommand = new Map<string, NextAction>();
  for (const a of actions) {
    const seen = byCommand.get(a.command);
    if (!seen) {
      byCommand.set(a.command, { ...a, why: [...new Set(a.why ?? [])] });
      continue;
    }
    seen.why = [...new Set([...(seen.why ?? []), ...(a.why ?? [])])];
    if (a.cost && !(seen.cost ?? "").split("; ").includes(a.cost)) seen.cost = seen.cost ? `${seen.cost}; ${a.cost}` : a.cost;
    if (a.canWait === false) seen.canWait = false;
    else if (seen.canWait === undefined) seen.canWait = a.canWait;
    if (a.warning) seen.warning = true;
  }
  return [...byCommand.values()];
}

// The lines of the block: none when there is no action.
export function nextStepsBlock(actions: readonly NextAction[], style: Style = { color: false }): string[] {
  const merged = mergeActions(actions);
  if (merged.length === 0) return [];
  const lines = ["", paint(style.color, "1", "To do next:")];
  for (const a of merged) {
    const notes = [
      ...(a.cost ? [`costs: ${a.cost}`] : []),
      ...(a.canWait === undefined ? [] : [a.canWait ? "can wait" : "do not wait"]),
    ];
    const because = a.why && a.why.length > 0 ? ` (${a.why.join("; ")})` : "";
    const head = `  ${a.todo}${because}${notes.length > 0 ? `: ${notes.join(", ")}` : ""}`;
    lines.push(a.warning ? paint(style.color, "33", head) : head);
    lines.push(`    ${paint(style.color, a.warning ? "1;33" : "1;36", a.command)}`);
  }
  return lines;
}

// Writes the block as the last thing of the command.
// `write` replaces ctx.out where standard output belongs to a program (forge sync --json, forge fetch --json).
export function printNextSteps(
  ctx: Context, actions: readonly NextAction[], opts: { json?: boolean; color?: boolean; write?: (line: string) => void } = {},
): void {
  const color = opts.color ?? wantsColor({ json: opts.json });
  const write = opts.write ?? ((l: string) => ctx.out(l));
  for (const line of nextStepsBlock(actions, { color })) write(line);
}
