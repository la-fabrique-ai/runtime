# shared — Instructions pour l'agent

Ce projet : ce que plusieurs projets lisent, et le lanceur des trois programmes. Les règles communes (git, sécurité, documentation) sont dans le `CLAUDE.md` de la racine.

- **Lis d'abord [README.md](README.md)** : ce que le projet fait, où il tourne, à qui il fait confiance, ce qui traverse sa frontière, ses fichiers critiques.
- **Ce que tu peux importer** : `node:*` et `shared/` lui-même ; `zod` seulement sous `src/workstation-api/`. Le reste est copié dans le contrôle, qui n'a pas de `node_modules`. `tests/import-rule.test.ts` le vérifie.
- **Les tests** : `pnpm run test:unit` et `test:bash` dans ce dossier.
- **Un fichier critique** (la liste du README) : dis dans ton compte rendu que tu l'as changé ; il demande une revue humaine.
