// A diff laid out in two columns (« côte à côte »): the lines of a file as rows of a left cell (before) and a right cell (after), so the two sides share the row and scroll together.
// A run of removed lines faces the run of added lines that follows it, line by line; the side with fewer gets empty cells. A line of context is on both sides. Pure: the lines come
// from the engine (shared/src/console-engine/code-diff.ts), already cut and with their invisible characters shown as marks; nothing here reads text as anything but text.
import type { DiffLine } from "../../../../shared/src/console-engine/code-diff.ts";

export type Cell = { kind: "add" | "del" | "ctx" | "empty"; n: number | null; text: string; marked: boolean; cut: boolean; noEol: boolean };
export type SplitRow = { kind: "hunk"; text: string } | { kind: "pair"; left: Cell; right: Cell };

const EMPTY: Cell = { kind: "empty", n: null, text: "", marked: false, cut: false, noEol: false };
const cell = (line: DiffLine, n: number | null): Cell => ({ kind: line.kind as "add" | "del" | "ctx", n, text: line.text, marked: line.marked === true, cut: line.cut === true, noEol: line.noEol === true });

export function splitRows(lines: readonly DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.kind === "hunk") { rows.push({ kind: "hunk", text: line.text }); i++; continue; }
    if (line.kind === "ctx") { rows.push({ kind: "pair", left: cell(line, line.old), right: cell(line, line.new) }); i++; continue; }
    const removed: DiffLine[] = [], added: DiffLine[] = [];
    while (i < lines.length && lines[i]!.kind === "del") removed.push(lines[i++]!);
    while (i < lines.length && lines[i]!.kind === "add") added.push(lines[i++]!);
    for (let k = 0; k < Math.max(removed.length, added.length); k++) {
      const d = removed[k], a = added[k];
      rows.push({ kind: "pair", left: d === undefined ? EMPTY : cell(d, d.old), right: a === undefined ? EMPTY : cell(a, a.new) });
    }
  }
  return rows;
}
