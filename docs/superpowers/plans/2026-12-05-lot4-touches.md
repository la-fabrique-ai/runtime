# Les retouches après la recette du lot 4 (la-fabrique-ai/runtime#262)

Les quatre cases de l'issue, rien d'autre : ses sections « Vu en recette » et « Pas joué en recette » ne sont pas traitées ici.

## Global Constraints

- Une PR depuis `origin/main`, ce plan en premier commit.
- Tests légers : un pour le filtre, un pour le titre, chacun vu rouge avant le code.
- Aucune valeur personnelle dans le dépôt.

## Task 1 : la sortie texte de `forge ticket` (`cli/lib/commands/tickets.ts`)

1. Test (`tests/tickets-command.test.ts`) : une sous-tâche qui a un titre (`title`, lot 3) l'affiche à la place de la première ligne de son texte ; sans titre (un hôte d'avant le lot 3, ou `null`), la première ligne reste. Le voir rouge.
2. Test : un id de demande d'un développeur, sa sous-tâche et le genre d'un commentaire qui portent une séquence d'échappement ne sortent pas tels quels. Le voir rouge.
3. Code :
   - le titre d'une sous-tâche, passé par `printableText`, sinon la première ligne du texte ;
   - le nom donné par `--by` d'un commentaire, après l'auteur : `human (note, by <nom>)`, passé par `printableText` ;
   - `printableText` sur `r.id`, `r.subtask` (les deux lignes de la demande) et `c.kind`.
4. Les deux tests verts, `npm run check`.

## Task 2 : le refus de `forge pilot` (`cli/lib/commands/pilot.ts`)

Le message dit que le ticket se poursuit sur l'écran, et que le terminal du Pilote reste là pour en discuter. Aucun test nouveau : le test existant garde le début du message.

## Vérification

`npm run check`, `npm test`, `FORGE_INTEGRATION=1 npm run test:integration` sur la tête publiée.
