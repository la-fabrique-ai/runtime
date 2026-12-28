// The difference of two texts, by lines (T-196, « Voir ce qui change »): computed here, never by the screen and never by a program of the machine. A longest common
// subsequence of the lines between the common head and tail, bounded: a text with more lines than LINE_LIMIT or a table larger than CELL_LIMIT is not compared, and
// the answer says so (never a cut in silence). Pure.
export type DiffLine = { op: " " | "+" | "-"; text: string };
export type Hunk = { oldStart: number; newStart: number; lines: DiffLine[] };
export type LineDiff = { hunks: Hunk[]; added: number; removed: number } | { tooLarge: true };

export const LINE_LIMIT = 20_000;
const CELL_LIMIT = 4_000_000;
const CONTEXT = 3;

const linesOf = (text: string): string[] => (text === "" ? [] : text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n"));

export function diffLines(before: string, after: string): LineDiff {
  const a = linesOf(before), b = linesOf(after);
  if (a.length > LINE_LIMIT || b.length > LINE_LIMIT) return { tooLarge: true };
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  const x = a.slice(head, a.length - tail), y = b.slice(head, b.length - tail);
  if ((x.length + 1) * (y.length + 1) > CELL_LIMIT) return { tooLarge: true };
  // lcs[i][j]: the common length of x[i..] and y[j..].
  const lcs: Uint32Array[] = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) {
    lcs[i]![j] = x[i] === y[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  }
  const all: DiffLine[] = a.slice(0, head).map((text) => ({ op: " " as const, text }));
  let i = 0, j = 0, added = 0, removed = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { all.push({ op: " ", text: x[i]! }); i++; j++; }
    else if (j < y.length && (i === x.length || lcs[i]![j + 1]! >= lcs[i + 1]![j]!)) { all.push({ op: "+", text: y[j]! }); j++; added++; }
    else { all.push({ op: "-", text: x[i]! }); i++; removed++; }
  }
  for (const text of a.slice(a.length - tail)) all.push({ op: " ", text });
  // The hunks: each change with CONTEXT lines around it, the close ones joined.
  const hunks: Hunk[] = [];
  let oldNo = 1, newNo = 1;
  const at = all.map((line) => { const here = { old: oldNo, new: newNo }; if (line.op !== "+") oldNo++; if (line.op !== "-") newNo++; return here; });
  let k = 0;
  while (k < all.length) {
    if (all[k]!.op === " ") { k++; continue; }
    const from = Math.max(0, k - CONTEXT);
    let end = k;
    for (let m = k; m < all.length && m <= end + 2 * CONTEXT; m++) if (all[m]!.op !== " ") end = m;
    const to = Math.min(all.length, end + CONTEXT + 1);
    hunks.push({ oldStart: at[from]!.old, newStart: at[from]!.new, lines: all.slice(from, to) });
    k = to;
  }
  return { hunks, added, removed };
}
