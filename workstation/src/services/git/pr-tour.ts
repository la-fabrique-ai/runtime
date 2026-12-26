// The summary of the walkthrough a pull request ends with (T-156): what forge ship gathers for the block that
// shared/src/safe-text/pr-tour-block.ts composes. Here only the data and the git questions: which steps touch a sub-task's
// branch, and which files the published commit holds exactly as the commit the QA tested (the links are made only for those).
import type { Context } from "../../../../shared/src/system/context.ts";
import type { QaTour } from "../../../../shared/src/container-api/qa-tour.ts";
import { isLinkablePath, type TourBlockInput, type TourLinks } from "../../../../shared/src/safe-text/pr-tour-block.ts";

// The block's data for one sub-task's pull request: the steps that touch its branch, in reading order; null when none does
// (no walkthrough, or none touches it).
export function tourInputFor(tour: QaTour | null, ticket: string, ownerRepo: string, subtask: string): TourBlockInput | null {
  if (tour === null) return null;
  const steps = tour.steps.filter((s) => s.subtasks?.includes(subtask) === true)
    .map((s) => ({ title: s.title, sensitivity: s.sensitivity, files: s.files.map((f) => f.path) }));
  if (steps.length === 0) return null;
  return { ticket, ownerRepo, testedCommit: tour.commit, complete: tour.complete !== false, steps };
}

const HEX = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const NO_REPLACE = { GIT_NO_REPLACE_OBJECTS: "1" };

// What the links may point at. Only when the tree of the published commit is the tree the QA tested (forge ship signs the
// stack again: that the signature leaves the trees alone is expected, here it is checked). `specCommit`: forge itself put
// the ticket's spec in one last commit on the top; the tree before it is then the one compared. A file is linkable when it
// is the same blob at the two commits. null: no link at all.
export async function tourLinks(
  ctx: Context, root: string, tested: string, published: string | null, specCommit: boolean, paths: string[],
): Promise<TourLinks | null> {
  if (published === null || !HEX.test(published) || !HEX.test(tested)) return null;
  const git = (argv: string[], input?: string) => ctx.exec(["git", ...argv], { cwd: root, env: NO_REPLACE, ...(input === undefined ? {} : { input }) });
  const tree = async (rev: string): Promise<string | null> => {
    const r = await git(["rev-parse", "--verify", "--quiet", `${rev}^{tree}`]);
    return r.code === 0 && HEX.test(r.stdout.trim()) ? r.stdout.trim() : null;
  };
  const testedTree = await tree(tested);
  if (testedTree === null) return null;
  const same = (await tree(published)) === testedTree || (specCommit && (await tree(`${published}~1`)) === testedTree);
  if (!same) return null;
  const safe = [...new Set(paths)].filter(isLinkablePath);
  const linkable = new Set<string>();
  if (safe.length > 0) {
    // One question per path and commit; the answer lists them in order, a path git does not have is `missing`.
    const input = safe.flatMap((p) => [`${published}:${p}`, `${tested}:${p}`]).join("\n") + "\n";
    const r = await git(["cat-file", "--batch-check"], input);
    if (r.code !== 0) return null;
    const lines = r.stdout.split("\n");
    safe.forEach((p, i) => {
      const a = lines[2 * i]?.split(" "), b = lines[2 * i + 1]?.split(" ");
      if (a && b && a[1] === "blob" && b[1] === "blob" && a[0] === b[0]) linkable.add(p);
    });
  }
  return { commit: published, linkable };
}
