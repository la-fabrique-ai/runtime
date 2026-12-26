// The stack of pull requests, from the base upward (the pull-request stage), and the replacement of the stack (the replacement). Only what the engine
// gives: for a pull request its state, its base and its link; for a replacement its state, the current sub-task, the ones done and the ones next, and who
// did it (the program or an agent). The CI, the approval, « main a avancé », the commits, the files in conflict and a replacement sub-task are not given
// by the host: nothing of them is shown or invented. A link is shown only when it is the host's (https). A GitHub note is a quote of a peer. No Herdr in it.
import type { IssueDetail, IssueSummary } from "../../engine/contract.ts";

export type PullState = "open" | "merged" | "elsewhere" | "closed" | "none";
export type StackRow = {
  id: string; title: string;
  /** Pull request: the host's state. Replacement: `done`, `current` or `next`. */
  state: PullState | "done" | "current" | "next";
  /** The base the pull request goes into (the branch below it in a stack, or the repository's base). */
  into: string | null;
  number: number | null;
  url: string | null;
  diffUrl: string | null;
  /** Replacement: who put it back (the program or an agent), or the executor on it now. */
  by: "program" | "agent" | null;
  executor: string | null;
  /** The host's line about this replacement (a quote: a datum). */
  line: string | null;
};
export type StackModel = {
  kind: "pull-request" | "replacement";
  /** The base of the stack, as the host names it (the base of the first pull request); null when no pull request says it. */
  base: string | null;
  rows: StackRow[];
  /** The `[github …]` notes of peers, as quotes. Empty: the block is not shown. */
  github: { at: string; text: string }[];
  /** The link to the pull requests on GitHub when there is one (the first one's). */
  github0: string | null;
  /** The host gave no reading of the pull requests (an older host, or none made yet). */
  unread: boolean;
  /** Replacement: the engine's state and what the host says. */
  replacement: { state: string; current: string | null; waitsForExecutor: boolean } | null;
};

/** A link the screen opens: the host's, absolute and https. Anything else is no link. */
export function safeUrl(url: string | null | undefined): string | null {
  return typeof url === "string" && url.length <= 300 && /^https:\/\/[^\s/][^\s]*$/.test(url) ? url : null;
}
const diffOf = (url: string | null): string | null => (url !== null && /\/pull\/\d+$/.test(url) ? `${url}/files` : null);

const GITHUB_MAX = 6;
const TEXT_MAX = 600;

export function githubNotes(detail: IssueDetail | undefined): { at: string; text: string }[] {
  // Only the notes of peers whose first line opens `[github …]`; the thread's other texts are not shown here.
  return (detail?.mission?.comments ?? [])
    .filter((c) => c.author === "peer" && /^\[github[^\]]*\]/.test(c.text))
    .slice(-GITHUB_MAX).reverse()
    .map((c) => ({ at: c.at, text: c.text.length > TEXT_MAX ? `${c.text.slice(0, TEXT_MAX)}…` : c.text }));
}

export function stackModel(kind: "pull-request" | "replacement", summary: IssueSummary | undefined, detail: IssueDetail | undefined): StackModel {
  const m = detail?.mission;
  const lines = m?.subtaskLines ?? [];
  const title = (id: string) => lines.find((l) => l.id === id)?.title ?? (m?.plan?.tickets.find((t) => t.id === id)?.title ?? "");
  const order = (id: string): number => { const i = lines.findIndex((l) => l.id === id); return i < 0 ? lines.length : i; };
  const github = githubNotes(detail);
  if (kind === "pull-request") {
    const runs = m?.development?.tickets ?? [];
    const read = m?.pullRequests;
    const rows: StackRow[] = (read ?? []).slice().sort((a, b) => order(a.subtask) - order(b.subtask)).map((p) => {
      const url = safeUrl(p.url);
      const run = runs.find((r) => r.id === p.subtask);
      return { id: p.subtask, title: title(p.subtask), state: p.state, into: p.openInto ?? (p.base || null), number: run?.pr?.number ?? null, url, diffUrl: diffOf(url), by: null, executor: null, line: null };
    });
    return { kind, base: rows[0]?.into ?? null, rows, github, github0: rows.find((r) => r.url !== null)?.url ?? null, unread: read === undefined, replacement: null };
  }
  const r = m?.replacement;
  const replaced = m?.replacements ?? [];
  const working = summary?.working ?? [];
  const row = (id: string, state: "done" | "current" | "next"): StackRow => {
    const note = replaced.filter((x) => x.subtask === id).at(-1);
    return { id, title: title(id), state, into: null, number: null, url: null, diffUrl: null, by: state === "done" ? note?.by ?? null : null, executor: state === "current" ? working.find((w) => w.subtask === id)?.executor ?? null : null, line: note?.line ?? null };
  };
  const rows = r === undefined || r.state === "none" ? [] : [...r.done.map((id) => row(id, "done")), ...(r.current === null ? [] : [row(r.current, "current")]), ...r.next.map((id) => row(id, "next"))];
  return { kind, base: null, rows, github, github0: null, unread: r === undefined, replacement: r === undefined ? null : { state: r.state, current: r.current, waitsForExecutor: r.waitsForExecutor } };
}
