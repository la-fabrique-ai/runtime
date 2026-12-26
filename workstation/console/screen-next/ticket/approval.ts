// How a version was approved, in words: by a gesture of a person (« approuvée par vous ») or by the option of the ticket (« approuvée par l’option du
// ticket, sans lecture »). Only the host's `approval` says it (kind, by, at); a text never does, and the screen never ticks an option.
import type { VersionApproval } from "../../engine/contract.ts";
import { WORDS } from "../words.ts";

export const approvalWords = (approval: VersionApproval | undefined): string | null =>
  approval === undefined ? null : approval.kind === "automatic" ? WORDS.follow.approval.automatic : WORDS.follow.approval.gesture;

/** The name a version is called by: « la spec v2 », « le plan v1 »; null when the host does not number it (never « v1 » by default). */
export function versionName(file: "spec" | "split", version: number | undefined): string | null {
  return version === undefined ? null : WORDS.follow.approval.file(file === "spec" ? "Spec" : "Plan", version);
}
