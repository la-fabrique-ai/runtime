# L'état des pull requests d'un ticket : plan

Spec : `docs/superpowers/specs/2026-12-05-pull-request-states-design.md` (décisions 99 et 100), lot 5 de la-fabrique-ai/runtime#240. Une PR depuis `origin/main`, ce plan en premier commit.

## Global Constraints

- Rien de nouveau sur l'hôte, rien d'écrit dans un ticket : la commande lit le ticket (`forge team ticket-read`, déjà là) puis `gh` sur la machine de dev.
- Rien de ce que la commande lit de GitHub ne part vers l'hôte ni dans un ticket (décision 100).
- D'un check, son nom et son état seulement : la requête ne demande ni journal, ni titre, ni résumé, ni description. Le nom passe par `printableText`, coupé à 100 caractères.
- L'URL d'une pull request lue sur l'hôte est vérifiée (`https://github.com/<owner>/<name>/pull/<n>`, du dépôt du ticket) avant que `gh` la voie ; `gh` reçoit le dépôt et le numéro tirés de cette vérification, jamais le texte de l'hôte.
- Tests légers, avec un faux `gh`, chacun vu rouge avant le code. La suite d'intégration ne tourne pas (ni Incus ni container touchés).
- Aucune valeur personnelle dans le dépôt.

## Contradictions relevées avant de coder

Aucune avec les décisions 84 à 100.

## Task 1 : la commande

- `cli/lib/commands/ticket-prs.ts` : `cmdTicketPrs(ctx, id, {host, json})`.
  1. `gh` prêt (installé, connecté à github.com), sinon la phrase de `forge sync` et le code `failed`, avant tout appel (`ghReady`, exportée de `sync.ts`).
  2. Le ticket lu sur l'hôte (`readTicketWhole`) ; ses sous-tâches d'implémentation non annulées qui ont une `pr`, dans l'ordre de la pile (`position`, puis `rank`).
  3. Le dépôt du ticket (`repository`, `owner/name`) vérifié par sa forme ; absent ou d'une autre forme, avec des pull requests : la commande échoue (`update forge on <hôte>`).
  4. Pour chaque pull request, un seul appel : `gh api graphql` avec une requête fixe, `owner`, `name` et `number` en variables (`-f`, `-f`, `-F`). La requête demande l'état, `isDraft`, `mergeable`, `mergeStateStatus`, `reviewDecision`, et, pour les checks du dernier commit, le nom, l'état et `isRequired(pullRequestNumber:)` seulement.
  5. Une entrée par pull request ; un appel qui échoue donne `error` (la première ligne de `gh`, passée par `printableText`) et les autres champs à `null`, la sortie reste 0.
- La correspondance des états de GitHub vers les mots de la spec, dans `docs/reading.md`.
- Sans `--json`, un tableau (sous-tâche, état, ci, revue, fusion, URL), et sous une pull request dont les checks ne passent pas tous, une ligne par check qui échoue ou n'a pas fini.
- `cli/forge.ts` : la route `forge ticket <id> prs`.
- Tests (`tests/ticket-prs.test.ts`) : une pull request de chaque état (ouverte, fusionnée, fermée) ; les quatre mots de `ci` ; une bloquée et une en conflit ; une URL d'un autre dépôt refusée sans appel à `gh` ; `gh` déconnecté ; le nom d'un check filtré et coupé.

## Task 2 : les docs

`docs/reading.md` (une section à elle, avec la correspondance), `docs/commands.md`, `CLAUDE.md`, l'aide.

## Review Focus

- Aucun texte lu de GitHub n'atteint un appel vers l'hôte.
- La requête GraphQL ne demande aucun texte d'un check autre que son nom.
- `gh` ne reçoit jamais l'URL de l'hôte.

## Vérification

`npm run check`, `npm test` sur la tête publiée ; l'intégration ne tourne pas.
