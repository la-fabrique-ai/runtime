// Ce que l'hôte sait faire des briefs par le protocole, dit à côté de lui : hello en assemble la liste
// (workstation-api/capabilities.ts). Une capacité décrit, elle n'autorise rien.
export const CAPABILITIES: readonly string[] = [
  // T-160 : les verbes `briefs.remove`, `briefs.sent` et `briefs.versions`, qui prennent le chemin de `forge-host team briefs-remove`,
  // `briefs-sent` et `briefs-versions` (mêmes contrôles, mêmes bornes) ; un client les lit dans `hello.verbs`. L'envoi et la réception
  // d'un jeu (`briefs-push`, `briefs-send`, une archive par SSH) n'en font pas partie. Un hôte sans elle ne rend pas ces verbes : le poste
  // garde les commandes de l'hôte.
  "briefs.protocol",
  // T-196 : `brief.read` d'un jeu ajoute à chaque fichier `modified`, sa date d'écriture sur l'hôte en millisecondes (optionnel,
  // jamais deviné : un lien n'est pas lu). Un hôte sans elle ne le donne pas : le poste ne date rien.
  "briefs.dates",
];
