// Un Studio d'avant le format d'échange ne rend pas `document` (spec
// docs/superpowers/specs/2026-12-25-studio-exchange-format-design.md, décision
// D8) : le runtime ne relit rien à l'ancienne manière. La passe s'arrête et le
// dit ; rien n'est importé, envoyé ni synchronisé jusqu'à la mise à jour du Studio.
import { StudioError } from "../../../../shared/src/studio-http.ts";

export class StudioTooOld extends StudioError {}

export const tooOld = (nothing: string): StudioTooOld =>
  new StudioTooOld(`the Studio does not serve the exchange format (no document in its answer): it is too old for this Runtime. Update the Studio; ${nothing} until then.`);
