// « Envoyer une version » as a model (T-206.3): what would go (the folder, the version, the number of files) once the engine has said it, and where the question stands.
import { oneLine } from "./clean.ts";
import type { SendState } from "./edit-types.ts";
import type { SendModel } from "./types.ts";

const hex = (v: string | undefined): string | null => (typeof v === "string" && /^[0-9a-f]{7,64}$/.test(v) ? v.slice(0, 7) : null);

export function sendModel(send: SendState | null): SendModel | null {
  if (send === null) return null;
  const plan = send.plan;
  return {
    repository: oneLine(send.repository, 40), phase: send.phase, folder: plan === null ? null : oneLine(plan.folder, 300), version: hex(plan?.fingerprint),
    files: plan === null || !Number.isSafeInteger(plan.files) ? null : plan.files, message: send.message === null ? null : oneLine(send.message, 300),
  };
}
