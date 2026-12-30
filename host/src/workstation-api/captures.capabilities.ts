// Ce que l'hôte sait faire des captures de la QA (T-181.2), dit à côté de lui : hello en assemble la liste (workstation-api/capabilities.ts).
// Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // Le champ `captures` de `ticket.read` (les captures du dernier dossier de la QA, ou null) et le verbe `capture.read` (une image par
  // son identifiant). Un hôte sans elle ne rend ni l'un ni l'autre : le poste ne montre aucune capture et le dit, il ne devine rien.
  "ticket.captures",
  // T-232 : le champ optionnel `mockup` d'une capture de `captures` (le nom du fichier de la maquette du brief, vérifié par l'hôte) et la marque
  // `screenUnseen` de `ticket.read` et de `tickets.list` (« écran non regardé »). Un hôte sans elle ne rend ni l'un ni l'autre : le poste lit comme avant.
  "ticket.screens",
];
