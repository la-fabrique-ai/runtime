// What « Revue » offers to decide with, as data: « Livrer… » on a ticket the human reviews, « Relancer » and « Accepter malgré le refus » on a held one, each only when the host offers it
// (the engine gives the argv only then) and the page is current. The marks of the steps and the boxes of the QA are not read here: nothing seen or ticked changes a gesture. A text of an agent
// (a defect, a title) is shown by the confirmation, never read as a gesture, a label or a colour.
import type { IssueDetail } from "../../engine/contract.ts";
import { terminalArgv } from "./terminal-argv.ts";

export type AcceptDefect = { subtask: string | null; text: string; security: boolean };
export type DecideModel = {
  /** The argv, validated for this ticket and this host; null: not offered now. */
  ship: string[] | null;
  relaunch: string[] | null;
  accept: { argv: string[]; defects: AcceptDefect[]; omitted: number; /** The host gave no reading of the defects: the terminal names them. */ unread: boolean } | null;
};
export const NOTHING: DecideModel = { ship: null, relaunch: null, accept: null };

export function decideModel(detail: IssueDetail | undefined, phase: "loading" | "ready" | "stale" | "failed", ticket: string, host: string): DecideModel {
  const mission = detail?.mission;
  if (mission === undefined || phase !== "ready") return NOTHING;
  const commands = mission.deliveryCommands;
  const ship = mission.delivery === "human-review" ? terminalArgv("ship", commands?.ship, ticket, host) : null;
  // A ticket the human accepted despite the refusal is to review: « Livrer… », and « Relancer… » while the host offers it, never « Accepter malgré le refus… » (the engine gives no accept offer then).
  if (mission.delivery !== "held") return { ship, relaunch: mission.delivery === "human-review" && mission.heldOffers?.relaunch === true ? terminalArgv("relaunch", commands?.relaunch, ticket, host) : null, accept: null };
  const relaunch = mission.heldOffers?.relaunch === true ? terminalArgv("relaunch", commands?.relaunch, ticket, host) : null;
  const argv = mission.heldOffers?.accept === true ? terminalArgv("accept", commands?.accept, ticket, host) : null;
  const round = mission.lastRound;
  const last = round !== undefined && round !== "unread" ? round.last : null;
  return {
    ship: null, relaunch,
    accept: argv === null ? null : {
      argv, unread: last === null, omitted: last?.omitted ?? 0,
      // The security defects first and apart, as `forge ticket accept` names them.
      defects: (last?.defects ?? []).map((d) => ({ subtask: d.subtask, text: d.text, security: d.security === true })).sort((a, b) => Number(b.security) - Number(a.security)),
    },
  };
}
