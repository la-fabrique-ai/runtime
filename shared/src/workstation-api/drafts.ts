// Les verbes de l'humain sur un brouillon de brief écrit avec le Pilote (T-262.3, capacité `briefs.drafts`) : formes des paramètres et des
// réponses. Un brouillon n'est pas un brief : le texte qu'on lit ici est un texte d'agent, jamais interprété. Le canal de l'humain seul.
import { z } from "zod";
import { isDraftId } from "../container-api/drafts.ts";
import { isSetName } from "../ticket/brief-links.ts";

// Le jeu où un brouillon déposé devient un brief quand le poste n'en nomme pas un.
export const DRAFT_DEPOSIT_SET = "briefs";

export const draftId = z.string().refine(isDraftId, "a draft identifier, as the host gave it");
export const draftSet = z.string().refine(isSetName, "a brief set name (lower-case words and dashes, such as checkout-v2)");

const str = z.string();
const state = z.enum(["writing", "asking", "ready"]);
const summary = {
  id: str, title: str, state, revision: z.number().int().min(1), createdAt: str, updatedAt: str,
  // Depuis combien de temps le brouillon n'a pas été écrit, en secondes sur l'horloge de l'hôte.
  idleSeconds: z.number().int().min(0),
};
export const draftSummary = z.looseObject({ ...summary, attachments: z.number().int().min(0) });
export const draftFull = z.looseObject({ ...summary, text: str, attachments: z.array(str) });

export const draftsListResult = z.looseObject({ drafts: z.array(draftSummary) });
export const draftsReadResult = z.looseObject({ draft: draftFull });
// `stale` : la révision lue n'est plus la bonne, rien n'est écrit, `draft` est la version à montrer.
export const draftsDepositResult = z.union([
  z.looseObject({ outcome: z.literal("stale"), draft: draftFull }),
  z.looseObject({ outcome: z.literal("deposited"), set: str, brief: str, version: z.number().int().min(0), replayed: z.boolean(), draftKept: z.boolean() }),
]);
// `confirmed` faux : la lecture de ce que le geste défait ; vrai : fait. `already` : le brouillon n'existait plus.
export const draftsDeleteResult = z.looseObject({
  id: str, confirmed: z.boolean(), already: z.boolean(), effect: str, draft: draftSummary.nullable(),
});
