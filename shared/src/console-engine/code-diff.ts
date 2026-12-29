// T-180.2: a diff as the console shows it, and the cut of git's patch text into lines. Shared (and not in the engine) because the screen of the new console
// imports nothing outside its folder except `shared/`: the types of the reply and the two pure functions below are the one thing both sides read.
// Nothing here runs git or touches a file; a patch comes in as a string, and what goes out is data: plain text, never a link, an image or a sequence
// for a terminal (`visible` makes every control and every invisible character a mark that can be read).

/** A line of a diff. `old` and `new` are the line numbers on each side (null where the side has none). */
export type DiffLine = {
  kind: "add" | "del" | "ctx" | "hunk";
  text: string;
  old: number | null;
  new: number | null;
  /** The line had a control, bidirectional or invisible character: `text` shows each as a `⟦U+XXXX⟧` mark. */
  marked?: true;
  /** The line was longer than the bound and is cut at it (the bound is in the reply's `limits`). */
  cut?: true;
  /** The file ends here without a line break (git's « \ No newline at end of file »). */
  noEol?: true;
};

export type DiffStatus = "modified" | "added" | "deleted" | "renamed";

/** What the cut of one file's block of a patch gives. `binary`: git says the two sides differ and shows nothing. */
export type ParsedFile = { status: DiffStatus; oldPath: string | null; newPath: string | null; binary: boolean; lines: DiffLine[] };

/** The longest line kept, in characters: a longer one is cut and says so. */
export const LINE_MAX = 2_000;

// C0 (but not the tab), DEL and C1; the bidirectional controls and isolates; the zero-width and the other invisible characters; the line and
// paragraph separators. Written as code points so the source itself holds none of them.
const SHOWN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb\u034f\u115f\u1160\u17b4\u17b5\u3164\uffa0\ufe00-\ufe0f\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]/gu;
const mark = (c: string): string => `⟦U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟧`;

/** The text with every character that could act on a terminal or hide something shown as its own mark; `marked` says whether one was there. */
export function visible(text: string): { text: string; marked: boolean } {
  let marked = false;
  const out = text.replace(SHOWN, (c) => { marked = true; return mark(c); });
  return { text: out, marked };
}

const lineOf = (kind: DiffLine["kind"], raw: string, old: number | null, now: number | null): DiffLine => {
  const cut = [...raw].length > LINE_MAX;
  const v = visible(cut ? [...raw].slice(0, LINE_MAX).join("") : raw);
  return { kind, text: v.text, old, new: now, ...(v.marked ? { marked: true as const } : {}), ...(cut ? { cut: true as const } : {}) };
};

// A path in git's header lines: git quotes one with a special character in C style; this reads the quotes and the escapes it writes (octal bytes included).
function unquote(raw: string): string {
  if (!(raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2)) return raw;
  const bytes: number[] = [];
  const body = raw.slice(1, -1);
  const esc: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, "\\": 92 };
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (c !== "\\") { bytes.push(...new TextEncoder().encode(c)); continue; }
    const next = body[++i] ?? "";
    const octal = /^[0-7]{3}/.exec(body.slice(i, i + 3));
    if (octal !== null) { bytes.push(parseInt(octal[0], 8)); i += 2; } else if (next in esc) bytes.push(esc[next]!);
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}
const sidePath = (raw: string): string | null => (raw === "/dev/null" ? null : unquote(raw).replace(/^[ab]\//, ""));

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/**
 * Cuts the text of `git diff` into one entry per file, in git's order: the status (added, deleted, renamed, else modified), the two paths, whether git
 * shows only « Binary files differ », and the lines of each hunk. A line that starts a hunk is one of kind `hunk` (its text is git's own `@@ … @@` line).
 * Only a line that starts with `diff --git ` begins a file: a line of content always starts with a space, a plus or a minus, so one cannot.
 */
export function parsePatch(patch: string): ParsedFile[] {
  const files: ParsedFile[] = [];
  let file: ParsedFile | null = null;
  let old = 0, now = 0, inHunk = false;
  const text = patch.endsWith("\n") ? patch.slice(0, -1) : patch;
  if (text === "") return files;
  for (const raw of text.split("\n")) {
    if (raw.startsWith("diff --git ")) {
      file = { status: "modified", oldPath: null, newPath: null, binary: false, lines: [] };
      files.push(file);
      inHunk = false;
      continue;
    }
    if (file === null) continue;
    if (!inHunk) {
      if (raw.startsWith("new file mode")) file.status = "added";
      else if (raw.startsWith("deleted file mode")) file.status = "deleted";
      else if (raw.startsWith("rename from ")) { file.status = "renamed"; file.oldPath = unquote(raw.slice("rename from ".length)); }
      else if (raw.startsWith("rename to ")) file.newPath = unquote(raw.slice("rename to ".length));
      else if (raw.startsWith("--- ")) file.oldPath = file.oldPath ?? sidePath(raw.slice(4));
      else if (raw.startsWith("+++ ")) file.newPath = file.newPath ?? sidePath(raw.slice(4));
      else if (raw.startsWith("Binary files ") || raw.startsWith("GIT binary patch")) file.binary = true;
    }
    const hunk = HUNK.exec(raw);
    if (hunk !== null) {
      inHunk = true;
      old = Number(hunk[1]); now = Number(hunk[2]);
      file.lines.push({ ...lineOf("hunk", raw, null, null) });
      continue;
    }
    if (!inHunk) continue;
    const mark1 = raw[0];
    if (mark1 === "+") file.lines.push(lineOf("add", raw.slice(1), null, now++));
    else if (mark1 === "-") file.lines.push(lineOf("del", raw.slice(1), old++, null));
    else if (mark1 === " ") file.lines.push(lineOf("ctx", raw.slice(1), old++, now++));
    else if (mark1 === "\\") { const last = file.lines.at(-1); if (last !== undefined) last.noEol = true; }
  }
  return files;
}

// ---- What the engine's two actions of T-180.2 answer (`code.fetch`, `code.read`), read by the screen of the review tab. ----

/** Why a file of a step is named and not drawn: `binary` (git shows nothing), `generated` (a lock file, a bundle, a map…), `too-big` (above `limits.fileLines`),
 *  `over-limit` (the request's files or lines are used up), `refused` (a name that could be taken for an option, or holds a control character). */
export type FileState = "shown" | "binary" | "generated" | "too-big" | "over-limit" | "refused";

export type FileView = {
  /** The path as git names it in the branch, its control characters shown as marks. */
  path: string;
  oldPath: string | null;
  status: DiffStatus;
  /** Lines added and removed; null for a binary file. */
  added: number | null;
  removed: number | null;
  state: FileState;
  /** The lines of the diff; only with `state: "shown"`. */
  lines: DiffLine[];
};

export type CodeLimits = { files: number; lines: number; fileLines: number; lineChars: number };

/** No working clone of the ticket's repository is set on this machine (`not-set`), or the one set is no longer a clone (`not-a-clone`): the tab sends the human to the project's settings. */
export type NoClone = { state: "no-clone"; why: "not-set" | "not-a-clone"; repository: string };

/** The branches of a ticket's stack in this clone, as a fetch left them. `present`: the review ref of the branch holds a commit. */
export type BranchState = { subtask: string; branch: string | null; present: boolean };

/** Why a fetch did not go through, from a closed list: never git's text nor the host's (hostile text). */
export type FetchWhy = "timeout" | "failed";

export type CodeFetchReply =
  | NoClone
  /** T-238.1: the connection to the host is closed: nothing was fetched and no signature was asked; the screen offers « Rouvrir ». */
  | { state: "connection-closed"; repository: string }
  /** This clone has no source of the team and the engine could not make one: `team-unknown`, the host does not say the team of this repository (or does not know the repository); the last resort is `forge fetch <ticket>` in a terminal. */
  | { state: "no-remote"; repository: string; why: "team-unknown" }
  | {
    state: "fetched";
    repository: string;
    /** Null: the fetch went through. Else why it did not (`timeout`, `failed`): what the clone already holds is still read. */
    fetchError: FetchWhy | null;
    branches: BranchState[];
    /** The commit the QA validated (the walkthrough's), and whether the top of the stack is there now: false = the ticket moved; null = no walkthrough or no top. */
    tourCommit: string | null;
    atTour: boolean | null;
  };

export type CodeReadReply =
  | NoClone
  | { state: "no-remote"; repository: string }
  /** The sub-task's branch, or the one it stands on, is not in this clone: nothing is drawn, the reply names which. */
  | { state: "not-fetched"; repository: string; subtask: string; missing: string }
  | {
    state: "read";
    repository: string;
    subtask: string;
    branch: string;
    /** What the step is read against: the branch below, or the base (`origin/<branch>`). */
    below: string;
    /** The code is that of the QA's commit (`true`), of a ticket that moved since (`false`: say so, never show it under the QA's notes), or unknown (null: no walkthrough). */
    atTour: boolean | null;
    tourCommit: string | null;
    files: FileView[];
    totals: { files: number; added: number; removed: number };
    /** The bounds that were reached, by name (`files`, `lines`, `output`): a bound reached is always said. */
    hit: ("files" | "lines" | "output")[];
    limits: CodeLimits;
  };
