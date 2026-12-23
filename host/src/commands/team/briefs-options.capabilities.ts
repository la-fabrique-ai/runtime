// Les options d'un brief à son envoi (T-133), dites à côté du code qui les reçoit (`forge team briefs-push`) : hello
// en assemble la liste (workstation-api/capabilities.ts).
export const CAPABILITIES: readonly string[] = [
  // `forge team briefs-push <jeu> <vus> options=<json>` : les options (approuver la spec, approuver le plan, lancer) des
  // briefs envoyés, gardées par l'hôte pour les tickets qui en viennent. Un hôte sans elle refuse l'argument.
  // `options=<json>` porte aussi `"chain": true` (T-136, `forge briefs push --chain`) : « enchaîner » sur les tickets créés
  // depuis ces briefs. Un hôte sans elle refuse la clé.
  "briefs.chain",
  "briefs.options",
];
