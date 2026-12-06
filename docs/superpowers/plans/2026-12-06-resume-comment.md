# Le commentaire d'une reprise refusée (#190, suite de #275)

Une remarque de la relecture de #275 : le commentaire de `recover` et de
`launch` (`cli/lib/orchestrator/tick.ts`) dit qu'une reprise refusée laisse
la mission tenue et sa sous-tâche `in-dev`. C'est vrai d'un refus avant le
lancement ; quand la session ne démarre pas, l'assign de l'hôte retire la clé
de mission : l'exécuteur ne tient plus rien, et le tour suivant remet la
sous-tâche `ready` (une sous-tâche `in-dev` que personne ne tient).

Le code ne change pas. Seul le commentaire, aux deux endroits.

Aucun test : rien ne change à l'exécution. `npm test` et `npm run check`
tournent ; l'intégration n'a pas besoin de tourner pour un commentaire.
