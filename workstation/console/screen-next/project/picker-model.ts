// The folder picker of a clone as a model (T-206.3): what the engine listed (one folder, names and states), the folder selected, and whether « Choisir ce dossier » is offered. It is offered
// for one folder only: a clone of the right repository that is selected. The engine checks the choice again; this is what the page shows, not what lets it through.
import type { FolderEntry } from "../../engine/contract.ts";
import { oneLine } from "./clean.ts";
import type { PickerState } from "./edit-types.ts";
import type { PickerModel } from "./types.ts";

const STATES = new Set(["clone", "worktree", "other", "not-git"]);

export function pickerModel(picker: PickerState, repo: string): PickerModel {
  const { read } = picker;
  const base = { repo: oneLine(repo, 120), choosing: picker.choosing, error: picker.error === null ? null : oneLine(picker.error, 300) };
  if (read.phase === "loading") return { ...base, shown: null, hasParent: false, body: { kind: "reading" }, canChoose: false };
  if (read.phase === "failed") return { ...base, shown: null, hasParent: false, body: { kind: "failed", error: oneLine(read.error, 300) }, canChoose: false };
  const l = read.value;
  const entries = l.entries.flatMap((e: FolderEntry) => {
    const name = oneLine(e.name, 120);
    // A name that cleaning changed leads nowhere: it is left out, never cut.
    if (name === "" || name !== e.name || !STATES.has(e.state)) return [];
    return [{ name, state: e.state, choosable: e.state === "clone" && e.choosable === true, selected: picker.selected === name }];
  });
  const chosen = entries.find((e) => e.selected);
  return {
    ...base, shown: oneLine(l.shown, 300), hasParent: l.parent !== null, body: { kind: "list", entries, truncated: l.truncated },
    canChoose: chosen !== undefined && chosen.choosable && !picker.choosing,
  };
}
