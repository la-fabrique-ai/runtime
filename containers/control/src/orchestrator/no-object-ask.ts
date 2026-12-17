// La question de forge sur une sous-tâche rendue sans objet qui porte des correctifs ou une PR :
// une demande ordinaire du connecteur, reconnue par sa première ligne `[forge no-object] <sous-tâche>`,
// que seul l'orchestrateur écrit (un `ask` d'agent qui la reprend est rangé préfixé, comme `[forge brief]`).
// Elle compte vers la borne de deux ; la répondre est un geste de l'humain, jamais du Pilote.
import type { Request } from "../../../../shared/src/ticket/model.ts";

export const NO_OBJECT_MARK = "[forge no-object]";

export const noObjectAskLine = (subtask: string): string => `${NO_OBJECT_MARK} ${subtask}`;

// Toujours sur une sous-tâche, et la première ligne nomme exactement celle-ci.
export const isNoObjectAsk = (r: Pick<Request, "text" | "subtask">): boolean =>
  r.subtask !== null && (r.text.split("\n", 1)[0] ?? "") === noObjectAskLine(r.subtask);
