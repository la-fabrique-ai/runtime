# La robustesse de l'orchestrateur (la-fabrique-ai/runtime#190, partie orchestrateur) : plan

Les cases « Orchestrateur » de #190, relue contre `main` le 5 décembre : les points 12, 5 et 13 et les noms de dépôt. Le détail de chaque point est dans les commentaires de la-fabrique-ai/runtime#189 (revue, points 1 à 9, et suite, points 10 à 13). Une PR depuis `origin/main`, ce plan en premier commit. Elle ne ferme pas #190.

## Global Constraints

- Les fichiers de `cli/lib/orchestrator/`, le modèle de ticket (`cli/lib/tickets/model.ts`) pour les noms de dépôt, le lanceur `cli/orchestrator.ts` pour câbler `forge retry`, les docs. Ni l'API de l'hôte ni converge : ce sont les deux PR suivantes.
- Tests légers, chacun vu rouge avant le code.
- Aucune valeur personnelle dans le dépôt.
- Rien ne change l'architecture de sécurité.

## Task 1 : le point 12, un agent qui plante n'est plus relancé sans fin

Décision du mainteneur : après trois reprises de suite de la même sous-tâche, l'orchestrateur ne relance plus, garde un problème structuré avec un code à lui, et `forge retry <ticket>` remet le compte à zéro.

- `tick` reçoit `restarts`, une carte en mémoire (comme `refusals`) : le nombre de reprises de chaque sous-tâche.
- « De suite » : le compte vit tant qu'un exécuteur tient la sous-tâche. Il repart de zéro quand plus personne ne la tient (un `done`, un `ask`, une libération), et par `forge retry`.
- `recover` : à la quatrième session perdue, plus de reprise ni de libération. La mission reste tenue, et un problème du code `agent-crashing` est dit à chaque tour, avec le ticket et la sous-tâche.
- `clearWaits` oublie aussi les reprises du ticket ; `cli/orchestrator.ts` passe la carte.
- `docs/reading.md` : le code nouveau.
- Test : trois reprises, puis plus aucune, et le problème ; `forge retry` (`clearWaits`) relance.

## Task 2 : le point 5, la reprise ne libère plus avant de savoir

L'hôte accepte déjà l'assign de la sous-tâche que l'exécuteur tient (même genre, même dépôt, même base). `recover` ne libère plus d'abord quand la reprise est la même mission : il assigne de nouveau. Une reprise d'une autre forme (un rebase demandé entre-temps, une autre base) libère d'abord, comme avant. Un assign refusé laisse la mission tenue : le tour suivant la retrouve.

- Le faux hôte des tests accepte, comme le vrai, l'assign de la sous-tâche tenue.
- Test : la reprise est un seul `assign`, sans `release` ; refusée, l'exécuteur tient toujours la mission.

## Task 3 : le point 13, un rang et une position qui ne concordent pas

`missionBase` lève une `RuleError` quand la sous-tâche juste en dessous dans la pile n'est pas `done`, sans appeler l'hôte : le problème nomme le ticket et la cause.

- Test : position 2 au rang 1 : un problème `ticket-invalid` qui le dit, aucun assign.

## Task 4 : les noms de dépôt

Le modèle de ticket accepte le nom de dépôt de l'hôte, et lui seul : `REPO_NAME` de `project-config.ts` (minuscules, chiffres, tirets). Une seule définition, dans `model.ts`, que `project-config.ts` reprend. `docs/connector.md` le dit.

- Test : un ticket qui nomme `Web` ou `web.app` est refusé par le modèle.

## Vérification

`npm run check`, `npm test`, `FORGE_INTEGRATION=1 npm run test:integration` sur la tête publiée, avec sa durée.
