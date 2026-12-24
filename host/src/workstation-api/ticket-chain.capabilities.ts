// Ce que l'hôte sait faire avec l'option « enchaîner » d'un ticket, dit à côté de lui : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // La commande de l'hôte `forge-host team chain-ticket` (hors protocole, T-134) : poser ou retirer l'option « enchaîner »
  // d'un ticket, en deux temps (une lecture de l'effet et du prix, puis l'écriture). Les lectures d'un ticket portent alors
  // `chain` (facultatif). Un hôte sans elle ne connaît pas le geste : le poste ne le propose pas. Depuis T-160, le verbe du
  // protocole `ticket.chain` prend le même chemin (le canal de l'humain, les deux temps, le même refus) ; un client le lit dans `hello.verbs`.
  "ticket.chain",
];
