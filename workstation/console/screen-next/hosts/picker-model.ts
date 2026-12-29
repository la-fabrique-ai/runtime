// The folder picker of a host's briefs folder, as the page draws it (T-211.2): the folder shown, its folders with what each holds (the briefs it carries, the Markdown files), and whether
// « Choisir ce dossier » can be pressed (a folder of the list is selected and nothing is being written). The names are the engine's, cleaned and bounded. No Herdr here.
import { WORDS } from "../words.ts";
import type { BriefsPickerState } from "./gesture-types.ts";
import type { PickerModel } from "./types.ts";

const W = WORDS.hostsPage.picker;

export function pickerModel(state: BriefsPickerState): PickerModel {
  const read = state.read;
  const base = { choosing: state.choosing, error: state.error };
  if (read.phase === "loading") return { shown: "", hasParent: false, truncated: false, body: { kind: "reading" }, canChoose: false, ...base };
  if (read.phase === "failed") return { shown: "", hasParent: false, truncated: false, body: { kind: "failed", error: read.error }, canChoose: false, ...base };
  const here = read.value;
  return {
    shown: here.shown, hasParent: here.parent !== null, truncated: here.truncated,
    body: { kind: "list", entries: here.entries.map((e) => ({ name: e.name, detail: W.holds(e.briefs, e.markdown), selected: e.name === state.selected })) },
    canChoose: state.selected !== null && !state.choosing, ...base,
  };
}
