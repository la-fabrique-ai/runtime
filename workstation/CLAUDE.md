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

## Tester le moteur : `r.action`, jamais un processus par geste (T-195)
Un test du moteur de la console (`console/engine/`) appelle le moteur **dans son propre processus** : `runtime(t)` de `tests/console-fixture.ts` crée pour le test son dossier et son faux hôte (les fichiers `<verbe>.json`, `tickets.json`, `status.json`, et l'enregistrement `calls`), et `r.action(action, payload)` (l'aide `callEngine` de `tests/console-engine-host.ts`) appelle `command()` d'`engine.ts`, ce que le démon appelle et que `one-shot.ts` enveloppe.
- **Un geste = un moteur neuf** : l'aide remet à zéro la mémoire du moteur avant chaque geste (la porte `gate` de `rpc.ts`, les caches `announced`, `launchSeen`, `wholeLists`, les sessions et les tables de connexion), comme un processus neuf ; aucun test ne lit l'état d'un autre (`tests/console-engine-host.test.ts`). Une mémoire nouvelle à remettre à zéro s'ajoute à `freshEngine()`.
- **L'environnement du moteur** (`FORGE_CONSOLE_HOME`, `XDG_CONFIG_HOME`, `FORGE_HOME`, `PATH`, le dossier courant) est posé pour la durée du geste, puis rendu : les tests d'un fichier **tournent en série** (pas de `{ concurrency }` dans un fichier qui appelle `r.action`), parce que `process.env` est celui du processus. Les fichiers, eux, tournent en parallèle, chacun dans son processus.
- **L'espacement d'une seconde** entre deux lectures d'un hôte (`SPACING_MS`, T-6) n'est pas attendu sous test : `useGateForTests` (`rpc.ts`) donne au moteur un `HostGate` sans espacement. Elle n'est appelée que par l'aide ; ni variable d'environnement, ni option, ni réponse ne l'atteint, et `tests/console-engine-host.test.ts` prouve que le processus lancé par la console garde l'espacement. N'ajoute jamais une autre porte.
- **Le faux `ssh`** (`tests/console-fake-ssh.ts`, écrit une fois) répond dans le processus du test à l'endroit où le moteur lance `ssh` (`spawn`, `shared/src/system/context.ts`) ; les autres programmes (`git`, le faux `forge`) sont lancés pour de bon.
- **Ce qui exige encore un processus** : un test dont le processus est la preuve : l'entrée en une passe et le code de sortie (`r.processAction`, `console-engine-host.test.ts`), `engine.sh serve` et son lien (`console-engine-link.test.ts`), la charge utile en fichier (`console-engine-payload.test.ts`), l'entrée d'exemple (`console-sample-engine.test.ts`), les dépendances manquantes, et chaque test de frontière qui ne peut pas tourner sans son processus. Les autres suivent « La durée d'un test » du `CLAUDE.md` racine : on n'attend jamais un vrai délai et on ne lance pas un programme par test quand un appel suffit.
