// `forge sync` keeps the head block of a stack's pull requests, and the place "n/N" of their titles, up to date when the stack changes
// (T-245): a pull request merged or closed, added or removed. Fichier critique : it decides when pull requests are edited under the
// human's name; the edit itself, with every check on the pull request, is writeHeadBlocks (pr-stack.ts).
// A pull request is not read or edited unless something changed: the program keeps, by ticket, the print of what it wrote last (the
// addresses and states of the list, the goal, the ticket's title; the places follow from the list) in its sync state file. The print is
// kept only once the whole stack was looked at, so a failure (a quota, a hole) is tried again at the next pass; a block whose marks were
// removed on GitHub is said once, at the pass that finds it, then left alone until the stack changes again.
import { createHash } from "node:crypto";
import type { Context } from "../../../../shared/src/system/context.ts";
import { recordedPrNumber, type StackState } from "../../../../shared/src/safe-text/pr-stack-head.ts";
import { ticketTopic } from "../../../../shared/src/safe-text/pr-title.ts";
import type { TicketStack } from "../host/stack.ts";
import type { PrHeadRead } from "./pr-head.ts";
import { writeHeadBlocks } from "./pr-stack.ts";
import type { PrLine } from "./sync-notes.ts";

// The state of the list for what `forge sync` read of a pull request; null for what is not a pull request of the list.
const STATE_OF: Record<PrLine["state"], StackState | null> = { open: "open", merged: "merged", elsewhere: "merged", closed: "closed", none: null };

/** The print of the block as it would be written: the sub-tasks with their addresses and states, the goal, the topic, the title. */
export function headPrint(t: Pick<TicketStack, "id" | "title" | "subtasks">, states: ReadonlyMap<string, StackState>, goal: string | undefined, topic: string): string {
  const list = t.subtasks.map((s) => [s.id, s.pr, states.get(s.id)]);
  return createHash("sha256").update(JSON.stringify([t.id, t.title, goal ?? null, topic, list])).digest("hex");
}

/**
 * Brings the block of the ticket's pull requests up to date after the pass read their states (`lines`). `prints` is the memory of the
 * state file, changed here (the ticket's print is set once the stack was looked at). Never throws for GitHub: one line by `say`.
 * Nothing is read or edited when the print is the one already written, or for a stack that has never been several pull requests.
 */
export async function syncHeadBlock(
  ctx: Context, root: string, ownerRepo: string, t: Pick<TicketStack, "id" | "title" | "subtasks">, lines: readonly PrLine[],
  head: PrHeadRead, prints: Record<string, string>, say: (line: string) => void,
): Promise<void> {
  const had = prints[t.id] !== undefined;
  if (t.subtasks.length < 2 && !had) return;
  // The list is the stack as the host says it; each of its pull requests must have been read this pass, at the address forge recorded
  // in this repository. A hole is left to the next pass (forge ship says it, and a wrong "n of N" is worse than a late block).
  const states = new Map<string, StackState>();
  for (const s of t.subtasks) {
    const state = STATE_OF[lines.find((l) => l.subtask === s.id)?.state ?? "none"];
    if (state === null || s.pr === null || recordedPrNumber(ownerRepo, s.pr) === null) return;
    states.set(s.id, state);
  }
  const topic = head.topic ?? ticketTopic(t.title);
  const print = headPrint(t, states, head.goal, topic);
  if (prints[t.id] === print) return;
  const written = await writeHeadBlocks(ctx, root, ownerRepo, t, new Map(), {
    ...(head.goal === undefined ? {} : { goal: head.goal }), say, hadSeveral: had || t.subtasks.length >= 2, places: { topic },
  });
  // Every pull request was looked at (written, unchanged, or left alone and said): this print is the one to compare with next time.
  if (written.length === t.subtasks.length && written.every((w) => w.why !== "refused")) prints[t.id] = print;
}
