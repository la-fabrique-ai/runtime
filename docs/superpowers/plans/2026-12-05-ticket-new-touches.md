# Les retouches après la recette de `forge ticket new` (la-fabrique-ai/runtime#267)

Les deux premiers points de l'issue. Le troisième (`baseBranch` et `repository` à `null` sur un ticket `todo`) est à discuter : il n'est pas traité ici.

## Global Constraints

- Une PR depuis `origin/main`, ce plan en premier commit.
- Tests légers, chacun vu rouge avant le code.
- Aucune valeur personnelle dans le dépôt.

## Task 1 : le préfixe « Error: » d'un refus de l'hôte

Un refus que `forge team gesture` lève lui-même (avant le canal : l'entrée illisible, un verbe qui n'est pas d'un écran, un id de ticket, le dépôt à nommer) sort sur l'hôte par le gestionnaire du haut, qui l'écrit `Error: <message>`. La machine de dev reprend ce stderr tel quel comme message (`sendGesture`, `cli/lib/commands/gestures.ts`) : le diagnostic de `--json` dit `"message":"Error: …"`, et le texte `Error: Error: …`.

1. Test (`tests/gestures.test.ts`) : `forge ticket new --json` sur un hôte qui refuse par `Error: the project has several repositories: …` ; le message du diagnostic n'a pas le préfixe. Le voir rouge.
2. Code : `sendGesture` retire le préfixe `Error: ` de la ligne de l'hôte, là où elle devient le message, pour tout refus de l'hôte.

## Task 2 : la commande d'une base absente

Les phrases de `cli/lib/orchestrator/base-messages.ts` (`noBranch`, `emptyRepo`) disent `then run forge team sync <dépôt>`. Elles servent au refus de `new` (un écran, sur la machine de dev) comme à une importation du Pilote (qui la redit à l'humain), et à l'hôte. Elles disent maintenant le geste de la machine de dev, `forge sync`, en disant d'où il se lance : des deux côtés, c'est l'humain qui le lance depuis sa machine.

1. Test : le refus d'une base absente de `new` (`tests/orchestrator-ticket-new.test.ts`) nomme `forge sync`. Le voir rouge.
2. Code : les deux phrases ; `isBaseMissing` reconnaît la phrase sans dépendre de la commande nommée ; les tests qui citent la phrase et les docs (`docs/troubleshooting.md`, `docs/reading.md`).

## Vérification

`npm run check`, `npm test`, `FORGE_INTEGRATION=1 npm run test:integration` sur la tête publiée.
