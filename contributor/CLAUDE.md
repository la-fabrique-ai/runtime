# contributor — Instructions pour l'agent

Ce projet : le relais (`forge-relay`), le client `forge relay` de la VM de dev et l'OpenTofu des VM cloud. Les règles communes (git, sécurité, documentation) sont dans le `CLAUDE.md` de la racine.

- **Lis d'abord [README.md](README.md)** : ce que le projet fait, où il tourne, à qui il fait confiance, ce qui traverse sa frontière, ses fichiers critiques.
- **Ce que tu peux importer** : `shared/` seulement (et `node:*`). `contributor` ne déclare aucune dépendance : la release du relais n'a pas de `node_modules`. `tests/import-rule.test.ts` le vérifie.
- **Les tests** : `pnpm run test:unit` dans ce dossier ; le rôle Ansible du relais, `pnpm run test:ansible` à la racine.
- **Un fichier critique** (la liste du README) : dis dans ton compte rendu que tu l'as changé ; il demande une revue humaine.
