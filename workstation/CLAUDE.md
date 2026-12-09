# workstation — Instructions pour l'agent

Ce projet : le CLI `forge` et la console Herdr App, sur la machine de l'humain. Les règles communes (git, sécurité, documentation) sont dans le `CLAUDE.md` de la racine.

- **Lis d'abord [README.md](README.md)** : ce que le projet fait, où il tourne, à qui il fait confiance, ce qui traverse sa frontière, ses fichiers critiques.
- **Ce que tu peux importer** : `shared/` seulement (et `node:*`). Jamais `host/`, `containers/` ni `contributor/` : l'hôte s'atteint par le protocole (`forge-host rpc`), jamais par un import. `tests/import-rule.test.ts` le vérifie.
- **Les tests** : `pnpm run test:unit` dans ce dossier ; `pnpm run check` à la racine (il vérifie aussi la console).
- **Un fichier critique** (la liste du README) : dis dans ton compte rendu que tu l'as changé ; il demande une revue humaine.
