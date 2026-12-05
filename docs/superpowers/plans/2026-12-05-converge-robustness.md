# La robustesse de converge (la-fabrique-ai/runtime#190, partie converge) : plan

Les cases « Converge » et « Restes des correctifs faits pendant la recette » de #190, relue contre `main` le 5 décembre : le point 6, la moitié restante du point 9, et les deux restes de la recette. Le détail des points est dans les commentaires de la-fabrique-ai/runtime#189. Une PR depuis `origin/main`, ce plan en premier commit. Elle ne ferme pas #190.

## Global Constraints

- `cli/lib/project-provision.ts`, `cli/lib/commands/team.ts`.
- Les deux restes de la recette ne se corrigent pas dans converge : l'un est dans la réponse de l'API à un `done` (`cli/lib/api/missions.ts`), l'autre dans la distribution de l'orchestrateur (`cli/lib/orchestrator/tick.ts`, et `host.ts` pour nommer un délai dépassé). Ces deux fichiers sont aussi modifiés par les PR de l'API et de l'orchestrateur : quelques lignes ici, loin des leurs, et la PR le dit en tête.
- Tests légers, chacun vu rouge avant le code.
- Rien ne change l'architecture de sécurité.

## Task 1 : le point 6, le manifeste après le redémarrage

`installOrchestrator` pousse le manifeste après `daemon-reload`, `enable` et `restart` réussis : un redémarrage qui échoue laisse l'ancien manifeste, et le converge suivant refait la pose.

- Test : un `restart` qui échoue, puis un converge : le service redémarre.

## Task 2 : le point 9, ce que converge n'applique pas

- Un dépôt dont `lfs` ne correspond plus à son clone (le clone a été fait avec `--skip-smudge` et le dépôt passe à `lfs: true`, ou l'inverse) : une NOTE qui le dit, et comment refaire le clone. Rien n'est changé dans le clone : il peut porter du travail.
- Un exécuteur qui tient une mission et dont les instructions changent : une NOTE, sa session garde les anciennes jusqu'à sa prochaine mission.
- Tests : la NOTE du `lfs` ; la NOTE des instructions.

## Task 3 : un dépôt ajouté à la config sans converge

Un `done` qui trouve un clone absent dit que le clone manque et qu'il faut `forge team converge`, au lieu de « did not answer ».

- Test : un `done` dans un exécuteur sans le clone d'un dépôt de la config.

## Task 4 : un assign sans réponse, accepté ensuite

Un assign dont la réponse n'arrive pas avant le délai de l'orchestrateur a pu être accepté par l'hôte : l'exécuteur n'est pas proposé au candidat suivant dans ce tour. Le tour suivant le trouve tenant la sous-tâche, et la remet `in-dev`.

- `host.ts` : un délai dépassé est une `HostTimeout` (une `HostError`).
- Test : un assign sans réponse, et un second candidat : il n'est pas proposé au même exécuteur.

## Vérification

`npm run check`, `npm test`, `FORGE_INTEGRATION=1 npm run test:integration` sur la tête publiée, avec sa durée.
