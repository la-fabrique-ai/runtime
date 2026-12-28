// What the human has open on the Project page, as data (T-206.3): the field of a CI, the folder picker of a clone, the question before sending a version, the question before removing a
// repository. The store keeps it (apart from what the engine read, so a refresh never touches it); the model turns it into what the page draws. No Herdr here.
import type { Results } from "../../engine/contract.ts";
import type { Loadable } from "../state/loadable.ts";

export type CiValue = { command: string; timeoutSeconds?: number };
/** `from`: the CI the human read when the field opened (null: none): the host writes only on that. `text` is what is typed. */
export type CiEdit = { repository: string; from: CiValue | null; text: string; saving: boolean; error: string | null };
export type FoldersRead = Results["folders.list"];
export type PickerState = { repository: string; read: Loadable<FoldersRead>; selected: string | null; choosing: boolean; error: string | null };
/** `reading`: asking the engine what would go; `asking`: it said, the human decides; `sending`; `done`; `failed`. */
export type SendState = {
  repository: string; phase: "reading" | "asking" | "sending" | "done" | "failed";
  plan: { folder: string; fingerprint: string; files: number } | null; message: string | null;
};
export type Edits = { ci: CiEdit | null; picker: PickerState | null; send: SendState | null; remove: string | null };
export const NO_EDITS: Edits = { ci: null, picker: null, send: null, remove: null };

/** The gestures of the page that act here carry their repository in their id: `<op>:<name>`. */
export function splitGesture(id: string): { op: string; name: string } | null {
  const at = id.indexOf(":");
  return at <= 0 ? null : { op: id.slice(0, at), name: id.slice(at + 1) };
}
