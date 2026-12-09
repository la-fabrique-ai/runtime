# containers/control — Instructions pour l'agent

Ce projet : l'orchestrateur, la base des tickets et les clients que l'hôte lance dans le contrôle. Les règles communes (git, sécurité, documentation) sont dans le `CLAUDE.md` de la racine.

- **Lis d'abord [README.md](README.md)** : ce que le projet fait, où il tourne, à qui il fait confiance, ce qui traverse sa frontière, ses fichiers critiques.
- **Ce que tu peux importer** : `shared/src/studio-http.ts`, `shared/src/container-api/`, `shared/src/ticket/` et `node:*`, rien d'autre : ce code est copié dans le contrôle sans `node_modules` (`CONTROL_SOURCES` dans `host/src/services/project/provision.ts`). Un nouveau dossier importé s'ajoute à `CONTROL_SOURCES`. `tests/import-rule.test.ts` le vérifie.
- **Les tests** : `pnpm run test:unit` dans ce dossier.
- **Un fichier critique** (la liste du README) : dis dans ton compte rendu que tu l'as changé ; il demande une revue humaine.
