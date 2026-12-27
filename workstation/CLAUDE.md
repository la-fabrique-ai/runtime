# workstation — Instructions pour l'agent

Ce projet : le CLI `forge` et la console Herdr App, sur la machine de l'humain. Les règles communes (git, sécurité, documentation) sont dans le `CLAUDE.md` de la racine.

- **Lis d'abord [README.md](README.md)** : ce que le projet fait, où il tourne, à qui il fait confiance, ce qui traverse sa frontière, ses fichiers critiques.
- **Ce que tu peux importer** : `shared/` (et `node:*`), et `@clack/prompts`, par `src/ui/clack-prompt.ts` seulement : une question passe par `ctx.prompt` ; `fuse.js` (la recherche de la console) n'est importé que par `console/engine/ticket-search.ts` et `console/engine/briefs-search.ts`, jamais par un écran. Jamais `host/` ni `containers/` : l'hôte s'atteint par le protocole (`forge-host rpc`), jamais par un import. `tests/import-rule.test.ts` le vérifie.
- **Les tests** : `pnpm run test:unit` dans ce dossier ; `pnpm run check` à la racine (il vérifie aussi la console).
- **L'écran de la console** (`console/screen/`) : lis [console/CLAUDE.md](console/CLAUDE.md) avant d'y toucher (manuel de Herdr App, interdits, découpage, `pnpm run check:module`, ce que le compte rendu dit).
- **Un fichier critique** (la liste du README) : dis dans ton compte rendu que tu l'as changé ; il demande une revue humaine.

## Le contexte du projet
- **CLI** : deux programmes en TypeScript exécutés par Node, deux liens vers un même lanceur (`shared/launcher.sh`) : `forge-host` (`host/`), les commandes de l'hôte, et `forge` (`workstation/`, `cli/forge` à la racine en est un lien), celles de la machine de dev. La liste est dans `forge help all` (`forge help host` et `forge help internal` pour les autres) et dans [docs/commands.md](../docs/commands.md).
- **Ce qui doit tenir** :
  - `forge init` reprend à la première étape qui n'est pas faite ;
  - `forge project` écrit la config de l'hôte par `forge team project-write` : validée entière, l'ancienne gardée en `config.json.before`, les clés qu'il ne connaît pas gardées ;
  - une lecture passe par le protocole, sans session sur l'hôte, et son `--json` est la ligne de réponse du protocole (`docs/reading.md`) ; `forge hosts` lit `hosts.json` sans connexion ;
  - la boucle de `forge` ne montre que les gestes que l'hôte renvoie dans `actions` de `ticket.read` ; répondre à une demande passe par le canal réservé (verbe `request.answer`).
