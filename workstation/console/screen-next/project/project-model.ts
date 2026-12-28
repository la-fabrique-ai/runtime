// The Project page as a model (T-205.3): what the engine read (the size and settings, the preparation, the team, the output of one executor) and what the human opened (a folded
// repository, the output), as three sections of rows. A pure function, no Herdr. A read never empties the page: a reading that failed keeps the one before, marked old.
import type { HostSize, PrepareOverview, TeamMember } from "../../engine/contract.ts";
import type { Loadable } from "../state/loadable.ts";
import { WORDS } from "../words.ts";
import { oneLine } from "./clean.ts";
import { NO_EDITS, type Edits } from "./edit-types.ts";
import { sendModel } from "./send-model.ts";
import { executorRows, outputModel } from "./executors-rows.ts";
import { FOLD_FROM, repositoryCard } from "./repository-card.ts";
import { ticketRows } from "./tickets-rows.ts";
import type { OutputState, ProjectModel } from "./types.ts";

export type ProjectInput = {
  size: Loadable<HostSize> | undefined;
  prepare: Loadable<PrepareOverview> | undefined;
  team: Loadable<TeamMember[]> | undefined;
  output: OutputState;
  /** The folded repositories the human opened (by name). */
  expanded: ReadonlySet<string>;
  /** The project's name on the rail, for the line under the title. */
  project: string | null;
  /** What the human has open (the CI field, the folder picker, the questions); none when omitted. */
  edits?: Edits;
};

const EMPTY = { rows: [], output: null, send: null };

/** The line under the title: the project, its mode when every repository has the same, how many repositories and executors. */
export function summaryOf(size: HostSize, project: string | null): string {
  const modes = new Set(size.repositories.map((r) => (r.contributor === true ? "contributor" : "supervised")));
  const mode = modes.size === 1 ? ([...modes][0] as "supervised" | "contributor") : null;
  return WORDS.projectPage.summary(project === null ? null : oneLine(project, 60), mode, size.repositories.length, size.executors.count);
}

export function projectModel(input: ProjectInput): ProjectModel {
  const { size } = input;
  const none = { omitted: false, command: null, summary: null, executors: EMPTY, tickets: { rows: [] }, repositories: { count: 0, folded: false, cards: [] } };
  if (size === undefined || size.phase === "loading") return { phase: "reading", error: null, stale: null, ...none };
  if (size.phase === "failed") return { phase: "failed", error: oneLine(size.error, 300), stale: null, ...none };
  const s = size.value;
  const edits = input.edits ?? NO_EDITS;
  const settings = s.settings !== undefined;
  const folded = s.repositories.length >= FOLD_FROM;
  return {
    phase: "ready", error: null, stale: size.stale ? oneLine(size.error ?? "", 300) : null,
    omitted: !settings,
    command: s.command,
    summary: summaryOf(s, input.project),
    executors: { rows: executorRows(s, input.prepare), output: outputModel(input.output, input.team), send: sendModel(edits.send) },
    tickets: { rows: ticketRows(s) },
    repositories: { count: s.repositories.length, folded, cards: s.repositories.map((one) => repositoryCard(one, settings, folded && !input.expanded.has(oneLine(one.name, 40)), edits, s.ciWrite === true)) },
  };
}
