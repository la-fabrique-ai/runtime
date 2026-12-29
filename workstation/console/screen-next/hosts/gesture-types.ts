// What the human has open on the Hosts page, as data (T-211.2): the refusal of a « Rouvrir », the question of « Détacher », the folder picker of a host's briefs. The store keeps it apart from
// what the engine read, so a new reading never touches it; the card model turns it into what the page draws. No Herdr here.
import type { Results } from "../../engine/contract.ts";
import type { Loadable } from "../state/loadable.ts";

export type BriefsFolderRead = Results["briefs-folder.list"];
/** `asking`: the one request is out; `refused`: the connection stayed closed (or the engine refused), said until the next click. */
export type ReopenState = { phase: "asking" | "refused"; message: string | null };
/** `asking`: the question is open; `detaching`: the human said yes. */
export type DetachState = { phase: "asking" | "detaching"; error: string | null };
export type BriefsPickerState = { read: Loadable<BriefsFolderRead>; selected: string | null; choosing: boolean; error: string | null };

export type GestureStates = {
  reopen: ReadonlyMap<string, ReopenState>;
  detach: ReadonlyMap<string, DetachState>;
  picker: ReadonlyMap<string, BriefsPickerState>;
};
export const NO_GESTURES: GestureStates = { reopen: new Map(), detach: new Map(), picker: new Map() };
