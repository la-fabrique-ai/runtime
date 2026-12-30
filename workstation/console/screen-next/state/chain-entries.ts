// The entries of the approval menu, for the file shown: one list for the button that draws them and the store that reads their keys.
import { WORDS } from "../words.ts";

export type MenuEntry = { id: string; label: string };

/** The plan's « Approuver seulement »; the spec's « plan sans moi » (the plan's option alone), then « plan et départ sans moi » (both options). */
export function chainEntries(file: "spec" | "split"): MenuEntry[] {
  return file === "split" ? [{ id: "only", label: WORDS.chain.only }] : [{ id: "autoPlan", label: WORDS.chain.autoPlan }, { id: "auto", label: WORDS.chain.auto }];
}
