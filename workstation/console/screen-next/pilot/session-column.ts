// The « Session » part of the Pilot's column, as data: since when the session runs, which tool runs it, whether its instructions are up to date. A line the host
// does not give is left out (`null`), never made up. « since » is the host's last FRESH start (`pilotRestart.last`): a resumed session or one restarted after a
// failure does not move it. The tool is the control's profile in `agents.read` → `running` (the key is the control container's name). No Herdr in it.
import type { AgentProfile, TeamMember } from "../../engine/contract.ts";
import { ageMs, ageWords } from "../state/since.ts";

/** The control container's name in the host's `agents.read` (`running` is keyed by container). */
export const CONTROL_CONTAINER = "agent-control";

export type SessionColumn = {
  /** « depuis 3 h » words, or null when the host gives no last fresh start. */
  since: string | null;
  /** `claude`, `codex`, `opencode`, or null when the host does not list the control as running. */
  tool: AgentProfile["agent"] | null;
  /** `stale`: the instructions changed since it started; `current`: not marked outdated; null: no session to say it of. */
  instructions: "stale" | "current" | null;
};

export function sessionColumn(control: Pick<TeamMember, "pilotStale" | "pilotRestart"> | null, running: Record<string, AgentProfile> | null, exists: boolean, now: number): SessionColumn {
  const age = ageMs(control?.pilotRestart?.last, now);
  const stale = control?.pilotStale === true || control?.pilotRestart?.pending !== undefined;
  const tool = running?.[CONTROL_CONTAINER]?.agent;
  return {
    since: exists && age !== null ? ageWords(age) : null,
    tool: exists && tool !== undefined ? tool : null,
    instructions: !exists || control === null ? null : stale ? "stale" : "current",
  };
}
