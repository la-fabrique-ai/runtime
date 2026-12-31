// Ce que l'hôte sait faire du réveil du Pilote après la réponse d'un geste (T-248.1), dit à côté de lui : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // La demande `answerFirst` (un booléen) des gestes qui donnent la suite au Pilote : l'hôte répond dès que le geste est écrit, le
  // réveil du Pilote continue après, borné (180 s, un par ticket, huit à la fois), et la réponse dit `pilot: "pending"` (valeur neuve)
  // ou `not told` quand le réveil n'a pas pu partir. Sans la demande, la réponse est celle d'avant, réveil dans l'écriture.
  "ticket.answer-first",
];
