# host — Instructions pour l'agent

Ce projet : Ansible et le programme `forge-host`, sur l'hôte. Les règles communes (git, sécurité, documentation) sont dans le `CLAUDE.md` de la racine.

- **Lis d'abord [README.md](README.md)** : ce que le projet fait, où il tourne, à qui il fait confiance, ce qui traverse sa frontière, ses fichiers critiques.
- **Ce que tu peux importer** : `shared/` seulement (et `node:*`). Une seule exception : `src/forge-host.ts` charge `contributor/src/commands/relay.ts` quand on tape `forge relay` (design §7.4). `tests/import-rule.test.ts` le vérifie.
- **Les tests** : `pnpm run test:unit`, `test:contract` et `test:bash` dans ce dossier. Pour Ansible, à la racine : `pnpm run test:ansible` et `ansible-lint host/ansible/` ; `ansible/tests/vm-test.sh --lima` sur la VM de dev seulement.
- **Un fichier critique** (la liste du README) : dis dans ton compte rendu que tu l'as changé ; il demande une revue humaine.
