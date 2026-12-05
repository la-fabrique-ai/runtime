# La robustesse de l'API de l'hôte (la-fabrique-ai/runtime#190, partie API) : plan

Les cases « API de l'hôte » de #190, relue contre `main` le 5 décembre : les points 3 et 7, 4, 10 et 11, les appels sans délai, la clé de mission abîmée. Le détail de chaque point est dans les commentaires de la-fabrique-ai/runtime#189. Une PR depuis `origin/main`, ce plan en premier commit. Elle ne ferme pas #190.

## Global Constraints

- `cli/lib/api/`, `cli/lib/incus.ts`. Aucun fichier de la PR de l'orchestrateur (`cli/lib/orchestrator/`, `cli/orchestrator.ts`, `cli/lib/tickets/model.ts`, `cli/lib/project-config.ts`, `docs/reading.md`, `docs/connector.md`).
- Rien ne change l'architecture de sécurité : aucun droit, socket, identifiant ni règle de pare-feu. Le verrou garde sa place et ses modes.
- Tests légers, chacun vu rouge avant le code.

## Task 1 : points 3 et 7, le verrou après un arrêt brutal

- `owner` porte, après le pid et le jeton, l'identifiant de démarrage de l'hôte (`/proc/sys/kernel/random/boot_id`) et l'heure de début du processus (champ 22 de `/proc/<pid>/stat`). Un détenteur d'un autre démarrage, ou dont le pid vit sous un autre processus (une autre heure de début), est abandonné. Un `owner` de l'ancienne forme se lit comme avant.
- Point 7 : un marqueur de reprise plus vieux que dix secondes, dont le verrou a toujours le même détenteur mort, est retiré par l'appelant qui attend : la reprise est relancée.
- Tests (`tests/api-mission-lock.test.ts`) : un détenteur d'un autre démarrage, un pid réutilisé, un marqueur laissé par un mort.

## Task 2 : point 4, un `incus list` en échec n'est jamais « tous libres »

- `incus.ts` : `listInstances` garde sa forme de sonde ; une variante qui lève quand `incus list` échoue, dépasse son délai ou rend autre chose qu'une liste. Un `configGet` qui lève, de même.
- `status`, `assign`, `release`, le `status` d'un exécuteur et `done`/`ask` lisent par ces variantes : un échec est un refus, jamais un exécuteur libre ni une libération réussie.
- Tests : `status` et `release` sur un `incus` en échec.

## Task 3 : point 10, une session n'est `lost` que si `hc ls` ne la montre pas

`executorSession` lit la sortie de `hc ls` : le terminal `agent` y est encore, la session est `unknown`, jamais `lost`.

## Task 4 : point 11, une mission en cours de changement

Le verrou porte l'exécuteur dont la mission change (`target`, écrit avec `owner`). `status` rend `unknown` pour cet exécuteur tant que le verrou est tenu par un détenteur vivant : l'orchestrateur ne reprend pas une session que `forge team assign` est en train de lancer.

## Task 5 : les appels sans délai dans la file

Dans la file des changements de mission (`assign`, `release`, `done`, `ask`, et `forge team assign|release`), tout appel lancé sans délai en reçoit un, `INCUS_MS` : la lecture des instances, la clé, les étapes d'egress, le démarrage du proxy. Le commentaire de `missions.ts` sur les délais dit ce qui est vrai.

## Task 6 : la clé de mission abîmée

`assign` refuse tant qu'un autre exécuteur a une clé illisible : on ne sait pas quelle sous-tâche il tient, et la lui donner une seconde fois écrirait la même branche depuis deux clones. Le refus nomme l'exécuteur et dit de le libérer.

## Vérification

`npm run check`, `npm test`, `FORGE_INTEGRATION=1 npm run test:integration` sur la tête publiée, avec sa durée.
