// The options of the commands that move a ticket forward (forge ticket new, prepare, ticket note,
// tell, spec request, request-change, approve, answer, cancel, retry): each is checked here, the same
// way for every command that takes it.
import { readFileSync } from "node:fs";
import { ForgeError } from "../../../../../shared/src/system/context.ts";
import { UsageError } from "../../../../../shared/src/workstation-api/envelope.ts";
import { isGesture, isLabel } from "../../../../../shared/src/ticket/model.ts";

export type GestureOptions = {
  host?: string; json?: boolean; by?: string; gesture?: string; revision?: string; bodyFile?: string; accept?: boolean;
  // forge ticket new.
  title?: string; repository?: string; base?: string;
};

// A text of the human, read whole from its file.
export function bodyOf(file: string | undefined, usage: string): string {
  if (file === undefined) throw new UsageError(`--body-file is required: ${usage}`);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    throw new ForgeError(`cannot read ${file}: ${(e as NodeJS.ErrnoException).code ?? String(e)}`);
  }
  if (text.trim() === "") throw new ForgeError(`${file} is empty: nothing was sent`);
  return text;
}

export function revisionOf(v: string | undefined, usage: string, min: number): number {
  if (v === undefined || !/^(0|[1-9][0-9]{0,8})$/.test(v) || Number(v) < min) throw new UsageError(`--revision takes a number from ${min}: ${usage}`);
  return Number(v);
}

export function byOf(v: string | undefined): { by?: string } {
  if (v === undefined) return {};
  if (!isLabel(v)) throw new UsageError("--by takes a name of one line, at most 64 bytes, without control characters");
  return { by: v };
}

export function gestureOf(v: string | undefined, usage: string): string {
  if (!isGesture(v)) throw new UsageError(`--gesture takes 1 to 64 characters of A-Z, a-z, 0-9, ., _ and -: ${usage}`);
  return v;
}
