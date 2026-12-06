# Les détails encore vrais de #191 et de #197 : plan

Les détails de la-fabrique-ai/runtime#191 et de la-fabrique-ai/runtime#197 encore vrais au triage du 5 décembre, sauf la barre de Herdr App (l'écran est refait) et le point 2 de #197 (à discuter). Une PR depuis `origin/main`, ce plan en premier commit.

## Global Constraints

- Aucun fichier des PR de la robustesse (#190) : `cli/lib/orchestrator/{tick,rule,problems,host}.ts`, `cli/orchestrator.ts`, `cli/lib/tickets/model.ts`, `cli/lib/project-config.ts`, `cli/lib/api/`, `cli/lib/incus.ts`, `cli/lib/project-provision.ts`, `cli/lib/commands/team.ts`, et leurs tests (`tests/orchestrator-tick.test.ts`…). Ce qui y tombe est laissé et listé dans la PR.
- Tests légers, chacun vu rouge avant le code.

## Task 1 : un redémarrage de la machine (#191)

`docs/install.md` et `docs/project.md` disent que `forge team up` relance les containers après un arrêt. Ils repartent seuls avec la VM, orchestrateur et mission en cours compris (vu en recette). Pas de test (documentation).

## Task 2 : le remote de `forge fetch` (#191)

Le message dit `(<hôte>:team-<dépôt>)`, l'URL technique d'un temps où le projet avait des équipes. Il dit ce qu'est le remote : le miroir des agents du dépôt sur l'hôte. L'URL ne change pas.

## Task 3 : l'avertissement mémoire (#191)

Il ne dit « Without project.executors.memory… » (ou `project.control.memory`) que pour la limite qui n'est pas fixée.

## Task 4 : le saut de ligne final (#197)

Un fichier de mission écrit par `write-mission`, et une réponse écrite par `answer-request`, finissent par un saut de ligne.

## Laissé, dans un fichier des PR de #190

- Le journal de l'orchestrateur écrit « assigned » avant le « completed » du même tour (`cli/orchestrator.ts`).
- Un refus d'assign mêle le français et l'anglais (`hôte, assign : create … failed`, `cli/lib/orchestrator/host.ts` et `cli/lib/api/missions.ts`).
- Au journal de l'API, un `done` refusé a `task: null` (`cli/lib/api/missions.ts`).
- La consigne d'une mission reprise dit « your branch already holds the earlier work » même sans commit : le texte est dans `instruction.ts`, mais son test est dans `tests/orchestrator-tick.test.ts`.
- `forge team status` dit deux fois une session bloquée (`cli/lib/commands/team.ts`).
- « read it with hc read <machine>/agent » sans le nom de la machine (`cli/lib/orchestrator/tick.ts`).

## Laissé, à décider

- #197, point 1 : `forge install` reconstruit l'image pour un commentaire. L'issue propose deux corrections (ne reconstruire que si ce qui entre dans l'image a changé, ou demander d'abord) sans trancher.

## Vérification

`npm run check`, `npm test`. L'intégration ne tourne pas.
