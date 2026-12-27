// The reasons « À vous » knows, and what each one asks, in words, in a colour of meaning, with an icon and the gestures it may carry. The
// reason is a closed code of the host (`stateReason`, shared/src/ticket/stage-state.ts): it alone decides what a row says, which colour it
// takes and which gestures it may offer. A reason this table does not know gives the generic row, which only opens the ticket. A title or
// a context sentence decides none of it (tests/console-next-you-boundary.test.ts).
import type { Tone } from "../theme.ts";
import type { IconName } from "../icon-names.ts";

export type Group = "asked" | "held";
/** What a gesture does: `start` and `resume` are done here; the others open the page of the ticket on a tab (`watch` and `pilot`: the old console). */
export type GestureKind = "start" | "resume" | "validate" | "answer" | "review" | "pull-requests" | "change" | "pilot" | "watch" | "open";
export type ReasonInfo = { verb: string; tone: Tone; icon: IconName; group: Group; gestures: readonly GestureKind[] };

const KNOWN: Record<string, ReasonInfo> = {
  question: { verb: "Répondre aux questions de Pilot", tone: "question", icon: "help", group: "asked", gestures: ["answer", "pilot"] },
  answer: { verb: "Répondre à un développeur", tone: "question", icon: "help", group: "asked", gestures: ["answer"] },
  "spec-request": { verb: "Demander la spec", tone: "question", icon: "document", group: "asked", gestures: ["open", "pilot"] },
  "spec-approval": { verb: "Valider la spec", tone: "validate", icon: "document", group: "asked", gestures: ["validate", "change"] },
  "split-approval": { verb: "Valider le plan", tone: "validate", icon: "list", group: "asked", gestures: ["validate", "change"] },
  review: { verb: "Relire", tone: "review", icon: "eye", group: "asked", gestures: ["review", "watch"] },
  merge: { verb: "Fusionner", tone: "merge", icon: "branch", group: "asked", gestures: ["pull-requests"] },
  held: { verb: "Retenu : le test a échoué", tone: "alert", icon: "shield", group: "asked", gestures: ["review", "pilot"] },
  "refused-review": { verb: "Revue refusée", tone: "alert", icon: "shield", group: "asked", gestures: ["review", "pilot"] },
  problem: { verb: "Lever un problème", tone: "alert", icon: "flag", group: "asked", gestures: ["open", "pilot"] },
  change: { verb: "Décider d’un changement", tone: "validate", icon: "sliders", group: "asked", gestures: ["open", "pilot"] },
  "pilot-silent": { verb: "Le Pilote n’a rien déposé", tone: "alert", icon: "flag", group: "asked", gestures: ["pilot", "open"] },
  "pilot-stuck": { verb: "Le Pilote est bloqué", tone: "alert", icon: "flag", group: "asked", gestures: ["pilot", "open"] },
  launch: { verb: "Donner le départ", tone: "held", icon: "send", group: "held", gestures: ["start", "change"] },
  paused: { verb: "En pause", tone: "held", icon: "activity", group: "held", gestures: ["resume", "open"] },
};

/** A reason that is not known: a plain line that opens the ticket. */
export const GENERIC: ReasonInfo = { verb: "À regarder", tone: "neutral", icon: "inbox", group: "asked", gestures: ["open"] };

/** `known` is false for a code the table does not hold (a newer host's, or none). `Object.hasOwn`: a code is never read as a property of the table. */
export function reasonInfo(reason: { code: string } | null | undefined): { info: ReasonInfo; known: boolean } {
  if (reason && Object.hasOwn(KNOWN, reason.code)) return { info: KNOWN[reason.code]!, known: true };
  return { info: GENERIC, known: false };
}

export const KNOWN_CODES: readonly string[] = Object.keys(KNOWN);
