# Runtime — Instructions pour Claude

## Contexte
Tu travailles sur Runtime (La Fabrique Runtime, dépôt `la-fabrique-ai/runtime`), un repo d'infrastructure pour faire tourner des agents Claude Code dans des containers Incus isolés, sur un hôte provisionné par Ansible : une VM distante (cloud ou LAN), ou une VM Lima locale sur la machine de dev (mode local, macOS ou Ubuntu).

Ce fichier décrit la v2, sortie sur `main` (la v1, LXD, n'est plus maintenue). Les cinq sous-projets de la v2 sont livrés : hôte Ansible, runtime Incus, mode strict (liste blanche de sortie), orchestration herdr, mode local et docs ; l'orchestration est ensuite devenue celle des équipes (herdr-core), puis celle d'un projet piloté par des tickets. Le `README.md` (en français, la langue par défaut) et `README.en.md` (le même en anglais) présentent le forge et renvoient aux pages de `docs/`, en anglais, une par sujet : `docs/install.md` est le guide d'installation par mode (local Lima, distant), par `forge install` ; les étapes manuelles sont dans `host/ansible/README.md`.

Le détail de chaque partie (la stack de l'hôte, l'orchestration, le CLI, le pont du Studio) est dans le `CLAUDE.md` de son projet : lis-le avant d'y travailler.

## La carte
Le dépôt est coupé en projets, un dossier par endroit où le code tourne (design `docs/superpowers/specs/2026-12-08-sub-projects-design.md`, carte des fichiers à côté). Chaque projet a un `README.md` pour l'humain (ce qu'il fait, où il tourne, à qui il fait confiance, ce qui traverse sa frontière, ses fichiers critiques) ; les projets de code ont un `CLAUDE.md` court et un `AGENTS.md` : **lis ceux du projet où tu travailles**.
- [`workstation/`](workstation/README.md) : le CLI `forge` et la console Herdr App (`workstation/console/` : écran, moteur local et installation), sur la machine de l'humain. Le moteur n'atteint un hôte que par le protocole (`forge-host rpc` sur l'alias SSH de l'hôte, le client de `forge call`), sauf `briefs.push`, qui lance encore `forge briefs push`. Voir [la documentation de la console](docs/console.md).
- [`host/`](host/README.md) : Ansible (`host/ansible/` : playbooks, rôles, tests, template Lima dans `host/ansible/lima/`) et le programme `forge-host`, avec les deux API de l'hôte (`container-api/`, `workstation-api/`).
- [`containers/common/`](containers/common/README.md) : ce que forge pousse dans chaque container (`forge-agent`, `forge-team`, les consignes `agent-instructions.md`, le kit de référence, les réglages) ; [`containers/control/`](containers/control/README.md) : l'orchestrateur, la base des tickets, le prompt du Pilote ; [`containers/executor/`](containers/executor/README.md) : le prompt de l'exécuteur.
- [`shared/`](shared/README.md) : ce que plusieurs projets lisent (les contrats, le vocabulaire d'un ticket, le texte sûr) et le lanceur `shared/launcher.sh`.
- [`.runtime/`](.runtime/README.md) : ce que le projet partage avec ceux qui font tourner une forge pour lui (le script de préparation des exécuteurs, `.runtime/prepare/`). Forge ne le lit jamais seul : un humain l'envoie (`forge project prepare send`). **Tout fichier de ce dossier est critique** : ne le change que si ta mission le demande, et dis-le dans le compte rendu.
- `tests/` à la racine : ce qui vérifie deux côtés ensemble, l'intégration (`tests/integration/`) et la trousse de test de tous les projets (`tests/lib/`). Les autres tests suivent leur code dans `<projet>/tests/`.
- Specs, plans et spikes dans `docs/superpowers/` ; documentation utilisateur dans `README.md` et `README.en.md`, les pages de `docs/` (`install.md`, `project.md`, `briefs.md`, `tickets.md`, `commands.md`, `executors.md`, `updating.md`, `troubleshooting.md`, `reading.md`, `connector.md`, `preview.md`) et `host/ansible/README.md`.

Les règles de la carte :
- **Les imports** : un projet n'importe que lui-même et `shared/` ; `shared/` n'importe que `node:*` et zod, zod seulement sous `shared/src/workstation-api/` (le reste est copié dans le contrôle, sans `node_modules`) ; `containers/common/` n'importe rien. `tests/import-rule.test.ts` le vérifie.
- **Un CLI** : une entrée, puis `commands/`, un fichier par sous-commande dans un dossier par sujet ; ce que les commandes partagent est dans `services/`, un dossier par ce à quoi elles parlent.
- **Les fichiers critiques** (listés dans le README de chaque projet) tiennent une frontière de sécurité : un changement de l'un d'eux se dit dans le compte rendu et demande une revue humaine.

## Conventions

### Git
- Branche de travail : `agent/<tâche>`, une par tâche.
- Messages conventionnels : `feat:`, `fix:`, `chore:`, `docs:`, `test:`.
- **Dans un container forge v2** (mode `supervised`, le seul mode de container de la v2) :
  - tu commites sur `agent/<tâche>`. Les commits sont non signés et portent l'identité git de l'hôte ;
  - tu ne pousses jamais et tu n'utilises jamais `gh` : aucune credential n'existe, ils échouent (aucun hook ne tourne dans un container). `origin` est un miroir en lecture seule (`/forge/origins/<dépôt>.git`, rafraîchi par l'hôte, `forge team sync <dépôt>`) : `git fetch origin` marche, `git push` non ;
  - pour rafraîchir ta branche : seulement sur la base de ta mission, par rebase : `git fetch origin` puis `git rebase origin/<b>` quand la base est `origin/<b>`, ou `git fetch team` puis `git rebase team/agent/<précédente>` quand la mission empile ta sous-tâche sur `agent/<précédente>` ; jamais `git merge` (un commit de merge fait refuser la branche par `forge ship`) ;
  - le mainteneur récupère ton travail depuis sa machine avec `forge fetch <ticket>` dans son clone, le relit, puis `forge ship <ticket>` re-signe la pile du ticket, la pousse et ouvre une PR par sous-tâche.
- **Sur la machine de dev** (une session Claude Code dans ce repo, dont `.claude/settings.json` applique `containers/common/pre-bash.sh`) :
  - push uniquement vers `agent/<tâche>` : `git push -u origin agent/<tâche>` ;
  - puis une PR vers `main` : `gh pr create --base main`, avec les blocs Tests et Contracts (sections « Tests » et « Les contrats ») dans sa description ;
  - en mode `auto`, sans demander ; en session interactive, après confirmation, même vers `agent/<tâche>`.
- **Test de l'installation d'un hôte** (`host/ansible/tests/vm-test.sh`) : seulement si ton changement touche `host/ansible/`, une seule fois, sur une seule cible ; les règles entières sont dans [host/CLAUDE.md](host/CLAUDE.md).
- Jamais : merger une PR toi-même, pousser vers `main`, faire `git checkout main`.
- La seule forme de `git merge` autorisée est `git merge origin/main` (ou `--no-edit`), pour rafraîchir ta branche `agent/*` depuis `main` avant de pousser — jamais l'inverse, jamais une autre branche. C'est ce que `containers/common/pre-bash.sh` autorise. Cette règle vaut sur la machine du mainteneur ; dans un container supervisé, l'agent se rafraîchit par rebase.

### Les règles du runtime
- Règle de frontière : Ansible ne configure jamais l'intérieur d'Incus, et
  `forge` ne touche jamais l'OS hôte.
- Containers `supervised` uniquement : pas de PAT, pas de `gh`, pas de clé de
  signature, pas de compte bot. Les modes `autonomous` et `super` sont des
  non-objectifs de la v2.0. Un container n'a pas de mode : « mode » ne dit plus que
  supervisé ou contributeur, pour un projet.
- Les commits de l'agent portent l'identité git de l'hôte (`user.name` et
  `user.email` du `git config --global` de l'utilisateur forge) et sont non
  signés (`commit.gpgsign=false`). L'utilisateur les re-signe en publiant.
- Les tests unitaires tournent avec un faux `incus`. Les tests
  d'intégration réels (`FORGE_INTEGRATION=1`) demandent un Incus de test
  jetable (une VM Lima ou une VM cloud) ; le playbook se teste avec
  `host/ansible/tests/vm-test.sh` (`--host`, `--lima`, ou une VM sur un hôte
  LXD/Incus avec KVM).

### Documentation
- Le produit s'appelle Runtime (La Fabrique Runtime) dans tout texte destiné à un lecteur : README, pages de `docs/`, `CONTRIBUTING.md`, `SECURITY.md`. `agent-forge` ne reste que dans les identifiants, qui ne changent pas : le projet et le profil Incus, les chemins (`~/.config/agent-forge`, `~/.local/share/agent-forge`, `/opt/agent-forge`), `config.d/agent-forge.config`, le nom du paquet. La commande reste `forge`.
- `README.md` est en français, `README.en.md` en est la version anglaise : tout changement de l'un se fait dans l'autre, dans le même commit, avec les mêmes sections dans le même ordre. Les pages de `docs/` et les `README.md` des projets (`host/ansible/README.md` compris) sont en anglais seulement ; les `CLAUDE.md` sont en français.
- Le schéma du README est l'animation `docs/assets/steps.svg` / `steps.fr.svg`, générée par `node docs/assets/steps.mjs` (on modifie le script, jamais les deux fichiers générés). `docs/assets/architecture.svg`, écrit à la main, n'est plus dans le README : il se tient à jour avec l'animation s'il y revient.

### Les contrats
- **Le connecteur** (`containers/control/src/tickets/connector.ts` et ses enregistrements) : une nouveauté est **optionnelle par défaut**. Un adaptateur qui ne la connaît pas continue de marcher, et forge se comporte comme avant. Une nouveauté **obligatoire**, ou un changement qui casse un adaptateur existant, demande l'accord de l'humain avant d'être écrit : le ticket s'arrête et pose la question (`forge-team ask`).
- **Les capacités de l'hôte** : un champ, un verbe ou un comportement que le poste doit connaître avant d'agir s'annonce par une capacité nommée de `hello`, déclarée à côté du code qui la porte (`*.capabilities.ts`, règle dans `host/CLAUDE.md`). Pas de numéro de version tenu dans le dépôt, pas de contrôle de version minimale : une commande ne demande que la capacité dont elle a besoin. Le champ est optionnel pour un poste ancien ; un hôte sans capacités est traité comme n'en ayant aucune.
- **La documentation, dans la même pull request que le changement** : `docs/connector.md` pour le connecteur (l'opération ou le champ, s'il est optionnel, et ce que forge fait sans lui) ; `docs/commands.md` pour une commande ajoutée, retirée ou changée, et `docs/reading.md` pour un verbe du protocole (la page qui tient ce rôle) ; `docs/console.md` pour un geste de la console.
- **La ligne « Contracts »** : le bloc de la description de toute pull request (celui de « Tests », plus bas) la porte aussi, telle quelle :

```
Contracts
- connector: none | optional: <what> | required: <what, approved by the maintainer>
- protocol and commands: none | <verbs or commands added, changed or removed>
```

- **La revue et la QA** d'un ticket de ce dépôt la vérifient contre le diff : un changement du connecteur annoncé `none`, une nouveauté obligatoire sans l'accord de l'humain, ou un contrat changé sans sa page de `docs/` mise à jour est un constat bloquant.

### Scripts
- Bash strict mode : `set -e` obligatoire
- Variables entre guillemets : `"$VAR"` pas `$VAR`
- Commenter les blocs non évidents
- Tester les préconditions en début de script (ex: vérifier qu'un container existe avant d'y entrer)

### Tests
Un test s'écrit pour :
1. **Une frontière de sécurité** : ce qu'un container, un agent, un dépôt ou un texte distant ne doit pas pouvoir faire (un refus, une évasion, un secret, une permission, un chemin). Un test par voie d'entrée.
2. **Un contrat entre deux côtés** : les verbes et codes d'erreur du protocole, ce que l'hôte copie dans le contrôle, un format de fichier qu'un autre programme lit, une ligne qu'une machine analyse.
3. **Une machine à états** : les transitions du ticket et de la préparation, le tick de l'orchestrateur, un verrou, une reprise. Les transitions, pas leurs messages.
4. **Un geste irréversible** : supprimer, livrer, signer, écraser. Qu'il demande, et qu'un non ne fasse rien.
5. **Un cas nominal et un échec par commande**, quand rien de ce qui précède ne les lance déjà.
6. **Un bug qui est arrivé** : un test qui échoue sans le correctif.
7. **Une logique dont plusieurs appelants dépendent** (un analyseur, un modèle, un ordre, un calcul) : ses cas nominaux et les bords qu'un appelant peut atteindre. Cela couvre une fonction de bibliothèque de `shared/` ou de `services/` qu'aucun test de commande ne lance seule.

Pas de test pour :
- la formulation d'un message, d'une aide, d'un usage, d'un libellé, d'une ligne de journal, sauf si un programme l'analyse (c'est alors un contrat, et le test dit qui la lit) ;
- quelle option va avec quelle commande, et la phrase qui le dit ;
- l'aspect d'un tableau ou d'un écran ;
- le contenu d'un document ;
- le comportement propre d'un faux, hors du fichier qui teste ce faux ;
- ce que le vérificateur de types prouve déjà ;
- une seconde preuve de la même chose à un autre niveau (un test unitaire et un test racine du même refus : celui le plus proche du code reste) ;
- un balayage des cas limites d'une fonction pure, au-delà des bords qu'un appelant peut atteindre.

**Quand une raison et une exclusion s'appliquent toutes deux**, les raisons 1 à 4 l'emportent : le test reste. Les raisons 5 à 7 ne l'emportent pas : un bug dont le correctif était une formulation, ou un cas nominal qui ne prouve qu'une phrase, s'en va.

**L'unité est le test, puis le cas.** Un test gardé peut perdre les cas et les assertions qu'une exclusion couvre ; ce qu'il prouve sous sa raison reste entier.

**Comment un test vérifie** : sur un code, un état, un appel fait ou non, une valeur structurée. Quand le code testé ne donne qu'une phrase (une `ForgeError` ne porte que son message), sur le plus court fragment qui distingue ce refus de ses voisins, jamais sur la phrase entière. On ne change pas le code du produit pour ajouter un code.

**L'écran de la console** : ce qui se teste d'un écran est dans [workstation/console/CLAUDE.md](workstation/console/CLAUDE.md).

**Les tests bash** (hooks git, `pre-bash.sh`, scripts shell) suivent la même règle. `containers/common/tests/test-pre-bash.sh` tient une frontière de sécurité : chaque voie d'entrée garde son cas ; seuls s'en vont les cas qui répètent la même voie.

**Dans le doute** : au nettoyage, on garde ; dans un travail neuf, on n'écrit pas le test, et le compte rendu le dit.

Toute pull request de ce dépôt porte dans sa description ce bloc, en anglais, tel quel, avec la ligne « Contracts » de la section « Les contrats » :

```
Tests
- protects: <what, in one line each, with the rule's number>
- not tested, on purpose: <what, and which exclusion>
```

### La durée d'un test
Ce que le ticket T-153 a trouvé : le temps de la suite était dans très peu de tests, et presque toujours dans l'une de ces causes. Elles se règlent à l'écriture du test.
- **On n'attend jamais un vrai délai.** Un test qui `sleep`, ou qui laisse le code attendre une seconde réelle, paie cette seconde à chaque passage (une nouvelle tentative attendue 59 fois a coûté une minute). Le code qui attend prend son horloge dans son contexte, et le test lui donne une horloge instantanée. Seule exception : l'attente est ce que le test prouve (un lecteur lent qui laisse un tuyau se remplir).
- **On ne lance pas un programme par test quand un par fichier suffit.** Un processus, un binaire ou un dépôt `git` créé à chaque test coûte son démarrage à chacun ; un par fichier se partage tant que les tests ne s'en servent pas pour se parler. Quand le programme lancé est ce que le test prouve (une entrée en une passe, un code de sortie), il reste, et le fichier se lance par groupes (`describe(…, { concurrency: 4 })`).
- **Un tirage au hasard a une borne courte par défaut** (une exploration de graines : une centaine) ; le nombre entier tourne là où il est réellement lancé (la CI, sur `main`), jamais seulement « sur demande ». Le nom du test porte le nombre.
- **Le budget** : le lanceur (`tests/lib/run-node-tests.sh`) fait échouer la suite quand un test Node dure 90 s ou plus (`FORGE_TEST_BUDGET`, en secondes), avec le nom du test et sa durée ; les scripts `bash` n'ont pas de durée par test et sont hors budget. Mesure un test neuf avant de le rendre (`FORGE_SLOW_TESTS=5 pnpm test` liste les tests de 5 s et plus, avec leur fichier). Une exception se demande par une ligne de `tests/lib/test-budget-exceptions.tsv` (fichier, nom du test où `*` remplace un texte variable, raison) : la raison dit pourquoi le test ne peut pas être plus court sans prouver moins, pas qu'il est lent ; la ligne est relue avec le changement.

### Les dossiers réels de la machine
Un test ne lit ni n'écrit sous les dossiers réels de la machine (configuration, données, état, cache de `agent-forge` et de `herdr-app`, le dossier personnel). Le lanceur y veille (`tests/lib/run-node-tests.sh` pour Node, `tests/lib/run-bash-tests.sh` pour bash, par `tests/lib/isolate-env.sh`) : `HOME` est un dossier du passage, et les variables `XDG_*` et `FORGE_*` qui mènent à un dossier sont retirées, donc le code retombe sur `FORGE_HOME`. Un fichier de test n'a pas à régler `XDG_*` pour s'en protéger ; un test qui a besoin d'un dossier de configuration règle `FORGE_HOME` (ou la variable propre à son sujet) sur un dossier temporaire. Un test Node qui écrit quand même sous un vrai dossier échoue avec son nom (`tests/lib/real-dirs-guard.mjs`), et le passage échoue s'il reste un fichier écrit là. Toute commande qui lance `node --test` passe par un lanceur, jamais en direct.

### Écrire sans conflit
Chaque conflit de texte entre un ticket et sa base coûte une mission de rebase et une QA, et vient de l'endroit où l'on écrit, pas du fond. Cinq règles pour le travail neuf (les tests sont trouvés par motif, `tests/*.test.ts` et `<projet>/tests/` : un fichier de plus est lancé sans rien déclarer) :
1. **Les tests d'un ticket vont dans un fichier de leur sujet**, créé quand il n'existe pas ou dépasse 500 lignes, jamais à la fin d'un fichier que d'autres tickets allongent. Raison : deux tickets qui ajoutent à la fin du même fichier écrivent au même endroit.
2. **Un nom importé par ligne** dès qu'un import porte plus de trois noms. Raison : ajouter un nom est alors une ligne de plus, pas une ligne changée.
3. **Une entrée de plus se range à sa place**, dans l'ordre que la liste a déjà (alphabétique, ou par sujet), une par ligne, jamais à la fin (verbes, capacités, codes, tableau d'une page). Raison : la fin est l'endroit où deux tickets se rencontrent.
4. **On ne remet pas en forme ce qu'on ne change pas** : ni retour à la ligne refait, ni réordonnancement, ni renommage en passant ; une reformulation ne touche que la phrase qui change de sens. Raison : une ligne touchée sans raison est une ligne en conflit.
5. **Un sujet neuf prend un fichier neuf**, plutôt qu'une section de plus dans un fichier de plus de 800 lignes. Raison : un fichier neuf n'a qu'un auteur.

Le code qui existe ne bouge pas : un fichier qui enfreint déjà une règle, on n'y touche pas dans un ticket qui n'est pas là pour ça (le remettre en ordre est un ticket à lui, quand personne d'autre n'y travaille). La revue et la QA relèvent une règle enfreinte par le travail neuf comme un point d'attention, pas comme un défaut bloquant.

### Dans un container forge
Dans un container d'exécution (ou de contrôle), il n'y a pas d'Incus. Le clone n'a pas de `node_modules` : commence par `pnpm install --frozen-lockfile` (pnpm et ses protections, `pnpm-workspace.yaml`). Lance ensuite `pnpm test`, ou, une à une, `pnpm run test:unit`, `pnpm run test:contract`, `pnpm run test:bash` et `pnpm run check` (à la racine, ils lancent chaque projet ; dans le dossier d'un projet, `pnpm run test:unit` ne lance que le sien). Ce qui tourne dépend du genre de ton exécuteur (tes consignes, en fin de fichier, disent lequel) :
- **dans un container** : ne tournent pas `FORGE_INTEGRATION=1`, `host/ansible/tests/vm-test.sh`, `pnpm run test:ansible` et `ansible-lint` (il n'y a pas d'Incus ni de KVM) ; ils se lancent dans un exécuteur en VM, chez le mainteneur, et les comptes rendus disent qu'ils n'ont pas tourné ;
- **dans une VM** (`executors.kind: vm`) : `ansible-lint` tourne (ajoute-le avec `executors.packages` ou installe-le toi-même, et dis-le dans le compte rendu), et `host/ansible/tests/vm-test.sh` peut tourner, sous les règles de « Test de l'installation d'un hôte » de `host/CLAUDE.md` (une seule fois, une seule cible, `--lima` seulement si le changement touche le modèle Lima) quand tes consignes disent que la VM le permet ; ce qui est interdit dans un container reste dit par tes consignes, jamais deviné. Le compte rendu dit ce qui a tourné, ou pourquoi non.
- **Jamais, dans l'exécuteur lui-même** (VM ou container) : initialiser Incus ou un autre gestionnaire de machines, créer un pont, changer une route, une règle de pare-feu ou le DNS, lancer le playbook ou `forge setup` sur lui : il perdrait sa sortie et toutes ses missions (26 décembre 2026). Un test qui demande Incus se lance dans la VM imbriquée de `vm-test.sh`, sinon on s'arrête et on pose la question (`forge-team ask`) ; le détail est dans les consignes de l'exécuteur, qui sont une aide : la barrière est la règle de la forge (un exécuteur qui perd deux missions de suite est écarté et refait).

### Sécurité
- Les principes, leurs raisons et la question à poser à un changement sont dans `docs/security-principles.md` : lis-la avant de toucher un fichier critique
- Un changement qui touche un fichier critique : avant de publier, lance le sous-agent `security-reviewer` (`.claude/agents/`) sur ta branche. Le compte rendu donne sa ligne de verdict ; ses constats vont au mainteneur, jamais sur GitHub. Il ne remplace pas la revue humaine
- Ne jamais hardcoder de credentials, clés, tokens
- Aucune valeur personnelle (nom, login, chemin, UID, identité, hôte, adresse) dans le repo — code, tests, docs — ni dans l'image : tout ce qui est personnel est injecté à la création du container ou vit dans la config de l'utilisateur. Seule exception : l'adresse GitHub du projet et ses références de PR (`la-fabrique-ai/runtime#N`), qui désignent le projet lui-même
- Aucun identifiant GitHub dans un container où tourne un agent ni dans celui de l'orchestrateur ; le conteneur relais (mode contributeur, `host/src/services/relay/`) est le seul à en tenir un, la clé d'une App GitHub, qui n'y entre que par l'entrée de SSH. Aucune clé SSH ni credential GitHub ailleurs dans les containers ou dans l'image : l'hôte clone avec l'agent SSH de l'utilisateur, ou, pour un dépôt qui en déclare une, avec une clé de déploiement en lecture seule, un fichier de l'hôte (mode 600), jamais dans un container
- UID mapping : le `raw.idmap` du profil `agent-forge` est calculé par `forge setup` depuis l'UID/GID de l'utilisateur forge (`uid <uid> 1001`, `gid <gid> 1001`). Un fichier créé par `aiuser` dans `/workspace` appartient à l'utilisateur forge sur l'hôte. Aucun UID en dur ; `forge` refuse de tourner en root
- Toute nouvelle règle nftables (rôle `firewall`, table `inet forge_host`) ou d'ACL Incus doit être justifiée en commentaire ; jamais de `flush ruleset`, qui effacerait les tables d'Incus
- **User agent** : `aiuser` (UID/GID 1001, no sudo, scoped to `/workspace`)
- **Auth** : une clé SSH (une clé matérielle par exemple), transmise à l'hôte par l'agent SSH ; aucune credential GitHub dans les containers (l'hôte clone et fetch avec l'agent SSH transmis). Le token Claude (`claude setup-token`) vit sur l'hôte et dans chaque container, un fichier de mode 600 que le lanceur `forge-agent` exporte au seul processus de l'agent

## Ce que tu peux faire
- Modifier le code des projets (`workstation/`, `host/src/`, `shared/`, `containers/control/`) et leurs tests, dans la règle des imports
- Mettre à jour les consignes `containers/common/agent-instructions.md`, les prompts des rôles et les fichiers de `containers/common/`
- Modifier les playbooks, rôles, tests et le template Lima de `host/ansible/`
- Mettre à jour `README.md`, `README.en.md`, les `README.md` et `CLAUDE.md` des projets, `host/ansible/README.md` et `docs/`

## Ce que tu ne dois pas faire
- Modifier les clés SSH ou credentials
- Changer l'architecture de sécurité sans validation explicite
- Push sur `main`, ou merger une PR toi-même (même en mode autonome)
- Dans un container forge ou sur la machine de dev : exécuter des commandes sur le système hôte en dehors de `/workspace`.
